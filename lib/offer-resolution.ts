import type { IndexedEvent } from "./market-index";
import { offerReference, type PriceOffer } from "./price-offers";

export type OfferActivity = {
  cancel_hash?: string | null;
  prepared_until?: number | null;
  outcome?: PriceOffer["outcome"] | null;
};

export function listingKey(event: IndexedEvent) {
  return event.tx + ":" + event.position;
}

export function findAuthorization(offer: PriceOffer, history: IndexedEvent[]) {
  const index = history.findIndex(
    (event) => listingKey(event) === offer.listing,
  );
  if (index < 0) return;
  const reference = offerReference(offer);
  for (const event of history.slice(index + 1)) {
    if (event.event !== "OfferAuthorized") return;
    if (
      event.wallet_b === offer.buyer &&
      event.value === offer.amount &&
      JSON.parse(event.details).offerRef === reference
    )
      return event.tx;
  }
}

export function resolveOffer(
  offer: PriceOffer,
  history: IndexedEvent[],
  activity: OfferActivity,
  now: number,
): { outcome: NonNullable<PriceOffer["outcome"]>; block: number } | undefined {
  const authorization = findAuthorization(offer, history);
  const lifecycle = history.filter(
    (event) => event.event !== "OfferAuthorized",
  );
  const index = lifecycle.findIndex(
    (event) => listingKey(event) === offer.listing,
  );
  if (index < 0) return;
  const first = lifecycle[index + 1];
  if (!first) return;
  let terminal = first;
  if (
    offer.status === "accepted" &&
    first.event === "ListingCancelled" &&
    first.wallet_a === offer.seller
  ) {
    // The seller explicitly linked the cancellation transaction from the
    // negotiated repricing flow. Ordinary cancellations never qualify.
    if (first.tx === activity.cancel_hash) {
      const relisted = lifecycle[index + 2];
      if (!relisted) return;
      if (
        relisted.event === "Listed" &&
        relisted.wallet_a === offer.seller &&
        relisted.value === offer.amount
      ) {
        terminal = lifecycle[index + 3];
        if (!terminal) return;
      } else {
        return { outcome: "listing_changed", block: relisted.block };
      }
    } else if (!activity.cancel_hash && (activity.prepared_until ?? 0) > now) {
      // Allow the wallet response a short window to supply the transaction hash.
      return;
    }
  }
  if (terminal.event === "Sold") {
    const filled =
      (offer.status === "accepted" || !!authorization) &&
      terminal.wallet_b === offer.buyer &&
      terminal.value === offer.amount;
    return { outcome: filled ? "filled" : "sold", block: terminal.block };
  }
  return {
    outcome:
      terminal.event === "ListingCancelled"
        ? "listing_cancelled"
        : "listing_changed",
    block: terminal.block,
  };
}
