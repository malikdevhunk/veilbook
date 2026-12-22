# VeilBook — HackQuest Submission Kit (BNB Chain Privacy Hackathon · Zama Season 6)

> **Deadline**: January 16, 2027, 5:29 AM IST
> **Track**: Zama Confidential Onchain Finance (**10,000 cUSDT**) + Returning Zama Builder Bonus (**10,000 cUSDT** pool via `malikdevhunk/cipher-mines`)
> **Live Demo**: https://veilbook.pages.dev
> **GitHub Repo**: https://github.com/malikdevhunk/veilbook
> **Author Credit**: Designed, developed & built by [Saddam Malik](https://saddammalik.com)

---

## 1. Exact HackQuest Submission Copy

### Project Name
**VeilBook**

### Tagline (One-Liner)
Branchless, MEV-proof confidential OTC & dark-pool midpoint clearinghouse on BNB Smart Chain powered by Zama FHEVM.

### Problem Statement
Institutional treasuries, market makers, and RWA desks moving block liquidity on BNB Smart Chain face a broken binary choice:
1. **Public DEXs & transparent orderbooks** broadcast limit prices, block sizes, and wallet balances to the public mempool. Within a single 3-second BNB block, MEV searchers sandwich the order, widening slippage and leaking trading alpha.
2. **Off-chain OTC brokers** hide orders from the mempool, but force desks to trust a centralized intermediary with their reserve prices, inventory, and counterparty custody — reintroducing broker front-running and settlement risk.

### Solution — How VeilBook Works
**VeilBook** brings institutional dark-pool midpoint clearing natively on-chain to **BNB Smart Chain** using **Zama Fully Homomorphic Encryption (`@fhevm/solidity@0.14.9` · `ZamaBscConfig`)**:
- **Encrypted Vault Collateral & Limit Orders**: Traders deposit shielded base (`cRWA`) and quote (`cUSDT`) collateral and submit limit orders whose prices, quantities, and remaining sizes are stored strictly as `euint64` ciphertexts on-chain.
- **Branchless Homomorphic Midpoint Matching**: When `matchOrders(buyOrderId, sellOrderId)` executes, the smart contract checks `FHE.ge(buy.limitPrice, sell.limitPrice)` and verifies both counterparties' encrypted vault solvency using `ebool` — with **zero plaintext branching and zero reverts on non-match or under-collateralization**.
  - Crossed, solvent orders clear at the exact homomorphic midpoint `FHE.div(FHE.add(buyPrice, sellPrice), 2)` and settle atomically inside the encrypted vaults.
  - Non-crossed or under-collateralized pairs run the **exact same constant-path FHE circuit** and settle `0` silently via `FHE.select`, leaking **0.00% alpha** to MEV bots or public block explorers.
- **Selective Auditor View-Keys**: Regulatory compliance shouldn't require public surveillance. Counterparties can call `grantFillAuditAccess(fillId, auditor)` to grant a designated compliance auditor `FHE.allow` decryption rights to **a specific settled fill only** — never open orders, reserve limit prices, or vault balances.
- **Instant 10-Second No-Login 3-Lens Clearing Workbench**: Judges can test VeilBook immediately at [https://veilbook.pages.dev](https://veilbook.pages.dev) without a wallet, toggling live between **Public Mempool / MEV Bot**, **Desk A (Buyer)**, **Desk B (Seller)**, and **Compliance Auditor** perspectives, plus inspecting every FHE opcode trace live or connecting MetaMask to BNB Smart Chain Testnet (Chain ID `97`).

### Zama FHE Confidentiality Matrix
| On-Chain State | Zama Type | Public / MEV Bot | Buyer (Desk A) | Seller (Desk B) | Auditor (ACL) |
| :--- | :---: | :--- | :--- | :--- | :--- |
| Vault Base & Quote Balances | `euint64` | Ciphertext handle | Own balance only | Own balance only | Sealed (denied) |
| Limit Order Price | `euint64` | Ciphertext handle | Own orders only | Own orders only | Never exposed |
| Order Size & Remaining Qty | `euint64` | Ciphertext handle | Own orders only | Own orders only | Never exposed |
| Did Orders Cross? | `ebool` | Hidden (branchless) | Via own fill | Via own fill | Via granted fill |
| Settled Midpoint & Fill Qty | `euint64` | Ciphertext handle | Own fills | Own fills | Yes (after `FHE.allow`) |

### Architecture & Verified Proofs
- **Smart Contract**: `contracts/contracts/VeilBookDarkPool.sol` inheriting `ZamaBscConfig` (`@fhevm/solidity@0.14.9`), wired natively to Zama's official BSC Testnet (Chain ID `97`) host contracts:
  - Zama ACL: `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`
  - Zama Coprocessor / FHEVMExecutor: `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`
  - Zama KMSVerifier: `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`
- **Real FHEVM Test Suite (`6/6 passing` in `2s` via `@fhevm/hardhat-plugin`)**:
  1. Encrypted vault deposits & strict owner-only ACL
  2. Crossed midpoint match (`$1.04` vs `$1.00` -> `$1.02`) & atomic encrypted settlement
  3. Non-crossed pair (`$0.96` vs `$1.04`) branchless 0-fill with zero leakage
  4. Under-collateralized bid silent 0-fill (never reverts or leaks balance)
  5. Selective auditor view-key ACL on settled fill (open bids stay sealed)
  6. Encrypted order cancellation without decrypting price or size
- **BSC Testnet (Chain ID 97) Deployment Status**:
  - **`VeilBookDarkPool` deployed & live**: [`0x94d480c839DFBd4c705f8CD149E83576186A2e60`](https://testnet.bscscan.com/address/0x94d480c839DFBd4c705f8CD149E83576186A2e60)
  - Deployment tx: [`0x0b36ca304e81a4681c672eae43fc0f9b78bf63a955b195c42c18992504bc1e7c`](https://testnet.bscscan.com/tx/0x0b36ca304e81a4681c672eae43fc0f9b78bf63a955b195c42c18992504bc1e7c) (block `149,989,301`, 1,687,475 gas @ 0.1 gwei)
  - Source verification: **Sourcify exact match** (creation + runtime bytecode) — [Sourcify record](https://repo.sourcify.dev/97/0x94d480c839DFBd4c705f8CD149E83576186A2e60)
  - Deployer: `0x98428B9B5077fA77102524fc33dD2768E91161ca` · deployment record: `deployments/bscTestnet.json`
  - Contract compiles cleanly for `bscTestnet` (`evmVersion: "cancun"`, `viaIR: true`) with 1-command deploy script `npm run deploy:bscTestnet`.
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 Swiss-institutional terminal deployed live on Cloudflare Pages at [https://veilbook.pages.dev](https://veilbook.pages.dev).
- **Credit**: Designed, developed & built by [Saddam Malik](https://saddammalik.com).

---

## 2. 2.5-Minute English Pitch & Demo Video Voiceover Script (10 Short Paragraphs)

*(Read clearly in one recording with a 1-second pause between paragraphs so each scene syncs cleanly to the screen demo.)*

1. Hi, I'm Saddam Malik, and this is VeilBook — a branchless, MEV-proof confidential OTC and dark-pool clearinghouse built on BNB Smart Chain with Zama Fully Homomorphic Encryption.
2. When an institutional desk posts a large block order on a public DEX, MEV bots see the reserve price and size inside a single 3-second block. Traditional OTC brokers hide orders from the mempool, but force desks to trust a centralized intermediary with their price and custody.
3. VeilBook eliminates both risks. Every vault balance, limit price, and order size is stored on-chain exclusively as a Zama `euint64` ciphertext inside `VeilBookDarkPool.sol`, which inherits `ZamaBscConfig` directly for BNB Smart Chain.
4. Let's look at the live clearing workbench at veilbook.pages.dev. Right now we are viewing the Public Mempool and MEV Bot lens. Desk A has submitted an encrypted buy block, and Desk B has submitted an encrypted sell block — yet the public mempool sees only opaque 32-byte ciphertext handles. Zero percent alpha leaked.
5. Now I click Run Blind FHE Match. Under the hood, `matchOrders` evaluates `FHE.ge` on the encrypted prices, checks both encrypted vault balances for solvency, computes the exact midpoint with `FHE.div`, and settles using `FHE.select`.
6. Because the circuit is completely branchless, a crossed pair, a non-crossed pair, and an under-collateralized bid execute the exact same constant-path code. Non-matching pairs settle zero silently without reverting — so observers can't even tell whether two orders crossed.
7. Now watch what happens when we switch the perspective lens to Desk A, the Buyer. Zama's ACL contract unlocks Desk A's own vault balances and settled fill: 30,000 units cleared at the exact $1.02 midpoint between the $1.04 bid and $1.00 ask — while Desk B's vault remains completely sealed.
8. Next, we switch to the Compliance Auditor lens. By default, the auditor is denied access to everything. When a counterparty clicks Grant Auditor View-Key, the contract calls `FHE.allow` for that specific settled fill only. The auditor can verify the $1.02 fill price and notional, while all open orders and reserve prices stay permanently encrypted.
9. Every single behavior is backed by our real Hardhat FHEVM test suite — 6 out of 6 tests passing with encrypted inputs, zero-knowledge proofs of knowledge, and strict ACL assertions.
10. VeilBook brings institutional dark-pool midpoint clearing to BNB Chain with zero MEV leakage and selective on-chain auditability. Designed, developed, and built by Saddam Malik.

---

## 3. X (Twitter) Thread Draft — DO NOT AUTO-POST (Review & Post Manually)

**Tweet 1/4:**
Block trades on public DEXs leak reserve prices to MEV bots in a single 3-second block.

Introducing **VeilBook** — a branchless, MEV-proof confidential OTC & dark-pool clearinghouse on @BNBCHAIN powered by @zama FHEVM.

Try the live 3-Lens Clearing Workbench (no wallet required):
https://veilbook.pages.dev

#ZamaDeveloperProgram

**Tweet 2/4:**
How VeilBook protects institutional alpha on-chain:
- Vault collateral, limit prices & order sizes stored strictly as `euint64` ciphertexts
- `matchOrders()` runs a branchless homomorphic circuit (`FHE.ge`, `FHE.div`, `FHE.select`)
- Crossed orders clear at the exact midpoint `(bid + ask) / 2`
- Non-crossed or insolvent bids settle `0` silently — 0.00% alpha leaked

**Tweet 3/4:**
Privacy shouldn't break compliance.

With VeilBook's selective auditor view-keys, counterparties call `grantFillAuditAccess(fillId, auditor)` to grant `FHE.allow` on **one settled fill only**.

Auditors verify execution price & notional — while open orders, reserve prices, and vault balances remain cryptographically sealed.

**Tweet 4/4:**
Built natively on `@fhevm/solidity@0.14.9` (`ZamaBscConfig` · BSC Testnet Chain ID 97) with 6/6 real FHEVM contract tests passing.

Explore the open-source repo & live demo:
Live Workbench: https://veilbook.pages.dev
GitHub: https://github.com/malikdevhunk/veilbook

Built for the @BNBCHAIN Privacy Hackathon x @zama Season 6. #ZamaDeveloperProgram
