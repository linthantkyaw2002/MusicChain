# Deploy MusicChain to a public host

This release targets BSC Testnet, chain ID 97. It uses the existing Music NFT, marketplace and trade contracts. The IPFS resolver reads the metadata URI already recorded on each release, so existing editions carry forward.

## Configure the host

Use Node.js 22 on a service that runs one persistent Node process behind an HTTPS reverse proxy. Set the deployment values as environment variables. Use the host's secrets manager for the Pinata JWT and the audio master key. [Next.js self-hosting guide](https://nextjs.org/docs/app/guides/self-hosting)

| Variable | Value |
| --- | --- |
| `ADMIN_WALLET_ADDRESS` | The Admin's public MetaMask address |
| `NFT_CONTRACT_ADDRESS` | The deployed Music NFT contract on BSC Testnet |
| `MARKETPLACE_CONTRACT_ADDRESS` | The marketplace paired with that NFT collection |
| `MUSICCHAIN_PREVIOUS_MARKETS` | Optional comma-separated addresses of previous marketplaces for the same collection. The app includes outstanding listings and sale history from those addresses |
| `TRADE_CONTRACT_ADDRESS` | The trade contract paired with that NFT collection |
| `DEPLOYMENT_BLOCK` | The block containing the NFT deployment |
| `PINATA_JWT` | A server-side token allowed to upload public IPFS files |
| `MUSICCHAIN_PUBLIC_ORIGIN` | The exact public HTTPS origin, such as `https://music.example.com` |
| `BSC_TESTNET_RPC_URL` | Chain 97 RPC for current ownership, publishing authorization and contract reads |
| `BSC_TESTNET_HISTORY_RPC_URL` | Optional chain 97 endpoint for historical logs. A verified BNB Testnet log endpoint is used by default with the standard public data seed |
| `MUSICCHAIN_DATA_DIR` | Absolute path on a private, persistent volume. Defaults to `.musicchain/` inside the working directory |
| `MUSICCHAIN_AUDIO_KEY` | Required in hosted mode. Stable 32-byte secret encoded as 64 hex characters |
| `MUSICCHAIN_LEGACY_OFFER_COUNT` | Optional pre-upgrade cutoff, set before first index use only when intentionally publishing specified historical offers in MusicChain |
| `IPFS_GATEWAY_URL` | Optional dedicated HTTPS gateway for the public pins, such as `https://your-gateway.mypinata.cloud` |

Copy public values from **Admin setup → View or change contract addresses** or from your transactions. Hosted mode reads environment configuration and disables the local settings form. A dedicated IPFS gateway takes priority. Public Pinata, Filebase and IPFS gateways provide fallback for public CIDs. [IPFS guidance for application gateways](https://docs.ipfs.tech/concepts/public-utilities/) · [Filebase public gateway](https://filebase.com/docs/ipfs/concepts/what-is-an-ipfs-gateway)

```sh
npm ci
npm run lint
npm run test:api
npm test
npm run build
npm run start:hosted
```

Use one persistent Node.js instance initially. Create one random master key and keep it stable across upgrades. Back up SQLite using a consistent database backup and protect the master key independently. The database contains wrapped per-release keys, ciphertext references, loans, trade visibility and index progress. Losing the key or protected audio records makes encrypted releases unplayable. Losing only event checkpoints permits a chain backfill. The local server creates an owner-only key automatically when the key variable is unset.

At the ingress, preserve range headers and streaming responses. Allow about 15 MiB plus multipart overhead for uploads and apply per-IP rate limits to session, upload, audio and history routes. Respect private no-store headers for wallet APIs and full playback. Route pin and gateway traffic through HTTPS. The server writes history to SQLite as the app requests it, indexes through 12 blocks behind head and replays from the configured deployment block after detecting a checkpoint mismatch.

## Release checks

1. Start with the existing three testnet contract addresses and the original NFT deployment block. Confirm the dashboard distinguishes incomplete backfill from a complete index.
2. In a signed-out browser, verify titles, artwork, and preview playback. Check that a direct full-audio request returns 401 and that opening `/admin` or `/collector` asks for wallet sign-in.
3. Verify that the HTTPS site issues a secure session cookie after address entry and signature. Confirm a Collector wallet lacks publishing access, then publish an owned recording from an authorized wallet. Reopen the release after a server restart to verify persistent playback.
4. List multiple editions with one common price. Buy and resell from two wallets and check that the new owner has full playback and that previous access ends.
5. Verify a third signed-in Collector sees public swap offers and only the intended participants can see private swaps in MusicChain. Compare confirmed sale records and tBNB amounts with the explorer.
6. Review the [QA report](../QA_REPORT.md) before exposing the service publicly. This application remains configured for BSC Testnet.

## Enable buyer-only price offers on an existing collection

1. In the local app, open **Admin setup** and connect the configured Admin wallet on BSC Testnet. Select **Upgrade marketplace with MetaMask**, confirm the marketplace deployment, and sign the setup message. MusicChain keeps the same NFT collection, trade contract, and deployment block and records the previous marketplace so its existing listings can still be bought or cancelled.
2. For a hosted app, set `MARKETPLACE_CONTRACT_ADDRESS` to the new marketplace address and keep the old address in `MUSICCHAIN_PREVIOUS_MARKETS`. Leave the NFT, trade, and deployment block settings in place. Restart the host and allow the market index to backfill.
3. Buyer-only prices apply to listings on the new marketplace. For an edition still listed on the previous marketplace, its seller can cancel it and create a new listing to receive fresh offers. A seller’s acceptance authorizes only the requesting buyer to pay the lower price. The original asking price stays available and a completed sale at either price closes outstanding offers.

## Prepare the judge demo

1. Prepare your final MP3 and a square cover before hosting. Publish and list the featured release from the hosted app after HTTPS, Pinata, and persistent audio storage work. Before sharing the URL, listen to the public preview in a signed-out browser and the full track after a test purchase. Keep at least one edition available to buy.
2. Share the hosted URL and release title. A judge can browse and preview immediately. To buy or resell, the judge can use their own MetaMask address, select Collector, sign in, and fund the wallet with tBNB for prices and transaction fees. [BNB Chain faucet instructions](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/)
3. For hands-on publishing, ask for the judge’s public address in advance. From the wallet holding the collection’s `DEFAULT_ADMIN_ROLE`, call `grantRole` on the existing Music NFT contract with the role returned by `PUBLISHER_ROLE()` and the judge’s address. The judge needs tBNB for the mint and listing transactions. They select Admin / Artist, paste the address, and sign in to use Upload music and My releases. The hosted app supplies the contract and Pinata configuration. Alternatively, present the publishing flow live from your own publisher account.
