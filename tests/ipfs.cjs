const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  module._compile(js.outputText, filename);
};

const { GET } = require("../app/api/ipfs/[kind]/[cid]/route.ts");
const { ipfsResponse } = require("../lib/ipfs-gateway.ts");
const { ipfsAsset } = require("../lib/ipfs-uri.ts");
const { createHash } = require("node:crypto");

test("Pinata metadata and audio recover from a gateway failure with validated content and ranges", async () => {
  const originalFetch = global.fetch;
  const originalGateway = process.env.IPFS_GATEWAY_URL;
  delete process.env.IPFS_GATEWAY_URL;
  const metadata = '{"name":"Recovered release","artist":"Artist"}';
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bits = Buffer.concat([
    Buffer.from([1, 85, 18, 32]),
    createHash("sha256").update(metadata).digest(),
  ]).reduce((result, byte) => result + byte.toString(2).padStart(8, "0"), "");
  const cid =
    "b" +
    bits
      .match(/.{1,5}/g)
      .map((bitGroup) => alphabet[parseInt(bitGroup.padEnd(5, "0"), 2)])
      .join("");
  const audioCid =
    "bafybeigdof5l5cmevvvqhgwmbb24dg3irx3u7az75le2j742djef3gt7ri";
  const request = (kind, id, range) =>
    GET(
      new Request("http://localhost/api/ipfs/" + kind + "/" + id, {
        headers: range ? { range } : {},
      }),
      { params: Promise.resolve({ kind, cid: id }) },
    );
  try {
    let corrupted = false;
    global.fetch = async (url, options) => {
      assert.equal(options.redirect, "error");
      const host = new URL(url).hostname;
      if (host === "gateway.pinata.cloud")
        return new Response("Rate limited", { status: 429 });
      if (host === "ipfs.io")
        return new Response("<html>Gateway error</html>", {
          headers: { "content-type": "text/html" },
        });

      assert.equal(host, "ipfs.filebase.io");
      if (url.endsWith(audioCid)) {
        assert.equal(options.headers.get("range"), "bytes=0-3");
        return new Response(new Uint8Array([73, 68, 51, 4]), {
          status: 206,
          headers: {
            "content-type": "audio/mpeg",
            "content-range": "bytes 0-3/200",
            "content-length": "4",
            "set-cookie": "unsafe=1",
          },
        });
      }
      return new Response(corrupted ? '{"name":"Changed"}' : metadata, {
        headers: { "content-type": "application/json" },
      });
    };
    assert.equal(
      ipfsAsset("ipfs://" + cid, "metadata"),
      "/api/ipfs/metadata/" + cid,
    );
    assert.equal(
      ipfsAsset("https://example.com/ipfs/" + cid, "metadata"),
      "/api/ipfs/metadata/" + cid,
    );
    assert.equal(ipfsAsset("ipfs://" + cid + "/path", "metadata"), "");
    assert.equal(
      (await request("metadata", "https://localhost/private")).status,
      400,
    );
    assert.equal(
      (await request("audio", audioCid, "bytes=0-3,4-8")).status,
      404,
    );
    const recovered = await request("metadata", cid);
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), {
      ...JSON.parse(metadata),
      legacy_audio: false,
    });
    assert.equal((await request("audio", audioCid, "bytes=0-3")).status, 404);
    const audio = await ipfsResponse(
      audioCid,
      "audio",
      "bytes=0-3",
      new AbortController().signal,
    );
    assert.equal(audio.status, 206);
    assert.equal(audio.headers.get("content-range"), "bytes 0-3/200");
    assert.equal(audio.headers.get("accept-ranges"), "bytes");
    assert.equal(audio.headers.get("set-cookie"), null);
    assert.deepEqual(
      new Uint8Array(await audio.arrayBuffer()),
      new Uint8Array([73, 68, 51, 4]),
    );
    corrupted = true;
    const failure = await request("metadata", cid);
    assert.equal(failure.status, 502);
    assert.equal(failure.headers.get("cache-control"), "no-store");
  } finally {
    global.fetch = originalFetch;
    if (originalGateway === undefined) delete process.env.IPFS_GATEWAY_URL;
    else process.env.IPFS_GATEWAY_URL = originalGateway;
  }
});
