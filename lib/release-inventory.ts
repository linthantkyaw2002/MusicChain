import type { Address } from "viem";
import type { Track } from "./catalog";

export type ReleaseStock = {
  release: Track;
  owned: Track[];
  listed: number;
  moved: number;
};

export function releaseInventory(tracks: Track[], wallet: Address) {
  const address = wallet.toLowerCase();
  const published = new Map<bigint, ReleaseStock>();
  const otherOwned = new Map<bigint, ReleaseStock>();

  for (const track of tracks) {
    const mine = track.publisher?.toLowerCase() === address;
    const held = track.owner.toLowerCase() === address && track.price === 0n;
    if (!mine && !held) continue;
    const releases = mine ? published : otherOwned;
    let group = releases.get(track.release);
    if (!group) {
      group = { release: track, owned: [], listed: 0, moved: 0 };
      releases.set(track.release, group);
    }
    if (held) group.owned.push(track);
    else if (track.price > 0n && track.seller.toLowerCase() === address)
      group.listed++;
    else group.moved++;
  }

  return {
    published: [...published.values()],
    otherOwned: [...otherOwned.values()],
  };
}
