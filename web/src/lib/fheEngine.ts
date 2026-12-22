export type Perspective = "public" | "buyer" | "seller" | "auditor";

export interface VaultState {
  buyerBase: number;
  buyerQuote: number;
  sellerBase: number;
  sellerQuote: number;
}

export interface OrderRecord {
  id: number;
  side: "Buy" | "Sell";
  trader: "buyer" | "seller";
  traderLabel: string;
  limitPriceCents: number; // scaled by 100, e.g. 104 = $1.04
  originalQty: number;
  remainingQty: number;
  active: boolean;
  priceHandle: string;
  qtyHandle: string;
  remHandle: string;
  createdAt: string;
}

export interface FheCircuitStep {
  step: number;
  opcode: string;
  expression: string;
  outputType: "ebool" | "euint64" | "ACL";
  handle: string;
  note: string;
}

export interface FillRecord {
  id: number;
  buyOrderId: number;
  sellOrderId: number;
  fillQty: number;
  clearingPriceCents: number;
  notional: number;
  executed: boolean;
  reasonTag: "CROSSED_MIDPOINT" | "NON_CROSSED_ZERO" | "INSOLVENT_ZERO";
  auditorGranted: boolean;
  fillQtyHandle: string;
  clearingPriceHandle: string;
  notionalHandle: string;
  executedHandle: string;
  steps: FheCircuitStep[];
  settledAt: string;
}

export const BSC_TESTNET_CONFIG = {
  chainIdHex: "0x61",
  chainIdDec: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  explorerUrl: "https://testnet.bscscan.com",
  nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  veilBook: {
    address: "0x94d480c839DFBd4c705f8CD149E83576186A2e60",
    deployTx: "0x0b36ca304e81a4681c672eae43fc0f9b78bf63a955b195c42c18992504bc1e7c",
    deployBlock: 149989301,
    sourcifyUrl:
      "https://repo.sourcify.dev/contracts/full_match/97/0x94d480c839DFBd4c705f8CD149E83576186A2e60/",
  },
  zamaProtocol: {
    solidityPackage: "@fhevm/solidity@0.14.9 (ZamaBscConfig)",
    aclAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
    coprocessorAddress: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08",
    kmsVerifierAddress: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  },
};

export function makeCipherHandle(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const a = h1.toString(16).padStart(8, "0");
  const b = h2.toString(16).padStart(8, "0");
  const c = ((h1 ^ (h2 << 3)) >>> 0).toString(16).padStart(8, "0");
  const d = ((h2 ^ (h1 >>> 5)) >>> 0).toString(16).padStart(8, "0");
  return `0x${a}${b}${c}${d}`;
}

export function shortHandle(handle: string): string {
  return `${handle.slice(0, 10)}…${handle.slice(-6)}`;
}

export function formatUsdFromCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatUnits(n: number): string {
  return n.toLocaleString("en-US");
}

export function createOrder(
  id: number,
  side: "Buy" | "Sell",
  limitPriceCents: number,
  qty: number
): OrderRecord {
  const trader = side === "Buy" ? "buyer" : "seller";
  const now = new Date().toLocaleTimeString("en-GB", { hour12: false });
  return {
    id,
    side,
    trader,
    traderLabel: trader === "buyer" ? "Desk A (Buyer)" : "Desk B (Seller)",
    limitPriceCents,
    originalQty: qty,
    remainingQty: qty,
    active: true,
    priceHandle: makeCipherHandle(`order-${id}-price-${limitPriceCents}`),
    qtyHandle: makeCipherHandle(`order-${id}-qty-${qty}`),
    remHandle: makeCipherHandle(`order-${id}-rem-${qty}`),
    createdAt: now,
  };
}

/**
 * Exact deterministic mirror of VeilBookDarkPool.sol::matchOrders()
 * Executes the identical branchless FHE circuit for crossed, non-crossed, and under-collateralized pairs.
 */
