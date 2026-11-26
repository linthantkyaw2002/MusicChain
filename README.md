# MusicChain

MusicChain is a music edition marketplace on BSC Testnet. A publisher releases a fixed batch of ERC-721 collectibles. Collectors listen, purchase, set resale prices, transfer editions and exchange two editions in a single atomic swap. The artist retains copyright. Public previews let listeners explore a release. The app verifies ownership or an active playback loan before delivering full recordings.

## Run locally

Use Node 22 on Apple Silicon. The lockfile pins the dependency tree. From this directory run:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000 in a MetaMask-enabled browser. Discover plays two original studio previews before deployment. For a production build use `npm run build` followed by `npm start`. Development and production use separate output directories so starting the dev server leaves the production preview’s browser assets available.

## Sign in and choose a dashboard

Open **Sign in** at `/login`, select **Collector** or **Admin / Artist**, and paste the public address of the MetaMask account you want to use. Choose **Sign in with MetaMask** and sign the message. The app checks that the connected wallet matches the address and that Admin wallets have the NFT contract's publisher role. Switching accounts requires signing in with the new wallet.

**Admin / Artist** opens Admin Studio at **Upload music**. **Collector** opens **Marketplace**, where collectors can buy editions and manage their purchases from **My collection**. Collectors manage swaps in **Trade center**.

## Set up MusicChain

### Admin / Artist

1. Open **Admin setup** at `/setup/admin`. Connect the Admin MetaMask account and paste its public address or choose **Use connected address**. On a fresh local install, the first wallet to sign and save on this page becomes the configured Admin.
2. Fund the Admin account on BSC Testnet for deployment, minting, approvals, and listings. Click **Deploy with MetaMask** and confirm three transactions on chain 97. MusicChain prepares the confirmed contract addresses automatically. To link an existing deployment, expand **Use existing contracts** and paste the three addresses.
3. To enable publishing, paste a JWT for a Pinata API key with public-file upload permission. Sign the setup request in MetaMask to save. The server retains the token and uses it for publishing. You can add it after deployment.
4. In **Admin Studio**, choose an MP3 and cover and enter the release details. **Configure publishing** lets you finish deployment and Pinata setup without leaving the release form. With the NFT contract, Pinata JWT and testnet gas available, click **Upload and mint editions**. After confirmation, open **My releases**. Choose a release, click **List for sale**, enter a quantity or click **List all**, and set a price per NFT. Each listing is confirmed in MetaMask. **My releases** also shows active listings. **Overview** shows market charts and transaction history.

### Collectors

1. Open **Collector setup** at `/setup/user`. Connect your own MetaMask account and paste its public address or choose **Use connected address**.
2. Add an optional display name and click **Save my setup**. The browser saves the display name for that wallet. For the demo, use two separate wallets and label them **User A** and **User B**.
3. Fund the wallets for the demo. User A needs 0.03 tBNB plus gas. User B needs 0.025 tBNB plus gas. [BNB Chain faucet instructions](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/)

The default commands bind the Admin setup to loopback. Existing environment-based deployments can still supply settings via `.env.local`. The Admin form saves a local configuration that takes precedence over those public values. The Hardhat deployment helper remains available via `npm run deploy:testnet`.

**Public hosting** uses the existing BSC Testnet deployment and server-side environment configuration. The [deployment guide](docs/DEPLOYMENT.md) covers environment values, gateway fallback, the hosted start command, and acceptance checks.

## Demonstration

Use the original audio and artwork in public/demo. On a fresh deployment mint two Midnight Drive editions (#1, #2) and one Ocean Lights edition (#3). List #1 and #2 for 0.01 tBNB each and #3 for 0.02. User A buys #1 and #3. User B buys #2. User A relists #1 for 0.015 and User B buys it. User A offers #3 for User B's #2. User B accepts. Finally User B transfers #1 to User A. Inspect the receipt after every transaction. Use the actual token IDs returned by your mint receipts.

- [Three-wallet walkthrough and ownership checkpoints](docs/DEMO_GUIDE.md)
- [Architecture, Mermaid diagram and trust boundaries](docs/ARCHITECTURE.md)
- [Three-minute pitch and proposed business model](docs/HACKATHON_PITCH.md)
- [Recording and artwork credits](public/demo/CREDITS.md)

## Playback, trading and analytics

- **Play preview** is available to everyone. In **My collection**, **Play full track** verifies current ownership and plays the recording. Authorized borrowers can play from **Shared songs**. Owners can share one hour of access from an edition card and revoke it from **Shared songs**. An NFT in escrow pauses full playback for that edition. Moving it ends existing loans.
- **Public** trade offers appear in the Collector dashboard’s Trade center. **Private** offers appear to the verified sender and recipient. Both modes use the existing on-chain recipient check. Blockchain offers and settlements can be inspected publicly. Existing targeted offers remain available to their participants.
- **Active listings on the market** is under **My collection** for collectors and **My releases** for admins. Both dashboards show sale-price, volume, and floor charts in **Overview**.
- **Price offers** are available on active collector resales on the current marketplace. Sellers select **Accept offer** under **Price offers → Received** and confirm in MetaMask. Only the buyer who made the offer can use **Buy at offer price** from **Sent**. Other buyers can still pay the original public asking price. The offer expires after 24 hours and holds no funds.
- **Market history** indexes confirmed chain events from the deployment block. Paid sales drive tBNB volume and price candles. Active listings drive the historical floor. History includes listings, transfers, sales and authorized trade activity.

New releases encrypt their full audio before pinning. MusicChain generates previews for old recordings and gates playback in the app. Old IPFS pins and immutable metadata previously published the original MP3 and remain externally accessible. Restoring encrypted playback on a new server requires the database and its encryption key.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run test:api
npm run build
npx playwright install chromium
npm run test:e2e
```

The E2E suite runs isolated local BSC-compatible contracts and a Pinata fixture. It opens the real Next.js production build and exercises generated Admin, User A and User B accounts. See the [QA report](QA_REPORT.md) for executed results and the requirements matrix. See the [deployment guide](docs/DEPLOYMENT.md) for persistent storage, gateway configuration and the live acceptance checks.
