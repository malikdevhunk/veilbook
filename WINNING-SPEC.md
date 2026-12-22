# VeilBook — Winning Specification
**BNB Chain Privacy Hackathon (Zama Developer Program Mainnet Season 6)**

---

## 1. Verified Hackathon Rules & Prize Mapping
- **Event**: BNB Privacy Hackathon (hosted by BNB Chain on HackQuest)
- **Window**: Dec 15, 2026 – Jan 15, 2027 23:59 UTC (**Jan 16, 2027 5:29 AM IST**)
- **Primary Target Track**: **Zama — Confidential Onchain Finance**
  - Prize pool: **10,000 cUSDT** (1st: 3,500 / 2nd: 2,500 / 3rd: 2,000 / 4th–5th: 1,000 cUSDT)
  - Network: **BNB Smart Chain Testnet (Chain ID 97)** using Zama Protocol (`@fhevm/solidity` `ZamaBscConfig`)
- **Returning Builder Bonus (CONFIRMED ELIGIBLE)**:
  - **10,000 cUSDT dedicated bonus pool** for builders who submitted to a previous season of the Zama Developer Program and win any track with a Zama-integrated project using the same GitHub account.
  - Verified prior submission: `https://github.com/malikdevhunk/cipher-mines` (GitHub account: `malikdevhunk`).
  - No separate application required — matched automatically by GitHub username `malikdevhunk`.
- **Mandatory Submission Deliverables (HackQuest + Zama Track)**:
  1. Public GitHub codebase under `malikdevhunk` (smart contracts + frontend + tests + clear docs)
  2. Live functioning BSC Testnet (Chain ID 97) contract deployment
  3. Live deployed web demo URL
  4. 3-minute pitch & demo video
  5. X thread/article introducing the project (tagging `@zama` and `@BNBCHAIN`, `#ZamaDeveloperProgram`)
- **Judging Criteria (Zama)**:
  1. **Use case**: Does confidentiality unlock something impossible in the open? Would it break if public?
  2. **Confidentiality design**: Exactly what stays encrypted, and who can decrypt it?
  3. **Functionality**: End-to-end working app on BNB Smart Chain testnet.
  4. **User experience**: Makes encrypted state effortless to understand and operate.
  5. **Mainnet readiness**: Clean, well-tested, documented code with a clear path to production.
- **Credit Rule**: Anonymous judging is NOT required. Include visible credit: `Designed, developed & built by Saddam Malik` linking to `https://saddammalik.com`.

---

## 2. The Unforgettable Concept: VeilBook
**One-sentence hook**: *VeilBook is a branchless, MEV-proof confidential OTC & dark-pool clearinghouse on BNB Chain where institutions match encrypted block orders homomorphically at the midpoint — without ever revealing reserve prices, order sizes, or unmatched liquidity.*

### Why it breaks if data were public
On public BNB Chain orderbooks and DEXs, posting a $500K block trade leaks your reserve price and size to MEV bots within a single 3-second block, triggering front-running and 4–12% slippage. Even off-chain OTC desks force traders to reveal their reserve price to a broker. A dark pool *cannot exist* without FHE: if prices or sizes are visible on-chain, the dark pool ceases to be dark.

### Why VeilBook beats typical hackathon entries
- Most entries will be textbook confidential payroll or a 1-item sealed-bid auction.
- VeilBook implements **two-sided continuous encrypted order matching** with **branchless constant-path FHE settlement**:
  - **Zero-leakage matching**: If two orders do *not* cross (`buyPrice < sellPrice`) or either trader lacks sufficient encrypted collateral, the contract executes the exact same FHE circuit and settles `fillQty = 0`. An on-chain observer cannot distinguish a crossed match from a non-match or an under-collateralized attempt.
  - **Midpoint fair clearing**: Crossed orders clear at `clearingPrice = (buyPrice + sellPrice) / 2` computed under FHE (`FHE.div(FHE.add(buyPrice, sellPrice), 2)`), splitting price improvement 50/50 between buyer and seller.
  - **Selective Auditor View-Keys**: Any trader can grant a designated compliance auditor (`grantAuditorAccess`) read-only decryption permission (`FHE.allow`) to **settled fill records only** — never open orders, never reserve prices, never competitor data.

---

## 3. Confidentiality Matrix (What Stays Encrypted & Who Can Decrypt)

| State / Field | Solidity Type | Public Observer / MEV Bot | Maker (Seller) | Taker (Buyer) | Authorized Auditor |
|---|---|---|---|---|---|
| Vault Base & Quote Balances | `euint64` | Ciphertext handle only | Own balance only | Own balance only | No (unless granted) |
| Order Limit Price | `euint64` | Ciphertext handle only | Own order only | Own order only | Never |
| Order Size / Remaining Qty | `euint64` | Ciphertext handle only | Own order only | Own order only | Never |
| Whether Orders Crossed | `ebool` | Hidden (branchless) | Via own fill | Via own fill | Via settled fill |
| Settled Clearing Price & Fill Qty | `euint64` | Ciphertext handle only | Own fill | Own fill | Yes (if granted via ACL) |
| Order ID, Timestamps, Pair ID | `uint256` | Public metadata | Public | Public | Public |

