# MusicChain QA report

**Release target** — Existing BSC Testnet deployment on chain 97  
**Result** — Local release gates passed. The running app was verified against the existing deployment with read-only requests. Live MetaMask and Pinata publishing remain acceptance checks for public hosting.

## Test plan and environment

The plan covers publisher setup and authorization, media validation, playback entitlement, three-wallet transactions, both trade modes, financial reconciliation, partial batch recovery, and responsive behavior. Negative cases attempt to exceed request and edition limits, use the wrong identity, replay signatures, read gated audio without ownership, settle a targeted offer from the wrong wallet, and reenter marketplace settlement.

| Layer | Environment |
| --- | --- |
| Host | macOS 26.6.2 on Apple Silicon arm64, Node.js 22.22.3 |
| Build | Next.js 16.4.6, webpack production build |
| Contracts | Hardhat 2.26.5, Solidity 0.8.26, original NFT, marketplace and trade bytecode |
| API tests | In-process Next.js route handlers, random test wallets, temporary SQLite, stubbed RPC and Pinata |
| Browser | Playwright 1.65.1 Chromium and WebKit, desktop and 390 px mobile viewport |
| Browser integration | Real Next.js production server, local Hardhat network configured as chain 97, injected fixture wallets, content-addressed Pinata fixture |
| Live smoke | Running loopback app connected to the user's existing BSC Testnet deployment and public IPFS gateways |

## Execution results

| Check | Result | Evidence |
| --- | --- | --- |
| `npm test` | Pass, 17 of 17 | Edition caps and publisher authorization, escrow protection, exact BNB payments, resale, direct transfer, trade permissions, rollback, reentrancy and double execution |
| `npm run test:api` | Pass, 10 of 10 | Setup, origin and signature binding, replay, owner and borrower limits, media bounds, authenticated encryption, range delivery, index checkpoints and reorganization recovery |
| Chromium production-browser suite | Pass, 2 of 2 | Full Admin, User A and User B flow in 7.7 s. Mobile navigation and chart check in 0.4 s |
| WebKit production-browser suite | Pass, 2 of 2 | Full three-wallet flow in 14.4 s. Mobile navigation and chart check in 5.7 s |
| TypeScript, ESLint and production build | Pass | `npm run typecheck`, `npm run lint`, `npm run build`. Build emits a dependency warning from viem's optional Tempo path and Node 22's SQLite experimental warning |
| Production dependency audit | Pass | `npm audit --omit=dev` reported zero advisories. The installation audit of the full tree reported 19 advisories including development tooling |
| Live Admin and anonymous audio | Pass | Admin route returned HTTP 200. Anonymous full playback returned 401. Existing releases 1 and 2 both returned HTTP 206 for a 512-byte preview range |
| Live market backfill | Pass | Indexed 47,236 blocks through block 144,995,905 in 5.96 s on the measured cold request. Returned 35 visible events, 12 editions, 3 unique non-escrow holders and 4 completed sales |
| Live reconciliation | Pass | Indexed totals matched the marketplace contract at the same block. Four completed sales totaled 0.0000202 tBNB |
| Live MetaMask and Pinata writes | Blocked in automated QA | A real wallet holder must authorize live mint, listing, purchase, transfer and swap transactions. The production Pinata upload and associated external wallet workflow were exercised through local fixtures |
| Native Safari extension, Firefox and sustained concurrent load | Skipped | WebKit was tested as a browser engine. Native Safari extension behavior, Firefox and multi-user load tests were outside this run |
| External security audit | Skipped | This report covers the executed engineering and regression suite. It does not represent a third-party audit |

The passing browser runs include actual media time advancement for a public preview and an owner stream. The loan, resale, direct transfer and swap flows exercise the real local ERC-721 and escrow contracts. No BSC Testnet transactions were submitted during QA.

## Findings and fixes

| Finding | Severity | Resolution |
| --- | --- | --- |
| Previous publishing pinned the full MP3 openly and the catalog accepted the full audio URL as a public playback source | High | New uploads pin authenticated ciphertext and a separately generated preview. Full playback requires a signed session and current authorization. The old raw audio proxy no longer serves full recordings |
| Shared contract reads and the old history view exposed targeted offer data in the app | Medium | Authenticated API applies visibility before returning trade records or private trade transaction details. Unknown offers default to participant-only visibility |
| The earlier market history stopped at 500 blocks | Medium | Durable ordered event indexing starts at deployment and checks the canonical block hash before advancing |
| The live default BSC RPC rejected historical log queries, including small ranges | Medium | A separate BSC Testnet history endpoint serves chart and loan transfer checks. The live backfill and totals were reverified after the fix |
| A collector with a stale catalog could see a new loan without its title or play control | Medium | Opening playback loans now refreshes the catalog and entries together. Both browser engines passed after the change |
| Early E2E fixtures lacked the chain's Multicall3 contract and guest RPC routing | Test infrastructure | Installed Multicall3 in the isolated fixture and routed guests to the same fixture chain. The final runs passed |

