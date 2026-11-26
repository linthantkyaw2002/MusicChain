"use client";

import { useState } from "react";
import {
  ArrowRight,
  ArrowLeftRight,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import type { Address } from "viem";
import type { Track } from "../lib/catalog";
import type { Offer } from "../lib/trade-visibility";
import type { Action, Operation } from "./Actions";

export type TradeFeed = {
  offers: Offer[];
  verified: boolean;
  indexed: number;
  confirmed: number;
  now: number;
};
const same = (left?: string, right?: string) =>
  !!left && !!right && left.toLowerCase() === right.toLowerCase();

export default function TradeCenter({
  feed,
  tracks,
  address,
  verify,
  refresh,
  pending,
  error,
  act,
}: {
  feed?: TradeFeed;
  tracks: Track[];
  address?: Address;
  verify: () => Promise<unknown>;
  refresh: () => Promise<unknown>;
  pending: boolean;
  error?: string;
  act: (action: Action) => void;
}) {
  const [mode, setMode] = useState<Offer["mode"]>("public");
  const [status, setStatus] = useState("");
  const [verifying, setVerifying] = useState(false);
  const offers = feed?.offers.filter((offer) => offer.mode === mode) ?? [];
  async function unlock() {
    setVerifying(true);
    setStatus("");
    try {
      await verify();
      await refresh();
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Wallet verification failed.",
      );
    } finally {
      setVerifying(false);
    }
  }
  return (
    <section className="box product-panel">
      <div className="panel-title">
        <div>
          <h2>Trade offers</h2>
          <p>Choose an owned edition to create a swap offer.</p>
        </div>
        <button onClick={() => void refresh()} aria-label="Refresh offers">
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="segmented" role="group" aria-label="Trade visibility">
        <button
          aria-pressed={mode === "public"}
          onClick={() => setMode("public")}
        >
          <ArrowLeftRight size={16} /> Public
        </button>
        <button
          aria-pressed={mode === "private"}
          onClick={() => setMode("private")}
        >
          <LockKeyhole size={16} /> Private
        </button>
      </div>
      <p>
        {mode === "public"
          ? "Everyone can view public offers. The wallet that owns the requested edition when the offer is created is the only wallet that can accept."
          : "MusicChain shows private offers to the sender and recipient. Blockchain transactions and contract data can be inspected publicly."}
      </p>
      {mode === "private" && address && !feed?.verified && (
        <button className="primary" disabled={verifying} onClick={unlock}>
          Verify wallet to see private offers
        </button>
      )}
      {mode === "private" && !address && (
        <p>Connect your wallet to view your private offers.</p>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {pending && !feed && <p role="status">Reading confirmed offers…</p>}
      {feed && feed.indexed < feed.confirmed && (
        <p>Indexing history through block {feed.indexed.toLocaleString()}.</p>
      )}
      {feed && !!(mode === "public" || feed.verified) && !offers.length && (
        <p>No {mode} offers in the indexed history.</p>
      )}
      <div className="offer-list">
        {offers.map((offer) => {
          const offered = tracks.find(
            (track) => String(track.id) === offer.offered,
          );
          const requested = tracks.find(
            (track) => String(track.id) === offer.requested,
          );
          const expired = Number(offer.expiresAt) <= (feed?.now ?? 0);
          const incoming = same(offer.taker, address);
          const outgoing = same(offer.maker, address);
          const operations: Operation[] = incoming
            ? expired
              ? ["Reject"]
              : ["Accept", "Reject"]
            : outgoing
              ? ["Cancel offer"]
              : [];
          return (
            <article className="offer-row" key={offer.id}>
              <div>
                <small>
                  {incoming ? "Incoming" : outgoing ? "Outgoing" : "Offer"} #
                  {offer.id}
                </small>
                <h3>
                  {offered?.title || "Edition"} #{offer.offered}{" "}
                  <ArrowRight size={15} /> {requested?.title || "Edition"} #
                  {offer.requested}
                </h3>
                <p>
                  {offer.status === 1 && expired
                    ? "Expired"
                    : ["Unknown", "Open", "Settled", "Cancelled", "Rejected"][
                        offer.status
                      ]}
                </p>
              </div>
              <div className="offer-actions">
                {offered &&
                  offer.status === 1 &&
                  operations.map((kind) => (
                    <button
                      key={kind}
                      className={kind === "Accept" ? "primary" : ""}
                      onClick={() =>
                        act({
                          kind,
                          track: offered,
                          offer: BigInt(offer.id),
                          requested: BigInt(offer.requested),
                        })
                      }
                    >
                      {kind}
                    </button>
                  ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
