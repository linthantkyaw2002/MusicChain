"use client";

import { useState } from "react";
import { formatEther, type Address } from "viem";
import EditionCard from "./EditionCard";
import type { Track } from "../lib/catalog";
import { apiJson, jsonBody } from "../lib/browser-wallet";
import type { PriceOffer } from "../lib/price-offers";
import type { Action } from "./Actions";

export type PriceOfferFeed = { authenticated: boolean; offers: PriceOffer[] };
type OfferAction = "decline" | "withdraw";
const money = (amount: string) => formatEther(BigInt(amount)) + " tBNB";

export default function PriceOffers({
  wallet,
  tracks,
  data,
  checkoutNotice,
  pending,
  error,
  verify,
  refresh,
  browse,
  onAction,
}: {
  wallet: Address;
  tracks: Track[];
  data?: PriceOfferFeed;
  checkoutNotice?: string;
  pending: boolean;
  error?: string;
  verify: () => Promise<unknown>;
  refresh: () => Promise<unknown>;
  browse: () => void;
  onAction: (action: Action) => void;
}) {
  const [mode, setMode] = useState<"received" | "sent">("received");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const address = wallet.toLowerCase();
  const checkoutSupported = !checkoutNotice;

  async function update(id?: number, action?: OfferAction) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await verify();
      if (id && action)
        await apiJson("/api/price-offers", jsonBody({ action, id, wallet }));
      await refresh();
    } catch (failure) {
      setMessage(
        failure instanceof Error
          ? failure.message
          : "Could not update this offer.",
      );
    } finally {
      setBusy(false);
    }
  }

  const offers =
    data?.offers.filter(
      (offer) => (mode === "received" ? offer.seller : offer.buyer) === address,
    ) ?? [];
  return (
    <section className="edition-activity" aria-label="Price offers">
      <p>
        {checkoutNotice ??
          "Only the requesting wallet can pay an accepted offer price. The public listing keeps its asking price."}
      </p>
      {pending && <p role="status">Loading price offers…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="alert">{message}</p>}
      {data?.authenticated ? (
        <>
          <div className="edition-toolbar">
            <div
              className="segmented"
              role="group"
              aria-label="Offer direction"
            >
              <button
                type="button"
                aria-pressed={mode === "received"}
                onClick={() => setMode("received")}
              >
                Received
              </button>
              <button
                type="button"
                aria-pressed={mode === "sent"}
                onClick={() => setMode("sent")}
              >
                Sent
              </button>
            </div>
            <button type="button" onClick={browse}>
              Browse marketplace
            </button>
          </div>
          {!offers.length ? (
            <p>No {mode} price offers yet.</p>
          ) : (
            <div className="cards edition-grid">
              {offers.map((offer) => {
                const track = tracks.find(
                  (edition) => String(edition.id) === offer.token,
                );
                const original =
                  track?.seller.toLowerCase() === offer.seller &&
                  track.price === BigInt(offer.ask);
                const pending = offer.status === "pending";
                const accepted = offer.status === "accepted";
                const canAccept =
                  checkoutSupported &&
                  mode === "received" &&
                  pending &&
                  original &&
                  !!track;
                const buy =
                  checkoutSupported &&
                  mode === "sent" &&
                  accepted &&
                  !!offer.authorization &&
                  original &&
                  !!track;
                let status =
                  offer.status[0].toUpperCase() + offer.status.slice(1);
                if (offer.outcome) {
                  status = {
                    filled: "Purchased",
                    sold: "Declined · edition sold",
                    listing_cancelled: "Declined · listing cancelled",
                    listing_changed: "Declined · listing changed",
                  }[offer.outcome];
                }
                if (pending && track && !original) status = "Listing changed";
                if (accepted)
                  status = offer.authorization
                    ? mode === "sent"
                      ? "Ready to buy"
                      : "Buyer price authorized"
                    : "Accepted · checkout unavailable";
                return (
                  <EditionCard
                    key={offer.id}
                    track={track}
                    token={offer.token}
                    status={status}
                    actions={
                      pending || buy ? (
                        <>
                          {canAccept && (
                            <button
                              type="button"
                              disabled={busy}
                              className="primary"
                              onClick={() =>
                                onAction({
                                  kind: "Accept price offer",
                                  track,
                                  priceOffer: offer,
                                })
                              }
                            >
                              Accept offer
                            </button>
                          )}
                          {pending && mode === "received" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void update(offer.id, "decline")}
                            >
                              Decline
                            </button>
                          )}
                          {pending && mode === "sent" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void update(offer.id, "withdraw")}
                            >
                              Withdraw
                            </button>
                          )}
                          {buy && (
                            <button
                              type="button"
                              className="primary"
                              onClick={() =>
                                onAction({
                                  kind: "Buy at offer price",
                                  track,
                                  priceOffer: offer,
                                })
                              }
                            >
                              Buy at offer price
                            </button>
                          )}
                        </>
                      ) : undefined
                    }
                  >
                    <dl className="edition-card-metrics">
                      <div>
                        <dt>Offer</dt>
                        <dd>{money(offer.amount)}</dd>
                      </div>
                      <div>
                        <dt>Asking price</dt>
                        <dd>{money(offer.ask)}</dd>
                      </div>
                    </dl>
                    {(pending || accepted) && (
                      <p className="edition-card-note">
                        Expires{" "}
                        <time dateTime={new Date(offer.expires).toISOString()}>
                          {new Date(offer.expires).toLocaleString([], {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </p>
                    )}
                  </EditionCard>
                );
              })}
            </div>
          )}
        </>
      ) : (
        !pending && (
          <div className="offer-actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void update()}
            >
              {busy ? "Verifying wallet…" : "Verify wallet to see offers"}
            </button>
          </div>
        )
      )}
    </section>
  );
}