## Requirements traceability matrix

| Requirement | Implementation | Verification |
| --- | --- | --- |
| AES-256-GCM for full MP3, protected references and secure key storage | `app/api/upload/route.ts`, `lib/protected-audio.ts`, `lib/store.ts` | Upload route validates ciphertext length, decrypts the original byte for byte, rejects tampering, checks local key permissions and looks for key/CID leakage |
| Short public previews and existing audio compatibility | `lib/mp3-preview.ts`, `app/api/audio/[kind]/[id]/route.ts`, `lib/catalog.ts` | MP3 spoof and size checks, 30-second cap, browser preview playback, live legacy range responses |
| Wallet authentication and full playback ownership checks | `app/api/session/route.ts`, `lib/wallet-session.ts`, `lib/playback-access.ts`, `components/Player.tsx` | Invalid origin, wrong signer, simultaneous replay, logout, guest 401, signed non-owner 403, browser owner stream and range checks |
| Borrowing, expiry, resale, direct transfer and both escrows | `app/api/loans/route.ts`, `lib/playback-access.ts`, `components/PlaybackLoans.tsx` | API tests cover expiry, owner-only grant, revoke, both escrows and return to old owner without loan resurrection. Browser runs check grant, borrower stream, marketplace escrow, resale and transfer |
| Public and private trading, scoped discovery and permissioned acceptance | `app/api/trades/route.ts`, `lib/trade-visibility.ts`, `components/TradeCenter.tsx`, existing `MusicTrade.sol` | Public offer visible to a guest, private offer limited to participants, wallet mismatch rejected, public swap and private cancellation in browsers, wrong recipient and rollback in contract tests |
| Paid sale prices, volume, floor movement, supply, holders and full history | `lib/market-index.ts`, `lib/market-metrics.ts`, `app/api/market/route.ts`, `components/History.tsx` | Deterministic reconciliation excluding swaps and transfers, floor carried from before a window, 23,000-block checkpoint and reorg fixture, all four chart periods, mobile controls and live contract totals |
| Select specific, quantity or all, one price, progress, retry and sales counts | `components/BulkListing.tsx`, `lib/bulk-listing.ts`, existing `MusicMarketplace.sol` | Browser selected quantity, all and specific IDs, rejected one listing and retried it. Deterministic retry test verifies successful IDs are not resubmitted and moved editions are skipped |
| Admin, User A, User B and regression coverage | `contracts/test/`, `tests/`, `playwright.config.cjs` | Contract/API pass counts above and two browser-engine workflows. Wallet change clears the previous app session and wrong network prompts a switch |
| Deployment configuration, QA and documentation | `.env.example`, `README.md`, `docs/DEPLOYMENT.md`, this report | Production build, dependency audit and live read-only smoke pass. Hosted HTTPS and live wallet acceptance remain pending |

## Remaining risks and deployment readiness

- Legacy recordings that were pinned as plaintext remain reachable from their original external IPFS metadata. The restriction applies to playback within MusicChain. Recipients can retain audio already delivered to their device.
- Trade confidentiality applies to the app. Offer terms and settlement remain inspectable on-chain. In-app public visibility depends on persisted maker intent. A configured legacy cutoff can keep specifically approved historical offers public.
- Preserve the SQLite database and stable master key. The key or database alone is insufficient to restore protected playback. Use access restrictions, backups, and endpoint rate limits on a hosted deployment.
- The indexer and catalog suit a small deployment. Current head queries depend on RPC and IPFS availability, and protected playback buffers up to 12 MiB per full recording. Large sustained concurrency and multi-instance hosting need validation before scaling.
- Existing NFT, marketplace and trade contracts, token IDs and escrow positions are preserved. No production contract code changed and no migration is required for this release.

**Readiness** — The production build is ready for testnet staging and the existing loopback app is running it on port 3000. Before public hosting, configure persistent storage and secrets, validate HTTPS and rate limits, and complete one owner-authorized live publishing, buy and resale smoke test. This verification covers BSC Testnet. Mainnet use is a separate release decision.

## Collector playback and dashboard update

- **Pass** — 17 contract tests, 10 API tests, both Chromium tests and both WebKit tests. Lint, type checking, and the production build also passed.
- **Playback** — The browser suite played an owned legacy release, a protected release after purchase, and the same release after transfer to the new holder. It compared full-track duration with the preview, checked a signed non-owner's stream denial, and verified wallet switching clears the prior session.
- **Admin inventory** — Browser tests verified per-release stock after listing, cancellation, purchase, and transfer. They also checked the quantity limit, List all, recovery after a rejected listing, and the listing dialog at a 390 px viewport.
- **Dashboard regression** — Both dashboards showed listings and transaction history under Overview. Collector buy, resale, transfer, and trade flows passed. The Admin navigation and owned-edition controls exclude collector actions.
- **Live BSC Testnet** — A read-only check at block 145,001,229 reconciled all 12 editions across three releases using on-chain ownership and marketplace listing reads. The running app returned 206 for the public preview range and 401 for an anonymous full-stream request. Tests that changed NFT ownership used the isolated local chain and the same contracts.