---

## 4. Technical Architecture
- **Smart Contracts** (`/workspace/hackathons/bnb-privacy-zama/contracts`):
  - Hardhat + TypeScript + `@fhevm/solidity@0.13.4` + `@fhevm/hardhat-plugin@0.4.2`
  - `VeilBookDarkPool.sol` inheriting `ZamaBscConfig` (works identically on local Hardhat FHEVM mock `31337`, **BNB Smart Chain Testnet `97`**, and BNB Chain Mainnet `56`).
  - Core functions:
    - `depositBase(externalEuint64, bytes)` / `depositQuote(externalEuint64, bytes)` — mint/shield confidential vault collateral for testing & live demo (or wrap ERC20 in production).
    - `placeEncryptedOrder(uint8 side, externalEuint64 encPrice, externalEuint64 encQty, bytes inputProof)` — stores encrypted limit order with strict `FHE.allowThis` + `FHE.allow(msg.sender)`.
    - `cancelOrder(uint256 orderId)` — marks order inactive without decrypting price/size.
    - `matchOrders(uint256 buyOrderId, uint256 sellOrderId)` — branchless FHE clearing engine: checks `buyPrice >= sellPrice`, buyer quote solvency, seller base solvency, computes `fillQty = min(buyRem, sellRem)` and `clearingPrice = (buyPrice + sellPrice) / 2`, computes `notional = fillQty * clearingPrice / PRICE_SCALE`, and atomically updates both encrypted vault balances and remaining order quantities via `FHE.select`.
    - `grantFillAuditAccess(uint256 fillId, address auditor)` — selective compliance ACL grant on a settled fill's encrypted `clearingPrice`, `fillQty`, and `notional`.
  - Full FHEVM unit test suite verifying:
    1. Encrypted deposits & private balance decryption (only owner can decrypt).
    2. Crossed orders clear at exact midpoint & update both traders' encrypted balances atomically.
    3. Non-crossed orders (`buyPrice < sellPrice`) execute branchlessly with `fillQty == 0` and zero balance change.
    4. Partial fills preserve remaining encrypted order quantity for subsequent matches.
    5. Under-collateralized orders settle `0` without reverting or leaking balance insufficiency.
    6. Selective auditor ACL allows designated auditor to decrypt settled fill while blocking unauthorized third parties.

- **Web Application** (`/workspace/hackathons/bnb-privacy-zama/web`):
  - Vite + React 19 + TypeScript + Tailwind CSS v4 + Lucide icons.
  - **Visual Direction**: Swiss Institutional Financial Terminal — **clean light mode first** (`#FAFAF9` alabaster paper, `#FFFFFF` crisp 1px-bordered surfaces, `#141413` charcoal ink, `#0D7A5F` surgical emerald for verified FHE proofs, `#B45309` amber for BNB Chain settlement), `Bricolage Grotesque` display + `Hanken Grotesk` body + `JetBrains Mono` ciphertexts & tabular numbers.
  - **10-Second No-Login Aha-Moment**:
    - Interactive **3-Lens Dark-Pool Clearing Workbench** right above the fold:
      - Submit real encrypted Buy/Sell orders in interactive simulation mode (100% deterministic mirror of the exact Solidity FHE circuit) OR connect MetaMask to **BNB Smart Chain Testnet (Chain ID 97)** for live on-chain transactions.
      - Live **Perspective Switcher**: toggle between *Public BNB Mempool / MEV Bot* (sees only `0x...` ciphertext handles & `0% alpha leaked`), *Buyer Vault*, *Seller Vault*, and *Authorized Auditor (ACL)*.
      - Live **FHE Circuit Step Inspector** showing each homomorphic opcode (`FHE.ge`, `FHE.min`, `FHE.div`, `FHE.select`, `FHE.allow`) executed on the pair.
      - Real **Solidity Contract & Verified Test Proof** tab showing actual benchmarked gas/latency & passing FHEVM test results.

---

## 5. Milestones
- **M1 (Done now)**: Research, verified rules, `WINNING-SPEC.md`, smart contracts + full FHEVM test suite passing, AAA web frontend built & running locally.
- **M2 (Next)**: Deploy `VeilBookDarkPool.sol` to **BNB Smart Chain Testnet (Chain ID 97)**, verify contract on BscScan Testnet, execute real end-to-end encrypted tx hashes.
- **M3**: Deploy web frontend to Cloudflare Pages / Vercel with live BSC Testnet wallet + Zama Relayer SDK integration, run Playwright responsive + Lighthouse QA.
- **M4**: Publish public GitHub repo under `malikdevhunk/veilbook`, record 3-minute pitch video, publish X thread (`@zama` `@BNBCHAIN` `#ZamaDeveloperProgram`), and submit on HackQuest before Jan 16, 2027 5:29 AM IST.
