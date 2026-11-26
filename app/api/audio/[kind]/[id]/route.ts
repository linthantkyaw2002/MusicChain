import { isIpfsCid, ipfsCid } from "../../../../../lib/ipfs-uri";
import { nftAbi } from "../../../../../lib/abis";
import { mp3Response } from "../../../../../lib/audio-response";
import { loadConfiguration } from "../../../../../lib/config";
import { ipfsResponse } from "../../../../../lib/ipfs-gateway";
import { mp3Preview } from "../../../../../lib/mp3-preview";
import { allowPlayback } from "../../../../../lib/playback-access";
import { decryptAudio, storedAudio } from "../../../../../lib/protected-audio";
import {
  chain,
  historyChain,
  json,
  sameWallet,
  ServiceError,
  serviceFailure,
  tokenId,
} from "../../../../../lib/server-chain";
import { store } from "../../../../../lib/store";
import { signedWallet } from "../../../../../lib/wallet-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function asset(
  cid: string,
  kind: "metadata" | "audio" | "encrypted",
  request: Request,
) {
  const response = await ipfsResponse(cid, kind, null, request.signal);
  if (!response.ok)
    throw new ServiceError("The recording is temporarily unavailable.", 502);
  return response;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ kind: string; id: string }> },
) {
  try {
    const params = await context.params;
    const id = tokenId(params.id);
    const { kind } = params;
    if (kind !== "preview" && kind !== "full" && kind !== "access")
      throw new ServiceError("Unknown playback route.", 404);

    const session =
      kind === "preview" ? undefined : await signedWallet(request);
    if (
      session &&
      !sameWallet(
        session.address,
        new URL(request.url).searchParams.get("wallet") ?? undefined,
      )
    ) {
      throw new ServiceError("Verify the active wallet.", 403);
    }
    const settings = session?.settings ?? (await loadConfiguration()).settings;
    const nft = settings.nft;
    if (!nft)
      throw new ServiceError("The music collection is unavailable.", 503);
    const scoped = new URL(request.url).searchParams.get("collection");
    if (kind === "preview" && scoped && !sameWallet(scoped, nft))
      throw new ServiceError("This collection is no longer active.", 404);
    const client = await chain();
    const collection = { address: nft, abi: nftAbi } as const;
    const authorize = session
      ? async () => {
          const active = await signedWallet(request);
          if (
            !sameWallet(active.address, session.address) ||
            !sameWallet(active.settings.nft, nft)
          )
            throw new ServiceError("Verify the active wallet.", 401);
          await allowPlayback(
            client,
            { ...settings, nft },
            id,
            session.address,
            historyChain,
          );
        }
      : undefined;
    await authorize?.();
    if (kind === "access") return json({ allowed: true });

    const release =
      kind === "preview"
        ? id
        : await client.readContract({
            ...collection,
            functionName: "releaseOf",
            args: [id],
          });
    const [publisher, uri] = await client.readContract({
      ...collection,
      functionName: "releases",
      args: [release],
    });
    const cid = ipfsCid(uri);
    if (!cid)
      throw new ServiceError(
        "This release has no supported audio metadata.",
        404,
      );
    const range = request.headers.get("range");

    if (kind === "full") {
      const record = storedAudio(nft, uri);
      if (record && !sameWallet(record.publisher, publisher)) {
        throw new ServiceError(
          "This mint does not match the protected release's publisher.",
          403,
        );
      }
      if (record && isIpfsCid(record.encrypted_cid)) {
        const response = await asset(
          record.encrypted_cid,
          "encrypted",
          request,
        );
        const data = decryptAudio(
          Buffer.from(await response.arrayBuffer()),
          nft,
          record,
        );
        await authorize?.();
        return mp3Response(data, range, true, authorize);
      }
    }
    if (kind === "preview") {
      const builtIn = store()
        .prepare("SELECT preview FROM preview_cache WHERE cid = ?")
        .get(nft.toLowerCase() + ":" + uri)?.preview;
      if (builtIn instanceof Uint8Array)
        return mp3Response(Buffer.from(builtIn), range, false);
    }
    const metadata = await (await asset(cid, "metadata", request)).json();
    const encrypted = metadata.audio_access === "owner";
    if (kind === "full" && encrypted)
      throw new ServiceError(
        "The server's protected recording is unavailable.",
        503,
      );
    const audioCid = ipfsCid(
      encrypted ? metadata.preview_url : metadata.animation_url,
    );
    if (!audioCid)
      throw new ServiceError("This release has no supported MP3.", 404);
    if (kind === "preview" && !encrypted) {
      const cached = store()
        .prepare("SELECT preview FROM preview_cache WHERE cid = ?")
        .get(audioCid)?.preview;
      if (cached instanceof Uint8Array)
        return mp3Response(Buffer.from(cached), range, false);
    }
    const source = Buffer.from(
      await (await asset(audioCid, "audio", request)).arrayBuffer(),
    );
    if (kind === "full") {
      await authorize?.();
      return mp3Response(source, range, true, authorize);
    }
    const preview = mp3Preview(source);
    if (!preview)
      throw new ServiceError(
        "A preview could not be generated for this recording.",
        422,
      );
    store()
      .prepare("INSERT OR IGNORE INTO preview_cache VALUES (?, ?)")
      .run(audioCid, preview);
    return mp3Response(preview, range, false);
  } catch (error) {
    return serviceFailure(error);
  }
}