export function runBranchlessFheMatch(
  fillId: number,
  buy: OrderRecord,
  sell: OrderRecord,
  vault: VaultState
): { updatedBuy: OrderRecord; updatedSell: OrderRecord; updatedVault: VaultState; fill: FillRecord } {
  const priceCrossed = buy.limitPriceCents >= sell.limitPriceCents;
  const clearingPriceCents = Math.floor((buy.limitPriceCents + sell.limitPriceCents) / 2);
  const candidateQty = Math.min(buy.remainingQty, sell.remainingQty);
  const candidateNotional = Math.floor((candidateQty * clearingPriceCents) / 100);

  const hasQty = candidateQty > 0;
  const buyerSolvent = vault.buyerQuote >= candidateNotional;
  const sellerSolvent = vault.sellerBase >= candidateQty;
  const canFill = priceCrossed && hasQty && buyerSolvent && sellerSolvent;

  const actualFillQty = canFill ? candidateQty : 0;
  const actualNotional = canFill ? candidateNotional : 0;
  const settledPrice = canFill ? clearingPriceCents : 0;

  const reasonTag: FillRecord["reasonTag"] = canFill
    ? "CROSSED_MIDPOINT"
    : !priceCrossed
      ? "NON_CROSSED_ZERO"
      : "INSOLVENT_ZERO";

  const updatedVault: VaultState = {
    buyerQuote: vault.buyerQuote - actualNotional,
    buyerBase: vault.buyerBase + actualFillQty,
    sellerBase: vault.sellerBase - actualFillQty,
    sellerQuote: vault.sellerQuote + actualNotional,
  };

  const newBuyRem = buy.remainingQty - actualFillQty;
  const newSellRem = sell.remainingQty - actualFillQty;

  const updatedBuy: OrderRecord = {
    ...buy,
    remainingQty: newBuyRem,
    remHandle: makeCipherHandle(`order-${buy.id}-rem-${newBuyRem}-fill-${fillId}`),
  };

  const updatedSell: OrderRecord = {
    ...sell,
    remainingQty: newSellRem,
    remHandle: makeCipherHandle(`order-${sell.id}-rem-${newSellRem}-fill-${fillId}`),
  };

  const steps: FheCircuitStep[] = [
    {
      step: 1,
      opcode: "FHE.ge",
      expression: "priceCrossed = FHE.ge(buy.limitPrice, sell.limitPrice)",
      outputType: "ebool",
      handle: makeCipherHandle(`f-${fillId}-crossed-${priceCrossed}`),
      note: "Compares encrypted bid and ask without revealing either price.",
    },
    {
      step: 2,
      opcode: "FHE.div(FHE.add)",
      expression: "clearingPrice = FHE.div(FHE.add(buyPrice, sellPrice), 2)",
      outputType: "euint64",
      handle: makeCipherHandle(`f-${fillId}-mid-${clearingPriceCents}`),
      note: "Computes exact 50/50 midpoint clearing price homomorphically.",
    },
    {
      step: 3,
      opcode: "FHE.min / FHE.mul",
      expression: "candidateNotional = FHE.div(FHE.mul(FHE.min(bRem, sRem), clearingPrice), 100)",
      outputType: "euint64",
      handle: makeCipherHandle(`f-${fillId}-notional-${candidateNotional}`),
      note: "Computes candidate fill size and quote notional inside ciphertext.",
    },
    {
      step: 4,
      opcode: "FHE.and(solvent)",
      expression: "canFill = FHE.and(priceCrossed, FHE.and(buyerSolvent, sellerSolvent))",
      outputType: "ebool",
      handle: makeCipherHandle(`f-${fillId}-canfill-${canFill}`),
      note: "Verifies both encrypted vault balances without reverting on shortfall.",
    },
    {
      step: 5,
      opcode: "FHE.select",
      expression: "actualFillQty = FHE.select(canFill, candidateQty, 0)",
      outputType: "euint64",
      handle: makeCipherHandle(`f-${fillId}-actual-${actualFillQty}`),
      note: "Branchless constant-path settlement — zero alpha leaked on non-match.",
    },
    {
      step: 6,
      opcode: "FHE.allow",
      expression: "FHE.allow(fillHandle, buyer); FHE.allow(fillHandle, seller);",
      outputType: "ACL",
      handle: makeCipherHandle(`f-${fillId}-acl`),
      note: "Restricts decryption strictly to counterparties (and optional auditor).",
    },
  ];

  const fill: FillRecord = {
    id: fillId,
    buyOrderId: buy.id,
    sellOrderId: sell.id,
    fillQty: actualFillQty,
    clearingPriceCents: settledPrice,
    notional: actualNotional,
    executed: canFill,
    reasonTag,
    auditorGranted: false,
    fillQtyHandle: makeCipherHandle(`fill-${fillId}-qty-${actualFillQty}`),
    clearingPriceHandle: makeCipherHandle(`fill-${fillId}-price-${settledPrice}`),
    notionalHandle: makeCipherHandle(`fill-${fillId}-notional-${actualNotional}`),
    executedHandle: makeCipherHandle(`fill-${fillId}-exec-${canFill}`),
    steps,
    settledAt: new Date().toLocaleTimeString("en-GB", { hour12: false }),
  };

  return { updatedBuy, updatedSell, updatedVault, fill };
}
