import { zeroAddress, type Address, type PublicClient } from "viem";
import { nftAbi, marketAbi } from "./abis";
import type { Settings } from "./config";
import { ipfsAsset, ipfsCid, type AssetKind } from "./ipfs-uri";
export type Track = {
  publisher?: Address;
  metadataUnavailable?: boolean;
  legacyAudio?: boolean;
  suggestedPrice?: string;
  id: bigint;
  release: bigint;
  edition: bigint;
  supply: bigint;
  title: string;
  artist: string;
  genre: string;
  image: string;
  audio: string;
  owner: Address;
  seller: Address;
  market?: Address;
  price: bigint;
};
export const demos: Track[] = ["Midnight Drive", "Ocean Lights"].map(
  (title, i) => {
    const slug = title.toLowerCase().replace(" ", "-");
    return {
      id: 0n,
      release: BigInt(i + 1),
      edition: 0n,
      supply: 0n,
      title,
      artist: "MusicChain Studio",
      genre: i ? "Ambient" : "Electronic",
      image: "/demo/" + slug + ".jpg",
      audio: "/demo/" + slug + ".mp3",
      owner: zeroAddress,
      seller: zeroAddress,
      price: 0n,
    };
  },
);
function media(uri: unknown, kind: AssetKind) {
  const local = ipfsAsset(uri, kind);
  if (local) return local;
  if (kind === "metadata" || typeof uri !== "string") return "";
  try {
    return new URL(uri).protocol === "https:" ? uri : "";
  } catch {
    return "";
  }
}
const range = (count: bigint) =>
  Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
export async function snapshot(client: PublicClient, s: Settings) {
  if (!s.nft || !s.market || !s.trade)
    throw Error("Configure all three contract addresses.");
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const n = { address: s.nft, abi: nftAbi, blockNumber },
    m = { address: s.market, abi: marketAbi, blockNumber };
  const previousMarkets = s.previousMarkets ?? [];
  const [count, releases, sales, volume, { timestamp }] = await Promise.all([
    client.readContract({ ...n, functionName: "tokenCount" }),
    client.readContract({ ...n, functionName: "releaseCount" }),
    client.readContract({ ...m, functionName: "totalSales" }),
    client.readContract({ ...m, functionName: "totalVolume" }),
    client.getBlock({ blockNumber }),
  ]);
  const details = await Promise.all(
    range(releases).map(async (id) => {
      const [publisher, uri, , supply] = await client.readContract({
        ...n,
        functionName: "releases",
        args: [id],
      });
      let metadata: Record<string, unknown> | undefined;
      const url = media(uri, "metadata");
      if (url) {
        try {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(30000),
          });
          if (response.ok) metadata = await response.json();
        } catch {
          /* Ownership and listings remain visible during gateway outages. */
        }
      }
      const protectedAudio = metadata?.audio_access === "owner";
      // Earlier builds cached raw metadata for legacy releases. Recognize
      // its audio reference, then always send playback through the gated API.
      const legacyAudio =
        !protectedAudio &&
        (metadata?.legacy_audio === true || !!ipfsCid(metadata?.animation_url));
      return {
        publisher,
        metadataUnavailable: !metadata,
        suggestedPrice:
          typeof metadata?.suggested_price_tbnb === "string"
            ? metadata.suggested_price_tbnb
            : "",
        title:
          typeof metadata?.name === "string" ? metadata.name : "Release #" + id,
        artist: typeof metadata?.artist === "string" ? metadata.artist : "",
        genre: typeof metadata?.genre === "string" ? metadata.genre : "",
        audio:
          legacyAudio || protectedAudio
            ? "/api/audio/preview/" + id + "?collection=" + s.nft
            : "",
        legacyAudio,
        image: media(metadata?.image, "artwork"),
        supply,
      };
    }),
  );
  const tracks = await Promise.all(
    range(count).map(async (id) => {
      const [release, edition, owner, currentListing] = await Promise.all([
        client.readContract({ ...n, functionName: "releaseOf", args: [id] }),
        client.readContract({ ...n, functionName: "editionOf", args: [id] }),
        client.readContract({ ...n, functionName: "ownerOf", args: [id] }),
        client.readContract({ ...m, functionName: "listings", args: [id] }),
      ]);
      const previous = previousMarkets.find(
        (address) => address.toLowerCase() === owner.toLowerCase(),
      );
      const [seller, price] = previous
        ? await client.readContract({
            ...m,
            address: previous,
            functionName: "listings",
            args: [id],
          })
        : currentListing;
      return {
        ...details[Number(release) - 1],
        id,
        edition,
        release,
        owner,
        seller,
        market: previous ?? m.address,
        price,
      };
    }),
  );
  return { tracks, sales, volume, releases, blockNumber, timestamp };
}
