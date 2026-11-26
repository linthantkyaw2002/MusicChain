import type { ReactNode } from "react";
import type { Track } from "../lib/catalog";
import AlbumArtwork from "./AlbumArtwork";

export default function EditionCard({
  track,
  token,
  status,
  children,
  actions,
}: {
  track?: Pick<Track, "title" | "artist" | "image">;
  token: string | bigint;
  status?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <article
      className="card edition-card"
      aria-label={`${track?.title || "Edition"} #${token}`}
    >
      <div className="edition-card-art">
        <AlbumArtwork src={track?.image} />
      </div>
      <div className="edition-card-body">
        <div className="edition-card-identity">
          <div>
            <h3>{track?.title || "Edition"}</h3>
            {track?.artist && <p>{track.artist}</p>}
          </div>
          <span className="edition-card-token">#{String(token)}</span>
        </div>
        {status && <span className="edition-card-status">{status}</span>}
        {children}
        {actions && <div className="edition-card-actions">{actions}</div>}
      </div>
    </article>
  );
}
