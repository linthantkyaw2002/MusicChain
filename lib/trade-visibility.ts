import type { Address } from "viem";
import { tradeAbi } from "./abis";
import type { IndexedEvent } from "./market-index";
import { chain, sameWallet, ServiceError } from "./server-chain";
import { store, transaction } from "./store";

export type Offer = {
  id: string;
  maker: Address;
  taker: Address;
  offered: string;
  requested: string;
  expiresAt: string;
  status: number;
  mode: "public" | "private";
};
type Publication = Pick<
  Offer,
  "maker" | "taker" | "offered" | "requested" | "expiresAt"
>;
const key = (o: Publication) =>
  [o.maker, o.taker, o.offered, o.requested, o.expiresAt]
    .join(":")
    .toLowerCase();

export async function bootstrapTrades(
  client: Awaited<ReturnType<typeof chain>>,
  trade: Address,
) {
  const contract = trade.toLowerCase();
  const db = store();
  const read = db.prepare(
    "SELECT legacy_offer_count FROM trade_cutovers WHERE contract = ?",
  );
  const saved = read.get(contract);
  if (saved) return BigInt(String(saved.legacy_offer_count));
  // Missing application data must not turn previously private offers into public ones.
  const configured = process.env.MUSICCHAIN_LEGACY_OFFER_COUNT || "0";
  if (!/^\d{1,78}$/.test(configured))
    throw new ServiceError("Invalid legacy offer cutoff.", 503);
  const count = BigInt(configured);
  if (
    count > 0n &&
    count >
      (await client.readContract({
        address: trade,
        abi: tradeAbi,
        functionName: "offerCount",
      }))
  ) {
    throw new ServiceError(
      "Legacy offer cutoff exceeds the deployed offer count.",
      503,
    );
  }
  db.prepare("INSERT OR IGNORE INTO trade_cutovers VALUES (?, ?)").run(
    contract,
    String(count),
  );
  return BigInt(String(read.get(contract)?.legacy_offer_count));
}

export function rememberOffer(
  trade: Address,
  offer: Publication,
  mode: Offer["mode"],
) {
  transaction((db) => {
    const parameters = [
      trade.toLowerCase(),
      offer.maker.toLowerCase(),
      offer.taker.toLowerCase(),
      offer.offered,
      offer.requested,
      offer.expiresAt,
    ];
    const previous = db
      .prepare(
        "SELECT mode FROM trade_intents WHERE contract = ? AND maker = ? AND taker = ? AND offered = ? AND requested = ? AND expiry = ?",
      )
      .get(...parameters);
    if (previous && previous.mode !== mode)
      throw new ServiceError(
        "An offer with those terms already has a different visibility. Retry to generate a new expiry.",
        409,
      );
    db.prepare(
      "INSERT OR IGNORE INTO trade_intents VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(...parameters, mode);
  });
}

export function offersFromEvents(
  events: IndexedEvent[],
  trade: Address,
  cutover: bigint,
) {
  const published = new Set(
    store()
      .prepare(
        "SELECT maker, taker, offered, requested, expiry AS expiresAt FROM trade_intents WHERE contract = ? AND mode = 'public'",
      )
      .all(trade.toLowerCase())
      .map((row) => key(row as Publication)),
  );
  const offers = new Map<string, Offer>();
  const transactions = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.event !== "Offered" && event.event !== "OfferClosed") continue;
    const data = JSON.parse(event.details);
    const id = String(data.offerId);
    const related = transactions.get(event.tx) ?? new Set<string>();
    related.add(id);
    transactions.set(event.tx, related);
    if (event.event === "Offered") {
      const offer = { ...data, id, status: 1 } as Offer;
      offer.mode =
        BigInt(id) <= cutover || published.has(key(offer))
          ? "public"
          : "private";
      offers.set(id, offer);
    } else {
      const offer = offers.get(id);
      if (offer) offer.status = Number(data.status);
    }
  }
  return { offers, transactions };
}

export function offerVisible(offer: Offer | undefined, viewer?: Address) {
  return (
    !!offer &&
    (offer.mode === "public" ||
      sameWallet(viewer, offer.maker) ||
      sameWallet(viewer, offer.taker))
  );
}

// A wallet mismatch must produce the public view even if an older wallet cookie remains.
export function activeViewer(url: string, signed?: Address) {
  const active = new URL(url).searchParams.get("wallet") ?? undefined;
  return sameWallet(active, signed) ? signed : undefined;
}