## Shared songs, market charts, and resale price offers

- **Pass** — 17 contract tests, 10 API tests, and both Playwright tests on Chromium and WebKit. Lint, standalone type checking, and the production build passed.
- **Resale price offers** — Verified the buyer-to-seller flow through offer, acceptance, public relisting, and purchase at the agreed price. The index recorded the actual on-chain payment. Tests rejected offers on primary listings, self-offers, duplicates, non-participant reads, buyer-side acceptance, and acceptance after a same-price relist. The seller recovered the edition after interrupting repricing and successfully retried the listing.
- **Dashboard and responsive layout** — Verified the Shared songs tab, live listing management in the collection, both dashboards’ market charts, square cover art, bounded album card widths, and a centered keyboard-dismissible dialog at desktop and 390 px widths. A separate Chrome tab was used to review the live Admin Studio visually at the original 1,054 px app width.
- **Live read-only check** — Admin, Collector, the anonymous price-offer endpoint, and the market-history endpoint returned 200. The market index was caught up and returned 37 visible events and 4 completed sales. The public audio range returned 206.
- **Settlement behavior** — Price offers are wallet-scoped and expire after 24 hours. The existing marketplace settles the later public listing at its exact price. Any collector can buy that listing, and acceptance does not reserve funds or complete a purchase. Transaction tests used isolated local contracts.

## Album cards and price-offer dialog

- **Pass** — 17 contract tests, 10 API tests, and both browser workflows in Chromium and WebKit. Lint, type checking, and the production build passed.
- **UI coverage** — Active listing, shared-song, and offer cards showed artwork and their relevant actions. The offer dialog focused the amount field, blocked an offer above the asking price, and stayed centered without horizontal overflow at 390 px.
- **Live visual check** — Opened the updated offer dialog and viewed an existing sent offer as an album card in Chrome. Purchase and offer submission were verified against the isolated test deployment.

## Shared-song and price-offer lifecycle

- **Pass** — 17 contract tests, 11 API tests, and both end-to-end workflows in Chromium and WebKit. Lint, type checking, and the production build passed.
- **Playback** — Listing an edition removed its card from the recipient’s Shared songs tab during polling and blocked full playback. Cancelling that listing returned the edition to its owner, and the old share stayed closed.
- **Price offers** — Cancelling a listing closed the sender’s pending offer automatically. Relisting at the same price kept the previous offer declined. A negotiated relist survived a rejected wallet transaction and the agreed purchase appeared as Purchased. A competing offer switched to Declined when that purchase confirmed.
- **Admin and live checks** — The Admin Marketplace displayed current editions and enabled previews. Read-only requests against the local app returned 200 for both dashboards and the market and price-offer APIs. The BSC Testnet history index was caught up. Transaction tests used an isolated test deployment.

## Wallet sign-in and hosting rehearsal

- **Pass** — 17 contract tests, 11 API tests, and both Playwright workflows in Chromium and WebKit. Lint, type checking, and the production build passed. The production dependency audit reported zero advisories. The build emitted the existing `ox` dependency warning.
- **Wallet and dashboard access** — The browser tests exercised address entry, mismatched wallets, denied publisher access, a rejected signature, direct dashboard navigation, and sign-in after a wallet switch. Public Explore hid Trade center. A signed-in Collector still completed an on-chain swap in the isolated test deployment.
- **Hosted mode** — The production build behind a local HTTPS reverse proxy issued a Secure, HttpOnly, SameSite=Strict session cookie and retained the session after restarting with the same SQLite data directory. Cross-origin signature requests returned 403 and signed-out full audio returned 401. The configured BSC Testnet collection, marketplace, trade contract and Admin roles matched. The market index caught up and a public IPFS-backed preview returned HTTP 206.
- **Public release** — Run the release checks on the actual HTTPS host and publish the final recording from that host after configuring Pinata, persistent storage, and the stable audio key.

## Buyer-only price offers

- **Pass** — 20 contract tests, 11 API tests, and both Playwright workflows in Chromium and WebKit. Lint, type checking, and the production build passed.
- **Discount checkout** — The original asking price stayed visible. A third wallet’s direct contract call reverted at the accepted price. The authorized buyer completed checkout, the exact payment appeared in sale history, and competing offers closed. Contract coverage also checked expiry, cancellation, replay, and a public purchase at the original asking price.
- **Previous marketplace** — In the browser fixture, an outstanding listing remained visible and the seller cancelled it through the previous contract. A prior sale appeared in the combined market totals. The local app serves the upgraded deployment artifact. A read-only check confirmed that the currently linked BSC Testnet contract still requires the marketplace upgrade.

## Price offer button visibility

- **Pass** — Chromium and WebKit verified that a collector resale on a previous contract shows Make offer and explains how the seller can move the listing. Primary listings omit the offer action. An eligible listing on the upgraded contract still supports sending, accepting, and buying from the requesting wallet. Lint, type checking, and the production build passed.
