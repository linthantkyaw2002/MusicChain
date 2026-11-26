# MusicChain architecture

```mermaid
flowchart LR
  W[MetaMask] -->|account and signatures| UI[Next.js dashboards]
  UI -->|read state via viem| B[BSC Testnet RPC]
  W -->|signed transactions| B
  B --> N[MusicNFT]
  B --> M[MusicMarketplace]
  B --> T[MusicTrade]
  M -->|escrow and sale| N
  T -->|escrow and atomic exchange| N
  UI -->|one-time signed challenge and media| A[Next.js upload route]
  A -->|check publisher role| B
  A -->|server-side JWT| P[Pinata public IPFS]
  P -->|metadata CID| A
  A -->|wrapped key and ciphertext reference| D[(SQLite)]
  UI -->|signed wallet session and media requests| S[Playback API]
  S -->|latest ownership and loan checks| B
  S --> D
  S -->|fetch and verify encrypted audio| P
  UI -->|public metadata and artwork| G[IPFS resolver]
  UI -->|trade feed and market history| I[Event indexer]
  I -->|confirmed logs| B
  I --> D
  G -->|bounded requests and gateway fallback| P
```

## Release and ownership

The publisher mints a fixed batch in one transaction. A release stores the publisher address, metadata URI, supply and terms hash. Each edition has a unique ERC-721 ID, a release ID and an edition number. All editions in the same release use the same public metadata. Read the individual edition number from `editionOf(tokenId)`. To verify terms, hash the UTF-8 bytes of the metadata’s exact `terms` string with Keccak-256 and compare the result with the on-chain release record.

The marketplace takes custody on listing, records the seller and price, and returns the token on cancellation. A purchase transfers the edition to the buyer and sends native tBNB to the seller within the same transaction. The trade contract escrows the offered token. Acceptance moves the requested and offered NFTs together. A failed transfer reverts the entire settlement. The two escrow contracts use ERC-721 ownership as the common custody boundary.

## Local setup

Collector setup verifies the pasted address against the connected wallet and saves its display name in that browser under the wallet address. This flow does not write server settings. Admin setup is available on the loopback app. The designated Admin signs one-use challenges to save the deployment settings and optional Pinata JWT. On a fresh local install the first signed save designates the Admin wallet. MetaMask signs contract deployments, and the server checks their collection addresses and the publisher role before linking a deployment. The server stores Admin settings in the git-ignored `.musicchain/settings.json` with owner-only permissions. Browser responses omit the saved JWT.

## Publishing

The publisher signs a one-use challenge bound to the deployment and origin. The server checks the BSC Testnet publisher role, validates the MP3 frame structure and creates a preview of at most 30 seconds and one quarter of the recording. It encrypts the complete MP3 with AES-256-GCM using a random per-recording key. The encrypted file, preview and cover are pinned separately. Metadata links to the preview and cover. SQLite binds the ciphertext CID and wrapped key to that collection and metadata URI. The existing mint transaction stays the same.

## Playback

Short-lived wallet sessions are verified by single-use signatures and stored as hashed opaque credentials. Full playback accepts byte ranges, checks current chain ownership or an unexpired loan, and decrypts audio on the server. Both escrows suspend playback rights for that edition. A loan matches the granting owner and the block at which authorization was granted. Any later transfer invalidates the grant, even if the same wallet later reacquires the token.

MusicChain clips legacy previews within the app. Previously published IPFS audio and its immutable on-chain references are still public externally. Playback revocation applies to new server delivery. A listener may retain audio already delivered.

## Trade privacy and market history

Both trading modes settle through the same targeted on-chain offer. Public visibility is recorded by the maker through the authenticated app API. Unknown offers default to participant-only visibility. Public on-chain calldata, event logs and contract state remain inspectable. The server removes private trade activity from unsigned and unrelated wallets' app history.

SQLite stores confirmed ordered events as well as the chain checkpoint. The indexer replays the deployment from its original block and rebuilds after a checkpoint hash mismatch. Sale analytics use only the marketplace's paid sale events. Floor movement follows listing creation, cancellation and settlement. Holdings exclude escrow addresses in the holder count. Bulk listing uses the existing approval and listing calls for each edition.
