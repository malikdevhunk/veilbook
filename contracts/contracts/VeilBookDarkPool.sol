// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, ebool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title VeilBookDarkPool
 * @author Saddam Malik (https://saddammalik.com)
 * @notice Branchless, MEV-proof Confidential OTC & Dark-Pool Settlement Engine on BNB Chain
 *         powered by Zama Fully Homomorphic Encryption (FHEVM).
 *
 * @dev Confidentiality Design:
 *      - Vault balances (base & quote) are stored exclusively as encrypted euint64 handles.
 *      - Limit order prices, original sizes, and remaining sizes are encrypted euint64 handles.
 *      - Matching is completely branchless: whether two orders crossed (buyPrice >= sellPrice)
 *        and whether both counterparties are solvent are evaluated under FHE (ebool).
 *        Non-crossed or under-collateralized pairs settle fillQty = 0 along the exact same
 *        execution path, leaking zero alpha to MEV bots or public observers.
 *      - Crossed orders clear at the homomorphic midpoint: (buyPrice + sellPrice) / 2.
 *      - Selective Compliance ACL: counterparties can grant an auditor read-only decryption
 *        rights (FHE.allow) to a specific settled FillRecord without exposing open orders,
 *        reserve prices, or vault balances.
 */
contract VeilBookDarkPool is ZamaBscConfig {
    uint64 public constant PRICE_SCALE = 100; // Price scaled by 100 (e.g., 104 = $1.04)

    enum Side {
        Buy,
        Sell
    }

    struct EncryptedOrder {
        uint256 id;
        address trader;
        Side side;
        bool active;
        euint64 limitPrice;
        euint64 originalQty;
        euint64 remainingQty;
        uint64 createdAt;
    }

    struct FillRecord {
        uint256 id;
        uint256 buyOrderId;
        uint256 sellOrderId;
        address buyer;
        address seller;
        euint64 fillQty;
        euint64 clearingPrice;
        euint64 notional;
        ebool executed;
        uint64 settledAt;
    }

    uint256 public nextOrderId = 1;
    uint256 public nextFillId = 1;

    mapping(address => euint64) private _baseBalances;
    mapping(address => euint64) private _quoteBalances;

    mapping(uint256 => EncryptedOrder) private _orders;
    mapping(uint256 => FillRecord) private _fills;
    mapping(uint256 => mapping(address => bool)) public isFillAuditor;

    event ConfidentialDeposit(address indexed trader, bool indexed isBaseAsset, uint64 timestamp);
    event EncryptedOrderPlaced(uint256 indexed orderId, address indexed trader, Side indexed side, uint64 timestamp);
    event OrderCancelled(uint256 indexed orderId, address indexed trader);
    event BlindMatchProcessed(
        uint256 indexed fillId,
        uint256 indexed buyOrderId,
        uint256 indexed sellOrderId,
        address buyer,
        address seller,
        uint64 timestamp
    );
    event AuditorAccessGranted(uint256 indexed fillId, address indexed granter, address indexed auditor);

    error OrderNotFound(uint256 orderId);
    error Unauthorized();
    error InvalidOrderPair();
    error InactiveOrder(uint256 orderId);
    error SelfMatchNotAllowed();
    error ZeroAuditorAddress();

    // -------------------------------------------------------------------------
    // Confidential Vault Collateral (Testnet Shielding / Balance Management)
    // -------------------------------------------------------------------------

    /// @notice Shield / credit encrypted base asset balance (e.g., cBNB / cRWA) into trader's vault.
    function depositBase(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        euint64 updated = _addSafe(_baseBalances[msg.sender], amount);
        _baseBalances[msg.sender] = updated;
        FHE.allowThis(updated);
        FHE.allow(updated, msg.sender);
        emit ConfidentialDeposit(msg.sender, true, uint64(block.timestamp));
    }

    /// @notice Shield / credit encrypted quote asset balance (e.g., cUSDT / cUSDC) into trader's vault.
    function depositQuote(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        euint64 updated = _addSafe(_quoteBalances[msg.sender], amount);
        _quoteBalances[msg.sender] = updated;
        FHE.allowThis(updated);
        FHE.allow(updated, msg.sender);
        emit ConfidentialDeposit(msg.sender, false, uint64(block.timestamp));
    }

    /// @notice Returns the caller's encrypted base balance handle (decryptable only by caller).
    function getBaseBalance(address trader) external view returns (euint64) {
        return _baseBalances[trader];
    }

    /// @notice Returns the caller's encrypted quote balance handle (decryptable only by caller).
    function getQuoteBalance(address trader) external view returns (euint64) {
        return _quoteBalances[trader];
    }

    // -------------------------------------------------------------------------
    // Encrypted Limit Order Book
    // -------------------------------------------------------------------------

    /// @notice Submit a confidential limit order with encrypted price and quantity.
    function placeEncryptedOrder(
        Side side,
        externalEuint64 encLimitPrice,
        externalEuint64 encQty,
        bytes calldata inputProof
    ) external returns (uint256 orderId) {
        euint64 limitPrice = FHE.fromExternal(encLimitPrice, inputProof);
        euint64 qty = FHE.fromExternal(encQty, inputProof);

        orderId = nextOrderId++;
        _orders[orderId] = EncryptedOrder({
            id: orderId,
            trader: msg.sender,
            side: side,
            active: true,
            limitPrice: limitPrice,
            originalQty: qty,
            remainingQty: qty,
            createdAt: uint64(block.timestamp)
        });

        FHE.allowThis(limitPrice);
        FHE.allow(limitPrice, msg.sender);

        FHE.allowThis(qty);
        FHE.allow(qty, msg.sender);

        emit EncryptedOrderPlaced(orderId, msg.sender, side, uint64(block.timestamp));
    }

    /// @notice Cancel an open order without revealing its encrypted price or remaining size.
    function cancelOrder(uint256 orderId) external {
        EncryptedOrder storage order = _orders[orderId];
        if (order.trader == address(0)) revert OrderNotFound(orderId);
        if (order.trader != msg.sender) revert Unauthorized();
        if (!order.active) revert InactiveOrder(orderId);

        order.active = false;
        emit OrderCancelled(orderId, msg.sender);
    }

    function getOrderMeta(uint256 orderId)
        external
        view
        returns (address trader, Side side, bool active, uint64 createdAt)
    {
        EncryptedOrder storage o = _orders[orderId];
        if (o.trader == address(0)) revert OrderNotFound(orderId);
        return (o.trader, o.side, o.active, o.createdAt);
    }

    function getOrderEncryptedHandles(uint256 orderId)
        external
        view
        returns (euint64 limitPrice, euint64 originalQty, euint64 remainingQty)
    {
        EncryptedOrder storage o = _orders[orderId];
        if (o.trader == address(0)) revert OrderNotFound(orderId);
        return (o.limitPrice, o.originalQty, o.remainingQty);
    }

    // -------------------------------------------------------------------------
    // Branchless Homomorphic Midpoint Clearing Engine
    // -------------------------------------------------------------------------

    /// @notice Match a Buy order and a Sell order completely blind under FHE.
    /// @dev Executes the exact same homomorphic path whether orders cross or not.
    ///      If buyPrice < sellPrice or either party lacks collateral, settles 0 silently.
    function matchOrders(uint256 buyOrderId, uint256 sellOrderId) external returns (uint256 fillId) {
        EncryptedOrder storage buy = _orders[buyOrderId];
        EncryptedOrder storage sell = _orders[sellOrderId];

        if (buy.trader == address(0)) revert OrderNotFound(buyOrderId);
        if (sell.trader == address(0)) revert OrderNotFound(sellOrderId);
        if (buy.side != Side.Buy || sell.side != Side.Sell) revert InvalidOrderPair();
        if (!buy.active) revert InactiveOrder(buyOrderId);
        if (!sell.active) revert InactiveOrder(sellOrderId);
        if (buy.trader == sell.trader) revert SelfMatchNotAllowed();

        // 1. Homomorphic price crossing check: buy.limitPrice >= sell.limitPrice
        ebool priceCrossed = FHE.ge(buy.limitPrice, sell.limitPrice);

        // 2. Fair midpoint clearing price: (buyPrice + sellPrice) / 2
        euint64 clearingPrice = FHE.div(FHE.add(buy.limitPrice, sell.limitPrice), 2);

        // 3. Candidate fill quantity & quote notional
        euint64 candidateQty = FHE.min(buy.remainingQty, sell.remainingQty);
        euint64 candidateNotional = FHE.div(FHE.mul(candidateQty, clearingPrice), PRICE_SCALE);

        // 4. Encrypted solvency checks (branchless)
        euint64 zero = FHE.asEuint64(0);
        euint64 buyerQuote = _orZero(_quoteBalances[buy.trader], zero);
        euint64 buyerBase = _orZero(_baseBalances[buy.trader], zero);
        euint64 sellerBase = _orZero(_baseBalances[sell.trader], zero);
        euint64 sellerQuote = _orZero(_quoteBalances[sell.trader], zero);

        ebool hasQty = FHE.gt(candidateQty, zero);
        ebool buyerSolvent = FHE.ge(buyerQuote, candidateNotional);
        ebool sellerSolvent = FHE.ge(sellerBase, candidateQty);
        ebool canFill = FHE.and(FHE.and(priceCrossed, hasQty), FHE.and(buyerSolvent, sellerSolvent));

        // 5. Branchless settlement amounts (0 when canFill is encrypted false)
        euint64 actualFillQty = FHE.select(canFill, candidateQty, zero);
        euint64 actualNotional = FHE.select(canFill, candidateNotional, zero);
        euint64 settledPrice = FHE.select(canFill, clearingPrice, zero);

        // 6. Atomic encrypted vault balance updates
        euint64 newBuyerQuote = FHE.sub(buyerQuote, actualNotional);
        euint64 newBuyerBase = FHE.add(buyerBase, actualFillQty);
        euint64 newSellerBase = FHE.sub(sellerBase, actualFillQty);
        euint64 newSellerQuote = FHE.add(sellerQuote, actualNotional);

        _quoteBalances[buy.trader] = newBuyerQuote;
        _baseBalances[buy.trader] = newBuyerBase;
        _baseBalances[sell.trader] = newSellerBase;
        _quoteBalances[sell.trader] = newSellerQuote;

        _allowVault(newBuyerQuote, buy.trader);
        _allowVault(newBuyerBase, buy.trader);
        _allowVault(newSellerBase, sell.trader);
        _allowVault(newSellerQuote, sell.trader);

        // 7. Update remaining encrypted order quantities
        euint64 newBuyRem = FHE.sub(buy.remainingQty, actualFillQty);
        euint64 newSellRem = FHE.sub(sell.remainingQty, actualFillQty);
        buy.remainingQty = newBuyRem;
        sell.remainingQty = newSellRem;

        _allowVault(newBuyRem, buy.trader);
        _allowVault(newSellRem, sell.trader);

        // 8. Persist encrypted FillRecord with counterparty-only ACL
        fillId = nextFillId++;
        _fills[fillId] = FillRecord({
            id: fillId,
            buyOrderId: buyOrderId,
            sellOrderId: sellOrderId,
            buyer: buy.trader,
            seller: sell.trader,
            fillQty: actualFillQty,
            clearingPrice: settledPrice,
            notional: actualNotional,
            executed: canFill,
            settledAt: uint64(block.timestamp)
        });

        _allowFillCounterparties(actualFillQty, buy.trader, sell.trader);
        _allowFillCounterparties(settledPrice, buy.trader, sell.trader);
        _allowFillCounterparties(actualNotional, buy.trader, sell.trader);
        FHE.allowThis(canFill);
        FHE.allow(canFill, buy.trader);
        FHE.allow(canFill, sell.trader);

        emit BlindMatchProcessed(
            fillId,
            buyOrderId,
            sellOrderId,
            buy.trader,
            sell.trader,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------------------------
    // Selective Compliance / Auditor View-Key Disclosure
    // -------------------------------------------------------------------------

    /// @notice Grant a designated auditor read-only decryption rights to a specific settled fill.
    /// @dev Never exposes open orders, reserve limit prices, or vault balances.
    function grantFillAuditAccess(uint256 fillId, address auditor) external {
        if (auditor == address(0)) revert ZeroAuditorAddress();
        FillRecord storage fill = _fills[fillId];
        if (fill.buyer == address(0)) revert OrderNotFound(fillId);
        if (msg.sender != fill.buyer && msg.sender != fill.seller) revert Unauthorized();

        isFillAuditor[fillId][auditor] = true;
        FHE.allow(fill.fillQty, auditor);
        FHE.allow(fill.clearingPrice, auditor);
        FHE.allow(fill.notional, auditor);
        FHE.allow(fill.executed, auditor);

        emit AuditorAccessGranted(fillId, msg.sender, auditor);
    }

    function getFillEncryptedHandles(uint256 fillId)
        external
        view
        returns (
            address buyer,
            address seller,
            euint64 fillQty,
            euint64 clearingPrice,
            euint64 notional,
            ebool executed,
            uint64 settledAt
        )
    {
        FillRecord storage f = _fills[fillId];
        if (f.buyer == address(0)) revert OrderNotFound(fillId);
        return (f.buyer, f.seller, f.fillQty, f.clearingPrice, f.notional, f.executed, f.settledAt);
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _addSafe(euint64 current, euint64 delta) internal returns (euint64) {
        if (FHE.isInitialized(current)) {
            return FHE.add(current, delta);
        }
        return delta;
    }

    function _orZero(euint64 val, euint64 zero) internal pure returns (euint64) {
        if (FHE.isInitialized(val)) {
            return val;
        }
        return zero;
    }

    function _allowVault(euint64 handle, address owner) internal {
        FHE.allowThis(handle);
        FHE.allow(handle, owner);
    }

    function _allowFillCounterparties(euint64 handle, address buyer, address seller) internal {
        FHE.allowThis(handle);
        FHE.allow(handle, buyer);
        FHE.allow(handle, seller);
    }
}
