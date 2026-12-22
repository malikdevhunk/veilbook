import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

describe("VeilBookDarkPool (Zama FHEVM on BNB Chain)", function () {
  let darkPool: any;
  let darkPoolAddr: string;
  let buyer: HardhatEthersSigner;
  let seller: HardhatEthersSigner;
  let auditor: HardhatEthersSigner;
  let snooper: HardhatEthersSigner;

  beforeEach(async function () {
    const signers = await ethers.getSigners();
    buyer = signers[0];
    seller = signers[1];
    auditor = signers[2];
    snooper = signers[3];

    const Factory = await ethers.getContractFactory("VeilBookDarkPool");
    darkPool = await Factory.deploy();
    await darkPool.waitForDeployment();
    darkPoolAddr = await darkPool.getAddress();
  });

  async function depositQuote(trader: HardhatEthersSigner, amount: bigint) {
    const enc = await fhevm.createEncryptedInput(darkPoolAddr, trader.address).add64(amount).encrypt();
    await (await darkPool.connect(trader).depositQuote(enc.handles[0], enc.inputProof)).wait();
  }

  async function depositBase(trader: HardhatEthersSigner, amount: bigint) {
    const enc = await fhevm.createEncryptedInput(darkPoolAddr, trader.address).add64(amount).encrypt();
    await (await darkPool.connect(trader).depositBase(enc.handles[0], enc.inputProof)).wait();
  }

  async function placeOrder(trader: HardhatEthersSigner, side: number, priceScaled: bigint, qty: bigint) {
    const enc = await fhevm
      .createEncryptedInput(darkPoolAddr, trader.address)
      .add64(priceScaled)
      .add64(qty)
      .encrypt();
    const tx = await darkPool
      .connect(trader)
      .placeEncryptedOrder(side, enc.handles[0], enc.handles[1], enc.inputProof);
    await tx.wait();
  }

  async function decrypt64(handle: string, signer: HardhatEthersSigner): Promise<bigint> {
    return await fhevm.userDecryptEuint(FhevmType.euint64, handle, darkPoolAddr, signer);
  }

  it("1. shields encrypted base & quote vault balances with strict owner-only ACL", async function () {
    await depositQuote(buyer, 100_000n);
    await depositBase(seller, 50_000n);

    const buyerQuoteHandle = await darkPool.getQuoteBalance(buyer.address);
    const sellerBaseHandle = await darkPool.getBaseBalance(seller.address);

    expect(await decrypt64(buyerQuoteHandle, buyer)).to.equal(100_000n);
    expect(await decrypt64(sellerBaseHandle, seller)).to.equal(50_000n);

    // Snooper cannot decrypt buyer's quote balance
    let failed = false;
    try {
      await decrypt64(buyerQuoteHandle, snooper);
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
  });

  it("2. matches crossed encrypted orders at the exact homomorphic midpoint & settles atomically", async function () {
    // Buyer deposits 100,000 quote ($1,000.00 scaled by 100)
    // Seller deposits 50,000 base units
    await depositQuote(buyer, 100_000n);
    await depositBase(seller, 50_000n);

    // Buyer bids 50,000 units @ 104 ($1.04)
    await placeOrder(buyer, 0, 104n, 50_000n);
    // Seller asks 30,000 units @ 100 ($1.00)
    await placeOrder(seller, 1, 100n, 30_000n);

    // Blind midpoint match: clearingPrice = (104 + 100)/2 = 102 ($1.02)
    // fillQty = min(50_000, 30_000) = 30_000
    // notional = 30_000 * 102 / 100 = 30,600
    const tx = await darkPool.matchOrders(1, 2);
    const receipt = await tx.wait();
    expect(receipt.status).to.equal(1);

    const fill = await darkPool.getFillEncryptedHandles(1);
    expect(await decrypt64(fill.fillQty, buyer)).to.equal(30_000n);
    expect(await decrypt64(fill.clearingPrice, buyer)).to.equal(102n);
    expect(await decrypt64(fill.notional, buyer)).to.equal(30_600n);
    expect(await fhevm.userDecryptEbool(fill.executed, darkPoolAddr, buyer)).to.equal(true);

    // Verify atomic encrypted vault balance updates
    expect(await decrypt64(await darkPool.getQuoteBalance(buyer.address), buyer)).to.equal(69_400n);
    expect(await decrypt64(await darkPool.getBaseBalance(buyer.address), buyer)).to.equal(30_000n);
    expect(await decrypt64(await darkPool.getBaseBalance(seller.address), seller)).to.equal(20_000n);
    expect(await decrypt64(await darkPool.getQuoteBalance(seller.address), seller)).to.equal(30_600n);

    // Verify partial fill remaining quantity on buy order (50,000 - 30,000 = 20,000)
    const buyHandles = await darkPool.getOrderEncryptedHandles(1);
    const sellHandles = await darkPool.getOrderEncryptedHandles(2);
    expect(await decrypt64(buyHandles.remainingQty, buyer)).to.equal(20_000n);
    expect(await decrypt64(sellHandles.remainingQty, seller)).to.equal(0n);
  });

  it("3. settles 0 branchlessly when orders do NOT cross (zero alpha leakage)", async function () {
    await depositQuote(buyer, 100_000n);
    await depositBase(seller, 50_000n);

    // Buyer bids $0.96 (96), Seller asks $1.04 (104) -> does NOT cross
    await placeOrder(buyer, 0, 96n, 20_000n);
    await placeOrder(seller, 1, 104n, 20_000n);

    // Must NOT revert — executes identical branchless FHE circuit
    await (await darkPool.matchOrders(1, 2)).wait();

    const fill = await darkPool.getFillEncryptedHandles(1);
    expect(await decrypt64(fill.fillQty, buyer)).to.equal(0n);
    expect(await decrypt64(fill.clearingPrice, buyer)).to.equal(0n);
    expect(await fhevm.userDecryptEbool(fill.executed, darkPoolAddr, buyer)).to.equal(false);

    // Balances remain 100% untouched
    expect(await decrypt64(await darkPool.getQuoteBalance(buyer.address), buyer)).to.equal(100_000n);
    expect(await decrypt64(await darkPool.getBaseBalance(seller.address), seller)).to.equal(50_000n);
  });

  it("4. settles 0 branchlessly when buyer is under-collateralized (never leaks balance)", async function () {
    await depositQuote(buyer, 5_000n); // Too small for 30,000 * 1.02 = 30,600
    await depositBase(seller, 50_000n);

    await placeOrder(buyer, 0, 104n, 30_000n);
    await placeOrder(seller, 1, 100n, 30_000n);

    await (await darkPool.matchOrders(1, 2)).wait();

    const fill = await darkPool.getFillEncryptedHandles(1);
    expect(await decrypt64(fill.fillQty, buyer)).to.equal(0n);
    expect(await fhevm.userDecryptEbool(fill.executed, darkPoolAddr, buyer)).to.equal(false);
    expect(await decrypt64(await darkPool.getQuoteBalance(buyer.address), buyer)).to.equal(5_000n);
  });

  it("5. supports selective auditor view-key ACL on settled fills without exposing open orders", async function () {
    await depositQuote(buyer, 100_000n);
    await depositBase(seller, 50_000n);

    await placeOrder(buyer, 0, 108n, 25_000n);
    await placeOrder(seller, 1, 100n, 25_000n);
    await (await darkPool.matchOrders(1, 2)).wait();

    // Before grant: auditor cannot decrypt fill
    const fill = await darkPool.getFillEncryptedHandles(1);
    let deniedBefore = false;
    try {
      await decrypt64(fill.clearingPrice, auditor);
    } catch {
      deniedBefore = true;
    }
    expect(deniedBefore).to.equal(true);

    // Buyer grants selective compliance access to auditor for fill #1
    await (await darkPool.connect(buyer).grantFillAuditAccess(1, auditor.address)).wait();
    expect(await darkPool.isFillAuditor(1, auditor.address)).to.equal(true);

    // Auditor CAN now decrypt the settled fill (midpoint = 104, qty = 25,000, notional = 26,000)
    expect(await decrypt64(fill.clearingPrice, auditor)).to.equal(104n);
    expect(await decrypt64(fill.fillQty, auditor)).to.equal(25_000n);
    expect(await decrypt64(fill.notional, auditor)).to.equal(26_000n);

    // Auditor STILL CANNOT decrypt buyer's original reserve limit price (108) or vault balance!
    const buyHandles = await darkPool.getOrderEncryptedHandles(1);
    let deniedOrder = false;
    try {
      await decrypt64(buyHandles.limitPrice, auditor);
    } catch {
      deniedOrder = true;
    }
    expect(deniedOrder).to.equal(true);
  });

  it("6. allows traders to cancel open orders without decrypting order parameters", async function () {
    await placeOrder(buyer, 0, 105n, 10_000n);
    await (await darkPool.connect(buyer).cancelOrder(1)).wait();
    const meta = await darkPool.getOrderMeta(1);
    expect(meta.active).to.equal(false);
  });
});
