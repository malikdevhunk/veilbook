# VeilBook — Confidential OTC & Dark-Pool Settlement on BNB Chain

**Branchless, MEV-proof confidential OTC & dark-pool clearinghouse on BNB Smart Chain powered by Zama Fully Homomorphic Encryption (FHEVM).**

- **Live Demo**: [https://veilbook.pages.dev](https://veilbook.pages.dev)
- **Live Contract (BSC Testnet)**: [0x94d480c839DFBd4c705f8CD149E83576186A2e60](https://testnet.bscscan.com/address/0x94d480c839DFBd4c705f8CD149E83576186A2e60)
- **GitHub Repository**: [https://github.com/malikdevhunk/veilbook](https://github.com/malikdevhunk/veilbook)
- **Hackathon**: BNB Chain Privacy Hackathon — Zama Season 6 (Confidential Onchain Finance)

## Why VeilBook Exists
On public BNB Chain DEXs and orderbooks, posting a large block order leaks reserve prices and size to MEV bots within a single 3-second block. Traditional OTC desks avoid public mempools only by trusting a centralized broker with your reserve price.

**VeilBook** solves both problems simultaneously using **Zama FHEVM (`@fhevm/solidity@0.14.9` · `ZamaBscConfig`)**:
- **Encrypted Limit Orders & Vault Collateral**: Limit prices, order quantities, remaining sizes, and trader vault balances are stored on-chain exclusively as `euint64` ciphertexts.
- **Branchless Homomorphic Midpoint Clearing**: `matchOrders(buyOrderId, sellOrderId)` evaluates `buyPrice >= sellPrice` and both counterparties' solvency completely under FHE (`ebool`). Crossed orders clear at the exact midpoint `(buyPrice + sellPrice) / 2` and settle atomically. Non-crossed or under-collateralized pairs execute the **exact same code path** and settle `0` silently — leaking **0.00% alpha** to MEV bots or public observers.
- **Selective Auditor View-Keys**: Counterparties can call `grantFillAuditAccess(fillId, auditor)` to grant a designated compliance auditor `FHE.allow` decryption rights to **a specific settled fill only** — never open orders, reserve limit prices, or vault balances.

## Verified Zama Protocol Host Contracts (BSC Testnet · Chain ID 97)
`VeilBookDarkPool.sol` inherits `ZamaBscConfig` from `@fhevm/solidity@0.14.9`, automatically wiring into Zama's official BSC Testnet host contracts:
- **Zama ACL**: [`0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`](https://testnet.bscscan.com/address/0x9Adac873Ae2f737AF011f0778305Cff0B220ac36)
- **Zama Coprocessor / FHEVMExecutor**: [`0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`](https://testnet.bscscan.com/address/0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08)
- **Zama KMSVerifier**: [`0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`](https://testnet.bscscan.com/address/0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB)

## Live BSC Testnet Deployment (Chain ID 97)
- **`VeilBookDarkPool` contract**: [`0x94d480c839DFBd4c705f8CD149E83576186A2e60`](https://testnet.bscscan.com/address/0x94d480c839DFBd4c705f8CD149E83576186A2e60)
- **Deployment transaction**: [`0x0b36ca304e81a4681c672eae43fc0f9b78bf63a955b195c42c18992504bc1e7c`](https://testnet.bscscan.com/tx/0x0b36ca304e81a4681c672eae43fc0f9b78bf63a955b195c42c18992504bc1e7c) (block `149,989,301`)
- **Source verification**: Sourcify **exact match** (creation + runtime) — [verified source](https://repo.sourcify.dev/97/0x94d480c839DFBd4c705f8CD149E83576186A2e60)
- **Deployment record**: [`deployments/bscTestnet.json`](deployments/bscTestnet.json)

## Repository Structure
- `contracts/` — Hardhat + `@fhevm/solidity@0.14.9` + `@fhevm/hardhat-plugin@0.13.0-1`
  - `contracts/VeilBookDarkPool.sol` — Core branchless dark-pool clearing contract inheriting `ZamaBscConfig` (Chain IDs `97` BSC Testnet, `56` BSC Mainnet, `31337` local FHEVM)
  - `test/VeilBookDarkPool.test.ts` — **6/6 passing** real FHEVM tests (encrypted deposits, midpoint matching, non-crossed zero-leakage, under-collateralized zero-leakage, selective auditor ACL, encrypted cancellation)
  - `scripts/deploy.ts` — BSC Testnet deployment script
- `web/` — Vite + React 19 + TypeScript + Tailwind CSS v4 Swiss-institutional clearing workbench with 3-Lens Perspective Switcher (Public Mempool / Desk A Buyer / Desk B Seller / Compliance Auditor) and MetaMask BSC Testnet connector
- `WINNING-SPEC.md` — Full hackathon rules, track mapping, and confidentiality architecture
- `SUBMISSION-KIT.md` — Complete HackQuest submission copy, 2.5-minute voiceover script, and X thread draft

## Quick Start

### 1. Run Smart Contract FHEVM Tests (6/6 Passing)
```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test
```

### 2. Deploy to BNB Smart Chain Testnet (Chain ID 97)
```bash
cd contracts
DEPLOYER_PRIVATE_KEY=0x... npm run deploy:bscTestnet
```

### 3. Run Web Workbench Locally
```bash
cd web
npm install
npm run dev
```

## Author
Designed, developed & built by [Saddam Malik](https://saddammalik.com) ([`malikdevhunk`](https://github.com/malikdevhunk)).
