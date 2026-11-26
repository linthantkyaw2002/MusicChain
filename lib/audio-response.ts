export function mp3Response(
  bytes: Buffer,
  range: string | null,
  privateAudio: boolean,
  authorize?: () => Promise<unknown>,
) {
  const size = bytes.length;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": "audio/mpeg",
    "Cache-Control": privateAudio
      ? "private, no-store"
      : "public, max-age=1800",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  let start = 0,
    end = size - 1;
  if (range) {
    const parts = /^bytes=(\d{0,12})-(\d{0,12})$/.exec(range);
    if (parts?.[1]) {
      start = Number(parts[1]);
      end = parts[2] ? Math.min(end, Number(parts[2])) : end;
    } else if (parts?.[2]) {
      start = Math.max(0, size - Number(parts[2]));
    }
    if (!parts || (!parts[1] && !parts[2]) || start > end || start >= size) {
      headers.set("Content-Range", "bytes */" + size);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  const chunkSize = 256 * 1024;
  let cursor = start;
  let checked = Date.now();
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (authorize && Date.now() - checked >= 3000) {
          try {
            await authorize();
            checked = Date.now();
          } catch (error) {
            controller.error(error);
            return;
          }
        }
        const next = Math.min(end + 1, cursor + chunkSize);
        controller.enqueue(new Uint8Array(bytes.subarray(cursor, next)));
        cursor = next;
        if (cursor > end) controller.close();
      },
    }),
    { status: range ? 206 : 200, headers },
  );
}
