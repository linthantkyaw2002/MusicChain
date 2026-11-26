import { createHash } from "node:crypto";
import { maxAudio, maxCover } from "./release";
import type { AssetKind } from "./ipfs-uri";

const publicGateways = [
  "https://gateway.pinata.cloud/ipfs/",
  "https://ipfs.filebase.io/ipfs/",
  "https://ipfs.io/ipfs/",
];
const limits = {
  metadata: 64 * 1024,
  artwork: maxCover,
  audio: maxAudio,
  encrypted: maxAudio + 28,
};
type GatewayKind = AssetKind | "encrypted";
const artworkTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
const positive = (header: string | null) =>
  header && /^\d+$/.test(header) ? Number(header) : null;

function dedicatedGateway() {
  try {
    const url = new URL(process.env.IPFS_GATEWAY_URL || "");
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ["/", "/ipfs", "/ipfs/"].includes(url.pathname)
    )
      return url.origin + "/ipfs/";
  } catch {
    /* Fall back to the public gateways when no dedicated gateway is configured. */
  }
}

function rawCid(bytes: Buffer) {
  const multihash = createHash("sha256").update(bytes).digest();
  const cid = Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), multihash]);
  let code = "b";
  let value = 0;
  let remaining = 0;
  for (const byte of cid) {
    value = (value << 8) | byte;
    remaining += 8;
    while (remaining >= 5) {
      remaining -= 5;
      code += alphabet[(value >>> remaining) & 31];
    }
  }
  if (remaining) code += alphabet[(value << (5 - remaining)) & 31];
  return code;
}

function bounded(body: ReadableStream<Uint8Array>, limit: number) {
  let length = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        length += chunk.byteLength;
        if (length > limit)
          controller.error(new Error("IPFS response exceeds its size limit."));
        else controller.enqueue(chunk);
      },
    }),
  );
}

async function fetchAsset(
  gateway: string,
  cid: string,
  kind: GatewayKind,
  range: string | null,
  signal: AbortSignal,
  timeout: number,
) {
  const headers = new Headers({ "accept-encoding": "identity" });
  if (range) headers.set("range", range);
  const response = await fetch(gateway + cid, {
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    cache: "no-store",
    redirect: "error",
  });
  const contentType =
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ||
    "";
  const length = positive(response.headers.get("content-length"));
  const contentRange = response.headers.get("content-range");
  const parsedRange = contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const [start, end, total] = parsedRange?.slice(1).map(Number) || [];
  const limit = limits[kind];
  const rangeValid =
    response.status === 206 &&
    parsedRange &&
    start <= end &&
    end < total &&
    total <= limit &&
    (length === null || length === end - start + 1);
  const typeValid =
    kind === "metadata"
      ? contentType === "application/json" ||
        contentType === "application/octet-stream" ||
        contentType === "text/plain"
      : kind === "artwork"
        ? artworkTypes.has(contentType)
        : kind === "encrypted"
          ? contentType === "application/octet-stream"
          : /^audio\/(?:mpeg|mp3)$/.test(contentType) ||
            (!range && contentType === "application/octet-stream");
  if (
    !response.body ||
    !typeValid ||
    (length !== null && length > limit) ||
    (range ? !rangeValid : response.status !== 200)
  ) {
    await response.body?.cancel().catch(() => {});
    throw Error("Gateway could not serve this IPFS asset.");
  }
  const body = bounded(response.body, rangeValid ? end - start + 1 : limit);
  const outgoing = new Headers({
    "cache-control": "public, max-age=86400, s-maxage=604800, immutable",
    "content-type": contentType === "audio/mp3" ? "audio/mpeg" : contentType,
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
  });
  if (kind === "metadata") {
    const bytes = Buffer.from(await new Response(body).arrayBuffer());
    if (cid.startsWith("bafkrei") && rawCid(bytes) !== cid)
      throw Error("Metadata CID mismatch.");
    const metadata: unknown = JSON.parse(bytes.toString("utf8"));
    if (
      !metadata ||
      typeof metadata !== "object" ||
      Array.isArray(metadata) ||
      !("name" in metadata) ||
      typeof metadata.name !== "string" ||
      !metadata.name.trim()
    ) {
      throw Error("Release metadata is invalid.");
    }
    outgoing.set("content-type", "application/json; charset=utf-8");
    return Response.json(metadata, { headers: outgoing });
  }
  if (kind === "audio" || rangeValid) outgoing.set("accept-ranges", "bytes");
  if (contentRange && rangeValid) outgoing.set("content-range", contentRange);
  if (length !== null && !response.headers.has("content-encoding"))
    outgoing.set("content-length", String(length));
  return new Response(body, { status: response.status, headers: outgoing });
}

export async function ipfsResponse(
  cid: string,
  kind: GatewayKind,
  range: string | null,
  signal: AbortSignal,
) {
  const preferred = dedicatedGateway();
  if (preferred) {
    try {
      return await fetchAsset(preferred, cid, kind, range, signal, 8000);
    } catch {
      /* Publicly pinned assets can also resolve through another gateway. */
    }
  }

  const gateways = publicGateways.filter((gateway) => gateway !== preferred);
  const attempts = gateways.map(() => new AbortController());
  try {
    const { response, index } = await Promise.any(
      gateways.map(async (gateway, index) => ({
        response: await fetchAsset(
          gateway,
          cid,
          kind,
          range,
          AbortSignal.any([signal, attempts[index].signal]),
          20000,
        ),
        index,
      })),
    );
    attempts.forEach((attempt, i) => {
      if (i !== index) attempt.abort();
    });
    return response;
  } catch {
    return Response.json(
      {
        error: "This IPFS file is temporarily unavailable. Retry in a moment.",
      },
      {
        status: 502,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}
