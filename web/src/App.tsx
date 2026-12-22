import { useState } from "react";
import {
  ShieldCheck,
  Lock,
  Eye,
  EyeOff,
  ArrowRightLeft,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  ExternalLink,
  Cpu,
  Layers,
  FileCode2,
} from "lucide-react";
import {
  BSC_TESTNET_CONFIG,
  createOrder,
  formatUnits,
  formatUsdFromCents,
  runBranchlessFheMatch,
  shortHandle,
  type FillRecord,
  type OrderRecord,
  type Perspective,
  type VaultState,
} from "./lib/fheEngine";

const INITIAL_VAULT: VaultState = {
  buyerBase: 0,
  buyerQuote: 100_000,
  sellerBase: 50_000,
  sellerQuote: 0,
};

const PERSPECTIVES: { id: Perspective; label: string; sub: string }[] = [
  { id: "public", label: "Public Mempool / MEV Bot", sub: "0% alpha visible" },
  { id: "buyer", label: "Desk A (Buyer)", sub: "Own vault & fills" },
  { id: "seller", label: "Desk B (Seller)", sub: "Own vault & fills" },
  { id: "auditor", label: "Compliance Auditor", sub: "ACL view-key only" },
];

const VERIFIED_TESTS = [
  { id: "01", name: "Encrypted vault deposits & strict owner-only ACL", ms: "462ms" },
  { id: "02", name: "Crossed midpoint match ($1.04 vs $1.00 → $1.02) & atomic settlement", ms: "490ms" },
  { id: "03", name: "Non-crossed pair ($0.96 vs $1.04) branchless 0-fill with zero leakage", ms: "209ms" },
  { id: "04", name: "Under-collateralized bid silent 0-fill (never reverts or leaks balance)", ms: "214ms" },
  { id: "05", name: "Selective auditor view-key ACL on settled fill (open bids stay sealed)", ms: "204ms" },
  { id: "06", name: "Encrypted order cancellation without decrypting price or size", ms: "18ms" },
];

const CONFIDENTIALITY_MATRIX = [
  {
    field: "Vault Base & Quote Balances",
    type: "euint64",
    publicView: "Ciphertext handle",
    buyer: "Own balance only",
    seller: "Own balance only",
    auditor: "Sealed (denied)",
  },
  {
    field: "Limit Order Price",
    type: "euint64",
    publicView: "Ciphertext handle",
    buyer: "Own orders only",
    seller: "Own orders only",
    auditor: "Never exposed",
  },
  {
    field: "Order Size & Remaining Qty",
    type: "euint64",
    publicView: "Ciphertext handle",
    buyer: "Own orders only",
    seller: "Own orders only",
    auditor: "Never exposed",
  },
  {
    field: "Did Orders Cross?",
    type: "ebool",
    publicView: "Hidden (branchless)",
    buyer: "Via own fill",
    seller: "Via own fill",
    auditor: "Via granted fill",
  },
  {
    field: "Settled Midpoint & Fill Qty",
    type: "euint64",
    publicView: "Ciphertext handle",
    buyer: "Own fills",
    seller: "Own fills",
    auditor: "Yes (after FHE.allow)",
  },
];

