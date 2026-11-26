"use client";

import { ArrowUpRight, Play } from "lucide-react";
import { formatEther, type Address } from "viem";
import type { Track } from "../lib/catalog";
import type { Operation } from "./Actions";
import AlbumArtwork from "./AlbumArtwork";

const isSame = (left?: string, right?: string) =>
  !!left && !!right && left.toLowerCase() === right.toLowerCase();

export default function ReleaseCard({
  track,
  nft,
  wallet,
  workspace,
  selected,
  onPlay,
  onAction,
  fullPlayback,
  priceOffers,
}: {
  track: Track;
  nft?: Address;
  wallet?: Address;
  workspace: "public" | "admin" | "collector";
  selected: boolean;
  onPlay: () => void;
  fullPlayback?: boolean;
  priceOffers?: boolean;
  onAction: (operation: Operation) => void;
}) {
  const listed = track.price > 0n;
  const mine = workspace !== "public" && isSame(wallet, track.owner);
  const myListing = workspace !== "public" && isSame(wallet, track.seller);
  return (
    <section className="card release-card">
      <div className="cover release-cover">
        <AlbumArtwork src={track.image} alt={track.title + " cover artwork"} />
        {track.genre && <span className="chip">{track.genre}</span>}
        {track.audio && !fullPlayback && (
          <button
            type="button"
            className={selected ? "selected-track" : ""}
            onClick={onPlay}
            aria-label={"Play preview of " + track.title}
          >
            <Play size={17} fill="currentColor" />
          </button>
        )}
      </div>
      <div className="cardbody">
        <div className="release-edition">
          <small>
            {track.id
              ? "Edition " + track.edition + " / " + track.supply
              : "Studio preview"}
          </small>
          {!!track.id && nft && (
            <a
              href={`https://testnet.bscscan.com/token/${nft}?a=${track.id}`}
              target="_blank"
              rel="noreferrer"
            >
              #{String(track.id)} <ArrowUpRight size={12} />
            </a>
          )}
        </div>
        <h3>{track.title}</h3>
        {track.legacyAudio && (
          <p className="release-warning">Legacy audio is public on IPFS.</p>
        )}
        {track.artist && <p>{track.artist}</p>}
        {fullPlayback && (
          <button className="listen-full" type="button" onClick={onPlay}>
            <Play size={16} fill="currentColor" aria-hidden="true" /> Play full
            track
          </button>
        )}
        {track.metadataUnavailable && (
          <p className="release-warning">Metadata temporarily unavailable</p>
        )}
        {!track.metadataUnavailable &&
          track.id > 0n &&
          !track.audio &&
          !fullPlayback && (
            <p className="release-warning">No playable recording</p>
          )}
        {track.id > 0n && (
          <div className={listed ? "cardfoot marketplace-price" : "cardfoot"}>
            {listed ? (
              <>
                <dl className="marketplace-ask">
                  <dt>Asking price</dt>
                  <dd>
                    {formatEther(track.price)} <span>tBNB</span>
                  </dd>
                </dl>
                <div
                  className={
                    priceOffers && !myListing
                      ? "marketplace-actions has-offer"
                      : "marketplace-actions"
                  }
                >
                  {(workspace !== "admin" || myListing) && (
                    <button
                      type="button"
                      className={!myListing ? "primary" : undefined}
                      onClick={() =>
                        onAction(myListing ? "Cancel listing" : "Buy")
                      }
                    >
                      {myListing
                        ? "Cancel listing"
                        : workspace === "public"
                          ? "Sign in to buy"
                          : "Buy edition"}
                    </button>
                  )}
                  {priceOffers && !myListing && (
                    <button
                      type="button"
                      aria-label="Make price offer"
                      onClick={() => onAction("Make price offer")}
                    >
                      Make offer
                    </button>
                  )}
                </div>
              </>
            ) : mine ? (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={() => onAction("List for sale")}
                >
                  {workspace === "collector" ? "Resell" : "List for sale"}
                </button>
                <button type="button" onClick={() => onAction("Transfer")}>
                  Transfer
                </button>
                {workspace === "collector" && (
                  <>
                    <button
                      type="button"
                      onClick={() => onAction("Offer trade")}
                    >
                      Offer trade
                    </button>
                    <button
                      type="button"
                      onClick={() => onAction("Share song")}
                    >
                      Share song
                    </button>
                  </>
                )}
              </>
            ) : (
              <span>Unlisted edition</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
