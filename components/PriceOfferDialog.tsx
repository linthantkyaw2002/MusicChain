"use client";

import { useEffect, useRef } from "react";
import { formatEther, parseEther } from "viem";
import { X } from "lucide-react";
import type { Track } from "../lib/catalog";
import AlbumArtwork from "./AlbumArtwork";

export default function PriceOfferDialog({
  track,
  unavailable,
  amount,
  change,
  submit,
  busy,
  sent,
  message,
  close,
}: {
  track: Track;
  unavailable?: string;
  amount: string;
  change: (value: string) => void;
  submit: () => Promise<void>;
  busy: boolean;
  sent: boolean;
  message: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  useEffect(() => {
    if (sent || unavailable) done.current?.focus();
    else input.current?.focus();
  }, [sent, unavailable]);

  const decimal = amount.trim();
  const parsed = /^\d{1,24}(\.\d{1,18})?$/.test(decimal)
    ? parseEther(decimal)
    : 0n;
  const valid = parsed > 0n && parsed < track.price;
  const hint =
    decimal && !valid
      ? "Enter a price greater than zero and below the asking price."
      : "The seller has 24 hours to respond. You pay in MetaMask if you complete the purchase.";

  return (
    <dialog
      ref={dialog}
      className="dialog listing-dialog price-offer-dialog"
      aria-labelledby="price-offer-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <header className="listing-dialog-header">
        <h2 id="price-offer-title">Make price offer</h2>
        <button
          className="icon"
          type="button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={close}
        >
          <X size={20} />
        </button>
      </header>
      <div className="offer-edition">
        <div className="offer-edition-art">
          <AlbumArtwork src={track.image} sizes="54px" />
        </div>
        <div>
          <strong>{track.title}</strong>
          <p>
            Token #{String(track.id)}
            {track.artist && " · " + track.artist}
          </p>
        </div>
      </div>
      <dl className="offer-ask">
        <dt>Asking price</dt>
        <dd>
          {formatEther(track.price)} <span>tBNB</span>
        </dd>
      </dl>
      {unavailable && !sent ? (
        <div className="offer-unavailable">
          <p role="status">{unavailable}</p>
          <button ref={done} type="button" onClick={close}>
            Close
          </button>
        </div>
      ) : sent ? (
        <div className="price-offer-result">
          <p role="status">{message}</p>
          <button ref={done} className="primary" type="button" onClick={close}>
            Done
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && !busy) void submit();
          }}
        >
          <label>
            Your offer (tBNB)
            <input
              ref={input}
              autoComplete="off"
              inputMode="decimal"
              placeholder="0.00"
              maxLength={43}
              value={amount}
              disabled={busy}
              aria-describedby="price-offer-help"
              aria-invalid={!!decimal && !valid}
              onChange={(event) => change(event.target.value)}
            />
          </label>
          <p id="price-offer-help" className="offer-help">
            {hint}
          </p>
          {message && <p role="alert">{message}</p>}
          <button className="primary" type="submit" disabled={!valid || busy}>
            {busy ? "Sending offer…" : "Send offer"}
          </button>
        </form>
      )}
    </dialog>
  );
}