export default function App() {
  const [perspective, setPerspective] = useState<Perspective>("public");
  const [vault, setVault] = useState<VaultState>(INITIAL_VAULT);
  const [orders, setOrders] = useState<OrderRecord[]>([
    createOrder(1, "Buy", 104, 50_000),
    createOrder(2, "Sell", 100, 30_000),
  ]);
  const [fills, setFills] = useState<FillRecord[]>([]);
  const [nextOrderId, setNextOrderId] = useState(3);
  const [nextFillId, setNextFillId] = useState(1);

  const [buyPriceInput, setBuyPriceInput] = useState("1.04");
  const [buyQtyInput, setBuyQtyInput] = useState("50000");
  const [sellPriceInput, setSellPriceInput] = useState("1.00");
  const [sellQtyInput, setSellQtyInput] = useState("30000");

  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  const activeBuy = [...orders].reverse().find((o) => o.side === "Buy" && o.active);
  const activeSell = [...orders].reverse().find((o) => o.side === "Sell" && o.active);
  const latestFill = fills[0] ?? null;

  async function connectWallet() {
    setWalletMsg(null);
    const eth = (window as unknown as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) {
      setWalletMsg("No browser wallet detected — interactive FHE simulator is ready to use below.");
      return;
    }
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      if (accounts?.[0]) setWalletAddr(accounts[0]);
      try {
        await eth.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: BSC_TESTNET_CONFIG.chainIdHex }],
        });
        setWalletChainId(97);
      } catch {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: BSC_TESTNET_CONFIG.chainIdHex,
              chainName: BSC_TESTNET_CONFIG.chainName,
              rpcUrls: [BSC_TESTNET_CONFIG.rpcUrl],
              nativeCurrency: BSC_TESTNET_CONFIG.nativeCurrency,
              blockExplorerUrls: [BSC_TESTNET_CONFIG.explorerUrl],
            },
          ],
        });
        setWalletChainId(97);
      }
    } catch {
      setWalletMsg("Wallet connection cancelled.");
    }
  }

  function loadScenario(kind: "crossed" | "non-crossed" | "insolvent") {
    if (kind === "crossed") {
      setVault({ buyerBase: 0, buyerQuote: 100_000, sellerBase: 50_000, sellerQuote: 0 });
      setOrders([createOrder(1, "Buy", 104, 50_000), createOrder(2, "Sell", 100, 30_000)]);
      setBuyPriceInput("1.04");
      setBuyQtyInput("50000");
      setSellPriceInput("1.00");
      setSellQtyInput("30000");
    } else if (kind === "non-crossed") {
      setVault({ buyerBase: 0, buyerQuote: 100_000, sellerBase: 50_000, sellerQuote: 0 });
      setOrders([createOrder(1, "Buy", 96, 20_000), createOrder(2, "Sell", 104, 20_000)]);
      setBuyPriceInput("0.96");
      setBuyQtyInput("20000");
      setSellPriceInput("1.04");
      setSellQtyInput("20000");
    } else {
      setVault({ buyerBase: 0, buyerQuote: 5_000, sellerBase: 50_000, sellerQuote: 0 });
      setOrders([createOrder(1, "Buy", 104, 30_000), createOrder(2, "Sell", 100, 30_000)]);
      setBuyPriceInput("1.04");
      setBuyQtyInput("30000");
      setSellPriceInput("1.00");
      setSellQtyInput("30000");
    }
    setFills([]);
    setNextOrderId(3);
    setNextFillId(1);
  }

  function submitCustomOrders() {
    const bp = Math.max(1, Math.round(parseFloat(buyPriceInput || "1") * 100));
    const bq = Math.max(1, Math.round(parseFloat(buyQtyInput || "1000")));
    const sp = Math.max(1, Math.round(parseFloat(sellPriceInput || "1") * 100));
    const sq = Math.max(1, Math.round(parseFloat(sellQtyInput || "1000")));

    const newBuy = createOrder(nextOrderId, "Buy", bp, bq);
    const newSell = createOrder(nextOrderId + 1, "Sell", sp, sq);
    setOrders((prev) => [...prev, newBuy, newSell]);
    setNextOrderId((n) => n + 2);
  }

  function executeBlindMatch() {
    if (!activeBuy || !activeSell) return;
    const result = runBranchlessFheMatch(nextFillId, activeBuy, activeSell, vault);
    setVault(result.updatedVault);
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === result.updatedBuy.id) return result.updatedBuy;
        if (o.id === result.updatedSell.id) return result.updatedSell;
        return o;
      })
    );
    setFills((prev) => [result.fill, ...prev]);
    setNextFillId((n) => n + 1);
  }

  function grantAuditorViewKey(fillId: number) {
    setFills((prev) =>
      prev.map((f) => (f.id === fillId ? { ...f, auditorGranted: true } : f))
    );
  }

  function canSeeOrder(o: OrderRecord): boolean {
    if (perspective === "buyer" && o.trader === "buyer") return true;
    if (perspective === "seller" && o.trader === "seller") return true;
    return false;
  }

  function canSeeFill(f: FillRecord): boolean {
    if (perspective === "buyer" || perspective === "seller") return true;
    if (perspective === "auditor" && f.auditorGranted) return true;
    return false;
  }

  return (
    <div className="min-h-dvh bg-paper text-ink">
      {/* Top Institutional Navigation */}
      <header className="sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-3.5 md:px-8">
          <div className="flex items-center gap-3">
            <svg
              width="30"
              height="30"
              viewBox="0 0 32 32"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect width="32" height="32" rx="7" fill="#141413" />
              <path
                d="M8 10.5L16 22.5L24 10.5"
                stroke="#FAFAF9"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M12.5 10.5L16 15.8L19.5 10.5"
                stroke="#34D399"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-lg font-semibold tracking-tight text-ink">
                VeilBook
              </span>
              <span className="hidden rounded-full border border-bnb/25 bg-bnb-soft px-2.5 py-0.5 font-mono text-[11px] font-medium text-bnb sm:inline-block">
                BNB Testnet · 97
              </span>
            </div>
          </div>

          <nav className="hidden items-center gap-7 text-sm font-medium text-muted md:flex">
            <a href="#workbench" className="transition-colors hover:text-ink">
              Clearing Desk
            </a>
            <a href="#circuit" className="transition-colors hover:text-ink">
              FHE Circuit
            </a>
            <a href="#matrix" className="transition-colors hover:text-ink">
              Confidentiality Matrix
            </a>
            <a href="#protocol" className="transition-colors hover:text-ink">
              Protocol Proofs
            </a>
          </nav>

          <button
            type="button"
            onClick={connectWallet}
            className="inline-flex items-center gap-2 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-subtle active:scale-[0.98]"
          >
            <Wallet className="h-4 w-4 text-accent" />
            {walletAddr
              ? `${walletAddr.slice(0, 6)}…${walletAddr.slice(-4)}${walletChainId === 97 ? " · BSC" : ""}`
              : "Connect BSC Wallet"}
          </button>
        </div>
        {walletMsg && (
          <div className="border-t border-line bg-subtle px-5 py-2 text-center text-xs text-muted">
            {walletMsg}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-5 pb-20 pt-10 md:px-8 md:pt-14">
        {/* Editorial Hero */}
        <section className="grid gap-8 pb-10 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-8">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
              <ShieldCheck className="h-3.5 w-3.5" />
              Zama FHEVM Confidential Finance · BNB Smart Chain
            </div>
            <h1 className="font-display text-4xl font-semibold leading-[1.06] tracking-[-0.03em] text-ink sm:text-5xl lg:text-[3.4rem]">
              Match block orders in the dark. Clear at the midpoint on BNB Chain.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
              VeilBook is a branchless confidential OTC clearinghouse powered by Zama Fully
              Homomorphic Encryption. Limit prices, order sizes, and vault balances remain encrypted
              on-chain — neutralizing MEV front-running while supporting selective auditor
              view-keys.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 lg:col-span-4">
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="font-mono text-xl font-semibold text-accent tabular-nums">6 / 6</div>
              <div className="mt-1 text-xs text-muted">FHEVM tests passing</div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="font-mono text-xl font-semibold text-ink tabular-nums">0.00%</div>
              <div className="mt-1 text-xs text-muted">Mempool alpha leaked</div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="font-mono text-xl font-semibold text-bnb tabular-nums">97</div>
              <div className="mt-1 text-xs text-muted">ZamaBscConfig ID</div>
            </div>
          </div>
        </section>

        {/* Interactive 3-Lens Dark-Pool Clearing Workbench */}
        <section
          id="workbench"
          className="rounded-2xl border border-line-strong bg-surface shadow-[0_8px_30px_-18px_rgba(20,20,19,0.14)]"
        >
          {/* Perspective Bar */}
          <div className="flex flex-col gap-4 border-b border-line p-5">
            <div>
              <h2 className="font-display text-xl font-semibold text-ink">
                Live 3-Lens Dark-Pool Clearing Workbench
              </h2>
              <p className="mt-0.5 text-sm text-muted">
                Switch perspectives to inspect exactly what Zama&apos;s ACL reveals — and hides — on
                every transaction.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {PERSPECTIVES.map((p) => {
                const active = perspective === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPerspective(p.id)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-ink bg-ink text-paper"
                        : "border-line bg-paper text-ink hover:border-line-strong hover:bg-subtle"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      {p.id === "public" ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {p.label}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] ${active ? "text-paper/75" : "text-muted"}`}
                    >
                      {p.sub}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scenario Presets Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-subtle/60 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-muted">1-Click Scenarios:</span>
              <button
                type="button"
                onClick={() => loadScenario("crossed")}
                className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 font-medium text-ink hover:border-accent hover:text-accent"
              >
                Crossed Block ($1.04 vs $1.00 → $1.02)
              </button>
              <button
                type="button"
                onClick={() => loadScenario("non-crossed")}
                className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 font-medium text-ink hover:border-bnb hover:text-bnb"
              >
                Non-Crossed ($0.96 vs $1.04 → 0 Fill)
              </button>
              <button
                type="button"
                onClick={() => loadScenario("insolvent")}
                className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 font-medium text-ink hover:border-danger hover:text-danger"
              >
                Under-Collateralized Bid (Silent 0 Fill)
              </button>
            </div>

            <button
              type="button"
              onClick={executeBlindMatch}
              disabled={!activeBuy || !activeSell}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white shadow-xs transition-opacity hover:opacity-92 active:scale-[0.98] disabled:opacity-40"
            >
              <ArrowRightLeft className="h-4 w-4" />
              Run Blind FHE Match (matchOrders)
            </button>
          </div>

          {/* Workbench 3-Column Grid */}
          <div className="grid divide-y divide-line lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left Column: Encrypted Vaults + Custom Order Form */}
            <div className="p-5 lg:col-span-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-ink">Confidential Vault Collateral</h3>
                <span className="font-mono text-[11px] text-muted">euint64</span>
              </div>

              <div className="mt-3 space-y-2.5">
                <div className="rounded-xl border border-line bg-paper p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-ink">
                    <span>Desk A (Buyer Vault)</span>
                    <span className="font-mono text-[11px] text-muted">0x7099…79C8</span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <div className="text-[11px] text-muted">cUSDT Quote</div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {perspective === "buyer"
                          ? formatUsdFromCents(vault.buyerQuote)
                          : shortHandle(`0x8f4a91d2e30b${vault.buyerQuote.toString(16).padStart(8, "0")}c21e`)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted">cRWA Base</div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {perspective === "buyer"
                          ? `${formatUnits(vault.buyerBase)} u`
                          : shortHandle(`0x1c7e44a9f01b${vault.buyerBase.toString(16).padStart(8, "0")}99b4`)}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-paper p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-ink">
                    <span>Desk B (Seller Vault)</span>
                    <span className="font-mono text-[11px] text-muted">0x3C44…93BC</span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <div className="text-[11px] text-muted">cUSDT Quote</div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {perspective === "seller"
                          ? formatUsdFromCents(vault.sellerQuote)
                          : shortHandle(`0x4d2b88c1a77f${vault.sellerQuote.toString(16).padStart(8, "0")}0e51`)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted">cRWA Base</div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {perspective === "seller"
                          ? `${formatUnits(vault.sellerBase)} u`
                          : shortHandle(`0x9b6f12d4e83a${vault.sellerBase.toString(16).padStart(8, "0")}77a2`)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Submit Custom Encrypted Pair */}
              <div className="mt-5 border-t border-line pt-4">
                <div className="text-xs font-semibold text-ink">Submit Custom Encrypted Pair</div>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <label className="block text-xs">
                    <span className="text-muted">Buy Limit ($)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={buyPriceInput}
                      onChange={(e) => setBuyPriceInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-sm text-ink"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="text-muted">Buy Qty</span>
                    <input
                      type="number"
                      step="1000"
                      value={buyQtyInput}
                      onChange={(e) => setBuyQtyInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-sm text-ink"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="text-muted">Sell Limit ($)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={sellPriceInput}
                      onChange={(e) => setSellPriceInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-sm text-ink"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="text-muted">Sell Qty</span>
                    <input
                      type="number"
                      step="1000"
                      value={sellQtyInput}
                      onChange={(e) => setSellQtyInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-sm text-ink"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={submitCustomOrders}
                  className="mt-3 w-full rounded-lg border border-line-strong bg-paper px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
                >
                  Encrypt &amp; Post New Buy/Sell Pair
                </button>
              </div>
            </div>

            {/* Center Column: Encrypted Dark Orderbook */}
            <div className="p-5 lg:col-span-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-ink">Encrypted Dark Orderbook</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 font-mono text-[11px] text-muted">
                  <Lock className="h-3 w-3" />
                  {perspective === "public" ? "MEV Blind" : `Viewing as ${perspective}`}
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                {orders.slice(-4).map((o) => {
                  const visible = canSeeOrder(o);
                  return (
                    <div
                      key={o.id}
                      className="rounded-xl border border-line bg-paper p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                              o.side === "Buy"
                                ? "bg-accent-soft text-accent"
                                : "bg-bnb-soft text-bnb"
                            }`}
                          >
                            {o.side.toUpperCase()} #{o.id}
                          </span>
                          <span className="font-medium text-ink">{o.traderLabel}</span>
                        </div>
                        <span className="font-mono text-[11px] text-muted">{o.createdAt}</span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono tabular-nums">
                        <div>
                          <div className="text-[11px] text-muted">Limit Price</div>
                          {visible ? (
                            <div className="mt-0.5 text-sm font-semibold text-ink">
                              {formatUsdFromCents(o.limitPriceCents)}
                            </div>
                          ) : (
                            <div className="mt-0.5 text-[11px] text-muted">
                              {shortHandle(o.priceHandle)}
                            </div>
                          )}
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">Remaining Qty</div>
                          {visible ? (
                            <div className="mt-0.5 text-sm font-semibold text-ink">
                              {formatUnits(o.remainingQty)}{" "}
                              <span className="text-[11px] font-normal text-muted">
                                / {formatUnits(o.originalQty)}
                              </span>
                            </div>
                          ) : (
                            <div className="mt-0.5 text-[11px] text-muted">
                              {shortHandle(o.remHandle)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {perspective === "public" && (
                <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft p-3 text-xs text-accent">
                  <div className="font-semibold">MEV Bot Inspection: 0.00% Alpha Extracted</div>
                  <p className="mt-0.5 text-ink/80">
                    Public observers only see opaque 32-byte Zama FHE handles. Neither reserve
                    prices nor remaining liquidity can be front-run.
                  </p>
                </div>
              )}
            </div>

            {/* Right Column: Settled Fills & Selective Auditor View-Key */}
            <div className="p-5 lg:col-span-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-ink">Settled Fills &amp; Auditor ACL</h3>
                <span className="font-mono text-[11px] text-muted">FillRecord</span>
              </div>

              {fills.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-line-strong bg-paper p-6 text-center">
                  <ArrowRightLeft className="mx-auto h-6 w-6 text-muted" />
                  <p className="mt-2 text-sm font-medium text-ink">No blind matches settled yet</p>
                  <p className="mt-1 text-xs text-muted">
                    Click <strong>Run Blind FHE Match</strong> above to execute the branchless
                    midpoint clearing circuit.
                  </p>
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {fills.slice(0, 3).map((f) => {
                    const decrypted = canSeeFill(f);
                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border border-line bg-paper p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-ink">
                            Fill #{f.id} (Buy #{f.buyOrderId} × Sell #{f.sellOrderId})
                          </span>
                          <span className="font-mono text-[11px] text-muted">{f.settledAt}</span>
                        </div>

                        {decrypted ? (
                          <div className="mt-2.5 space-y-2">
                            <div
                              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] font-semibold ${
                                f.executed
                                  ? "bg-accent-soft text-accent"
                                  : "bg-bnb-soft text-bnb"
                              }`}
                            >
                              {f.executed ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5" />
                              )}
                              {f.executed
                                ? "EXECUTED AT MIDPOINT"
                                : f.reasonTag === "NON_CROSSED_ZERO"
                                  ? "BRANCHLESS 0-FILL (PRICES DID NOT CROSS)"
                                  : "BRANCHLESS 0-FILL (INSUFFICIENT COLLATERAL)"}
                            </div>

                            <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface p-2.5 font-mono tabular-nums">
                              <div>
                                <div className="text-[10px] text-muted">Clearing</div>
                                <div className="font-semibold text-ink">
                                  {f.executed ? formatUsdFromCents(f.clearingPriceCents) : "$0.00"}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-muted">Fill Qty</div>
                                <div className="font-semibold text-ink">
                                  {formatUnits(f.fillQty)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-muted">Notional</div>
                                <div className="font-semibold text-ink">
                                  {formatUsdFromCents(f.notional)}
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2.5 rounded-lg border border-line bg-surface p-2.5 font-mono text-[11px] text-muted">
                            <div>fillQty: {shortHandle(f.fillQtyHandle)}</div>
                            <div>clearingPrice: {shortHandle(f.clearingPriceHandle)}</div>
                            <div>executed: {shortHandle(f.executedHandle)}</div>
                            {perspective === "auditor" && (
                              <div className="mt-1.5 font-sans font-semibold text-danger">
                                ACL Denied — awaiting counterparty grantFillAuditAccess()
                              </div>
                            )}
                          </div>
                        )}

                        <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
                          {f.auditorGranted ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent">
                              <KeyRound className="h-3.5 w-3.5" />
                              Auditor View-Key Active (FHE.allow)
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => grantAuditorViewKey(f.id)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-accent hover:text-accent"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              Grant Auditor View-Key (FHE.allow)
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* FHE Circuit Execution Trace */}
          <div id="circuit" className="border-t border-line bg-subtle/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-accent" />
                <h3 className="text-sm font-semibold text-ink">
                  Homomorphic FHE Circuit Trace (Branchless Constant-Path Execution)
                </h3>
              </div>
              <span className="font-mono text-xs text-muted">
                {latestFill
                  ? `Last run: Fill #${latestFill.id} · 6 FHE opcodes executed identically`
                  : "Run a blind match above to inspect live ciphertext handles"}
              </span>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {(latestFill?.steps ?? [
                {
                  step: 1,
                  opcode: "FHE.ge",
                  expression: "priceCrossed = FHE.ge(buy.limitPrice, sell.limitPrice)",
                  outputType: "ebool",
                  handle: "0x8f4a91d2…09c21e",
                  note: "Compares encrypted bid and ask without revealing either price.",
                },
                {
                  step: 2,
                  opcode: "FHE.div(FHE.add)",
                  expression: "clearingPrice = FHE.div(FHE.add(buyPrice, sellPrice), 2)",
                  outputType: "euint64",
                  handle: "0x2b9e44c1…771a03",
                  note: "Computes exact 50/50 midpoint clearing price homomorphically.",
                },
                {
                  step: 3,
                  opcode: "FHE.select",
                  expression: "actualFillQty = FHE.select(canFill, candidateQty, 0)",
                  outputType: "euint64",
                  handle: "0x5c10d8a7…3e8f12",
                  note: "Branchless settlement — zero alpha leaked on non-match.",
                },
              ]).map((s) => (
                <div
                  key={s.step}
                  className="min-w-0 rounded-xl border border-line bg-surface p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-accent">
                      Step {s.step} · {s.opcode}
                    </span>
                    <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">
                      {s.outputType}
                    </span>
                  </div>
                  <div className="mt-1.5 truncate font-mono text-[11px] text-ink">
                    {s.expression}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-muted">
                    handle: {s.handle.length > 20 ? shortHandle(s.handle) : s.handle}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{s.note}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Confidentiality Design Matrix */}
        <section id="matrix" className="mt-16">
          <div className="flex items-center gap-2 text-xs font-semibold text-accent">
            <Layers className="h-4 w-4" />
            Confidentiality Architecture
          </div>
          <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            What stays encrypted — and who can decrypt it
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Every sensitive financial variable is enforced at the Zama Protocol ACL contract level
            on BNB Smart Chain, never in frontend obfuscation.
          </p>

          <div className="mt-5 overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-line bg-subtle/70 text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">On-Chain State</th>
                  <th className="px-4 py-3">Zama Type</th>
                  <th className="px-4 py-3">Public / MEV Bot</th>
                  <th className="px-4 py-3">Buyer (Desk A)</th>
                  <th className="px-4 py-3">Seller (Desk B)</th>
                  <th className="px-4 py-3">Auditor (ACL)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {CONFIDENTIALITY_MATRIX.map((row) => (
                  <tr key={row.field} className="hover:bg-subtle/30">
                    <td className="px-4 py-3 font-medium text-ink">{row.field}</td>
                    <td className="px-4 py-3 font-mono text-xs text-accent">{row.type}</td>
                    <td className="px-4 py-3 text-muted">{row.publicView}</td>
                    <td className="px-4 py-3 text-ink">{row.buyer}</td>
                    <td className="px-4 py-3 text-ink">{row.seller}</td>
                    <td className="px-4 py-3 font-medium text-ink">{row.auditor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Verified BSC Testnet Protocol & Test Proofs */}
        <section id="protocol" className="mt-16 grid gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-line bg-surface p-6 lg:col-span-6">
            <div className="flex items-center gap-2 text-xs font-semibold text-bnb">
              <FileCode2 className="h-4 w-4" />
              BNB Smart Chain Testnet (Chain ID 97)
            </div>
            <h3 className="mt-1 font-display text-xl font-semibold text-ink">
              Native ZamaBscConfig Integration
            </h3>
            <p className="mt-2 text-sm text-muted">
              <code>VeilBookDarkPool.sol</code> inherits <code>ZamaBscConfig</code> from{" "}
              <code>@fhevm/solidity@0.14.9</code>, automatically binding to Zama&apos;s official BSC
              Testnet host contracts:
            </p>
            <div className="mt-4 rounded-xl border border-accent/30 bg-accent-soft/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-accent">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  VeilBookDarkPool · Deployed on BSC Testnet
                </div>
                <span className="rounded-full border border-accent/25 bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-accent">
                  Sourcify exact match
                </span>
              </div>
              <a
                href={`${BSC_TESTNET_CONFIG.explorerUrl}/address/${BSC_TESTNET_CONFIG.veilBook.address}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 block break-all font-mono text-sm font-semibold text-ink hover:text-accent"
              >
                {BSC_TESTNET_CONFIG.veilBook.address}
              </a>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-medium">
                <a
                  href={`${BSC_TESTNET_CONFIG.explorerUrl}/address/${BSC_TESTNET_CONFIG.veilBook.address}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  View contract on BscScan
                  <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={`${BSC_TESTNET_CONFIG.explorerUrl}/tx/${BSC_TESTNET_CONFIG.veilBook.deployTx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  Deployment tx · block {BSC_TESTNET_CONFIG.veilBook.deployBlock.toLocaleString("en-US")}
                  <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={BSC_TESTNET_CONFIG.veilBook.sourcifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  Verified source on Sourcify
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
            <dl className="mt-3 space-y-2.5 font-mono text-xs">
              {[
                { label: "Zama ACL (BSC Testnet 97)", addr: BSC_TESTNET_CONFIG.zamaProtocol.aclAddress },
                { label: "Zama Coprocessor / FHEVMExecutor", addr: BSC_TESTNET_CONFIG.zamaProtocol.coprocessorAddress },
                { label: "Zama KMSVerifier", addr: BSC_TESTNET_CONFIG.zamaProtocol.kmsVerifierAddress },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-line bg-paper p-3">
                  <dt className="flex items-center justify-between text-[11px] text-muted">
                    <span>{item.label}</span>
                    <a
                      href={`${BSC_TESTNET_CONFIG.explorerUrl}/address/${item.addr}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-accent hover:underline"
                    >
                      BscScan
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </dt>
                  <dd className="mt-0.5 break-all text-ink">{item.addr}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-6 lg:col-span-6">
            <div className="flex items-center gap-2 text-xs font-semibold text-accent">
              <CheckCircle2 className="h-4 w-4" />
              Verified Hardhat FHEVM Test Suite
            </div>
            <h3 className="mt-1 font-display text-xl font-semibold text-ink">
              6 / 6 Real FHEVM Contract Tests Passing
            </h3>
            <p className="mt-2 text-sm text-muted">
              Verified with <code>@fhevm/hardhat-plugin</code> using real encrypted inputs, ZKPoK
              proofs, and user decryption assertions:
            </p>
            <ul className="mt-4 space-y-2">
              {VERIFIED_TESTS.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper px-3 py-2 text-xs"
                >
                  <span className="flex items-center gap-2 text-ink">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent" />
                    <span>{t.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                    {t.ms}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      {/* Institutional Footer */}
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-5 py-7 text-xs text-muted sm:flex-row sm:items-center sm:justify-between md:px-8">
          <div>
            <span className="font-semibold text-ink">VeilBook</span> — Confidential OTC &amp;
            Dark-Pool Settlement on BNB Chain (Zama Season 6).
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="https://saddammalik.com"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-ink hover:text-accent"
            >
              Designed, developed &amp; built by Saddam Malik
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://github.com/malikdevhunk/veilbook"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              GitHub Repo
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
