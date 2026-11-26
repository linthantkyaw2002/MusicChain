"use client";

import Image from "next/image";
import { useState } from "react";
import { Disc3 } from "lucide-react";
import type { ReleaseStock } from "../lib/release-inventory";
import type { Track } from "../lib/catalog";

export default function ReleaseInventory({
  stock,
  acquired,
  onList,
  onTransfer,
}: {
  stock: ReleaseStock;
  acquired?: boolean;
  onList: () => void;
  onTransfer: (edition: Track) => void;
}) {
  const { release, owned, listed, moved } = stock;
  const [badImage, setBadImage] = useState("");
  return (
    <section
      className="box product-panel release-inventory"
      aria-label={release.title + " inventory"}
    >
      <div className="release-inventory-art">
        {release.image && release.image !== badImage ? (
          <Image
            width={400}
            height={400}
            sizes="(max-width: 640px) 90vw, 360px"
            unoptimized
            src={release.image}
            alt=""
            onError={() => setBadImage(release.image)}
          />
        ) : (
          <span className="release-inventory-cover">
            <Disc3 size={24} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className="release-inventory-heading">
        <h2>{release.title}</h2>
        {release.artist && <p>{release.artist}</p>}
      </div>
      <dl className="release-counts">
        {!acquired && (
          <div>
            <dt>Total minted</dt>
            <dd>{String(release.supply)}</dd>
          </div>
        )}
        <div>
          <dt>Available stock</dt>
          <dd>{owned.length}</dd>
        </div>
        {!acquired && (
          <>
            <div>
              <dt>Currently listed</dt>
              <dd>{listed}</dd>
            </div>
            <div>
              <dt>Sold / transferred</dt>
              <dd>{moved}</dd>
            </div>
          </>
        )}
      </dl>
      <div className="release-inventory-actions">
        <button
          className="primary"
          type="button"
          disabled={!owned.length}
          onClick={onList}
        >
          List for sale
        </button>
        {!!owned.length && (
          <details>
            <summary>Transfer an edition</summary>
            <ul className="edition-actions">
              {owned.map((edition) => (
                <li key={String(edition.id)}>
                  <span>
                    Edition {String(edition.edition)} · Token #
                    {String(edition.id)}
                  </span>
                  <button type="button" onClick={() => onTransfer(edition)}>
                    Transfer
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
