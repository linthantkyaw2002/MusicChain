"use client";

import { useState } from "react";
import type { Address } from "viem";
import EditionCard from "./EditionCard";
import type { Track } from "../lib/catalog";
import { apiJson, jsonBody } from "../lib/browser-wallet";

export type LoanView = {
  token: string;
  lender: string;
  borrower: string;
  expires: number;
};

export default function SharedSongs({
  address,
  loans,
  verified,
  loading,
  tracks,
  verify,
  refresh,
  onPlay,
}: {
  address: Address;
  loans: LoanView[];
  verified: boolean;
  loading: boolean;
  tracks: Track[];
  verify: () => Promise<unknown>;
  refresh: () => Promise<unknown>;
  onPlay: (track: Track, edition: bigint) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await verify();
      await task();
      await refresh();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Shared songs are unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="edition-activity" aria-label="Shared songs">
      <div className="edition-toolbar">
        <div>
          <p>
            Share a song from My collection to give another wallet one hour of
            listening access.
          </p>
        </div>
        {!loading && !verified && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void run(async () => {})}
          >
            {busy ? "Verifying wallet…" : "Verify wallet to see shared songs"}
          </button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {loading && <p role="status">Loading shared songs…</p>}
      {verified && loans.length === 0 && (
        <p>You have no shared songs right now.</p>
      )}
      {loans.length > 0 && (
        <div className="cards edition-grid">
          {loans.map((loan) => {
            const track = tracks.find((item) => String(item.id) === loan.token);
            const lender = loan.lender === address.toLowerCase();
            return (
              <EditionCard
                key={loan.token + ":" + loan.borrower}
                track={track}
                token={loan.token}
                status={lender ? "Shared by you" : "Shared with you"}
                actions={
                  lender ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          apiJson(
                            "/api/loans",
                            jsonBody({
                              action: "revoke",
                              wallet: address,
                              token: loan.token,
                              borrower: loan.borrower,
                            }),
                          ),
                        )
                      }
                    >
                      Revoke access
                    </button>
                  ) : track ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => onPlay(track, track.id)}
                    >
                      Play full track
                    </button>
                  ) : undefined
                }
              >
                <p className="edition-card-note">
                  Expires{" "}
                  <time dateTime={new Date(loan.expires).toISOString()}>
                    {new Date(loan.expires).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                </p>
              </EditionCard>
            );
          })}
        </div>
      )}
    </section>
  );
}
