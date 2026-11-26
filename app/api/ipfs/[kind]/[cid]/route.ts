import { isIpfsCid } from "../../../../../lib/ipfs-uri";
import { ipfsResponse } from "../../../../../lib/ipfs-gateway";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ kind: string; cid: string }> },
) {
  const { kind, cid } = await context.params;
  if (
    (kind !== "metadata" && kind !== "artwork" && kind !== "audio") ||
    !isIpfsCid(cid)
  ) {
    return Response.json({ error: "Unsupported IPFS asset." }, { status: 400 });
  }
  if (kind === "audio")
    return Response.json(
      { error: "Use the preview on the release page." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  const range = kind === "metadata" ? null : request.headers.get("range");
  if (range && !/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range)) {
    return Response.json({ error: "Invalid byte range." }, { status: 416 });
  }
  const upstream = await ipfsResponse(cid, kind, range, request.signal);
  if (kind !== "metadata" || !upstream.ok) return upstream;
  const data = await upstream.json();
  if (data.audio_access !== "owner") {
    data.legacy_audio = typeof data.animation_url === "string";
    delete data.animation_url;
    delete data.preview_url;
  }
  return Response.json(data, {
    headers: {
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
