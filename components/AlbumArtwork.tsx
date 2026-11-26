"use client";

import Image from "next/image";
import { useState } from "react";
import { Disc3 } from "lucide-react";

export default function AlbumArtwork({
  src,
  alt = "",
  sizes = "(max-width: 600px) 85vw, 300px",
}: {
  src?: string;
  alt?: string;
  sizes?: string;
}) {
  const [broken, setBroken] = useState("");
  return src && broken !== src ? (
    <Image
      width={400}
      height={400}
      sizes={sizes}
      unoptimized
      src={src}
      alt={alt}
      onError={() => setBroken(src)}
    />
  ) : (
    <span className="album-artwork-fallback">
      <Disc3 size={30} aria-hidden="true" />
    </span>
  );
}
