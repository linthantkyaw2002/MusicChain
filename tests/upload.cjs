const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const { test } = require("node:test");
const { privateKeyToAccount, generatePrivateKey } = require("viem/accounts");
const { keccak256, toBytes, toHex } = require("viem");

require.extensions[".ts"] = (module, path) => {
  const source = fs.readFileSync(path, "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  module._compile(js.outputText, path);
};
const { decryptAudio, storedAudio } = require("../lib/protected-audio.ts");
const { mp3Preview } = require("../lib/mp3-preview.ts");
const { GET, POST } = require("../app/api/upload/route.ts");
const { personalUse, declaration, maxRequest } = require("../lib/release.ts");
test("A publisher signature admits one validated upload with verifiable terms", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };
  const cwd = process.cwd();
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "musicchain-upload-"));
  const pinned = [];
  const cids = [
    "bafkreiffxmiow264swbd7lvwpvsulmr6b6nlix6j5qy6xjjmcpp276fn44",
    "bafkreiaithgyk352tmjrauatke4m3b6f4urc6cqgk64uomeqdgenlsv5xm",
    "bafkreibl5h7mshbmpzfub7w3buv7chna637eu4chsrxdxvesu43x47dbkq",
    "bafkreibk6xmguw5xa2y6yyjfpnz52wdmn7wjr37gg5drbgpliyfq3c7v5q",
  ];
  let authorized = true;
  try {
    process.chdir(workdir);
    process.env.MUSICCHAIN_LOCAL_SETUP = "1";
    process.env.PINATA_JWT = "mock-pinata-token";
    process.env.NFT_CONTRACT_ADDRESS = account.address;
    process.env.BSC_TESTNET_RPC_URL = "http://local-rpc.invalid";
    global.fetch = async (url, init) => {
      if (String(url).includes("pinata.cloud")) {
        assert.equal(init.headers.Authorization, "Bearer mock-pinata-token");
        assert.equal(init.body.get("network"), "public");
        pinned.push(init.body.get("file"));
        return Response.json({ data: { cid: cids[pinned.length - 1] } });
      }
      const request =
        url instanceof Request ? await url.json() : JSON.parse(init.body);
      const selectors = require("viem").toFunctionSelector;
      let result;
      if (request.method === "eth_chainId") result = "0x61";
      else {
        assert.equal(request.method, "eth_call");
        const data = request.params[0].data;
        if (data.startsWith(selectors("PUBLISHER_ROLE()")))
          result = keccak256(toBytes("PUBLISHER_ROLE"));
        else if (data.startsWith(selectors("hasRole(bytes32,address)")))
          result = toHex(authorized ? 1 : 0, { size: 32 });
        else if (data.startsWith(selectors("maxEditions()")))
          result = toHex(10, { size: 32 });
        else throw Error("Unrecognized selector");
      }
      return Response.json({ id: request.id, jsonrpc: "2.0", result });
    };
    const localHost = "127.0.0.1:3000";
    const localOrigin = "http://" + localHost;
    const internalUrl = "http://localhost:3000/api/upload";
    async function credentials(host = localHost) {
      const challenge = await GET(
        new Request(internalUrl + "?address=" + account.address, {
          headers: { host },
        }),
      );
      const c = await challenge.json();
      assert.equal(challenge.status, 200, JSON.stringify(c));
      assert.ok(c.message.split("\n").includes("Origin: http://" + host));
      return {
        "x-upload-nonce": c.nonce,
        "x-wallet-signature": await account.signMessage({ message: c.message }),
      };
    }
    const form = new FormData();
    for (const [k, v] of Object.entries({
      title: "Midnight Drive",
      artist: "MusicChain Studio",
      description: "Test",
      genre: "Electronic",
      date: "2026-11-26",
      price: "0.01",
      editions: "2",
      declaration: "yes",
    }))
      form.set(k, v);
    form.set(
      "audio",
      new File(
        [fs.readFileSync(path.join(cwd, "public/demo/midnight-drive.mp3"))],
        "music.mp3",
        { type: "application/octet-stream" },
      ),
    );
    form.set(
      "cover",
      new File(
        [fs.readFileSync(path.join(cwd, "public/demo/midnight-drive.jpg"))],
        "art.jpg",
        {
          type: "image/jpeg",
        },
      ),
    );
    function submit(headers, length) {
      const request = new Request(internalUrl, {
        method: "POST",
        body: form,
        headers: { host: localHost, origin: localOrigin, ...headers },
      });
      if (length) request.headers.set("content-length", String(length));
      return POST(request);
    }
    const headers = await credentials();
    const otherOrigin = "http://localhost:3000";
    assert.equal(
      (await submit({ ...headers, origin: otherOrigin })).status,
      403,
    );
    assert.equal(
      (await submit({ ...headers, host: "untrusted.example" })).status,
      403,
    );
    const alias = await credentials("localhost:3000");
    assert.equal((await submit(alias)).status, 401);
    const response = await submit(headers);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(pinned.length, 4);
    assert.equal(pinned[0].type, "audio/mpeg");
    const original = fs.readFileSync(
      path.join(cwd, "public/demo/midnight-drive.mp3"),
    );
    assert.deepEqual(
      Buffer.from(await pinned[0].arrayBuffer()),
      mp3Preview(original),
    );
    assert.equal(pinned[2].type, "application/octet-stream");
    const sealed = Buffer.from(await pinned[2].arrayBuffer());
    assert.equal(sealed.length, original.length + 28);
    assert.notDeepEqual(sealed.subarray(28), original);
    const asset = storedAudio(account.address, body.uri);
    assert.equal(asset.encrypted_cid, cids[2]);
    assert.deepEqual(decryptAudio(sealed, account.address, asset), original);
    sealed[30] ^= 1;
    assert.throws(() => decryptAudio(sealed, account.address, asset));
    const metadata = JSON.parse(await pinned[3].text());
    assert.equal(metadata.animation_url, "ipfs://" + cids[0]);
    assert.equal(metadata.preview_url, metadata.animation_url);
    assert.equal(metadata.audio_access, "owner");
    assert.ok(!JSON.stringify({ body, metadata }).includes(cids[2]));
    assert.ok(!JSON.stringify({ body, metadata }).includes(asset.wrapped_key));
    assert.equal(
      fs.statSync(path.join(workdir, ".musicchain/audio-master.key")).mode &
        0o777,
      0o600,
    );
    assert.equal(metadata.image, "ipfs://" + cids[1]);
    assert.equal(metadata.terms, personalUse + "\n" + declaration);
    assert.equal(body.termsHash, keccak256(toBytes(metadata.terms)));
    assert.equal((await submit(headers)).status, 401);
    authorized = false;
    assert.equal((await submit(await credentials())).status, 403);
    authorized = true;
    assert.equal(
      (await submit(await credentials(), maxRequest + 1)).status,
      413,
    );
    const originalDescription = form.get("description");
    form.set("description", "a".repeat(maxRequest));
    assert.equal((await submit(await credentials())).status, 413);
    form.set("description", originalDescription);
    form.set("editions", "11");
    assert.equal((await submit(await credentials())).status, 400);
    assert.equal(pinned.length, 4);
    form.set("editions", "2");
    form.set(
      "audio",
      new File([Buffer.from("ID3" + "x".repeat(30))], "spoof.mp3", {
        type: "audio/mpeg",
      }),
    );
    assert.equal((await submit(await credentials())).status, 400);
    assert.equal(pinned.length, 4);

    // Exercise the complete upload route close to both production file limits.
    for (const cid of cids.slice(0, 4))
      cids.push(cid.slice(0, -1) + (cid.endsWith("a") ? "b" : "a"));
    const frame = Buffer.alloc(417);
    frame.set([255, 251, 144, 100]);
    const large = Buffer.alloc(
      Math.floor((12 * 1024 * 1024) / frame.length) * frame.length,
    );
    for (let offset = 0; offset < large.length; offset += frame.length)
      frame.copy(large, offset);
    form.set("audio", new File([large], "large.mp3", { type: "audio/mpeg" }));
    const largeCover = Buffer.alloc(3 * 1024 * 1024);
    largeCover.set([255, 216, 255]);
    form.set(
      "cover",
      new File([largeCover], "large.jpg", { type: "image/jpeg" }),
    );
    const largeResult = await submit(await credentials());
    assert.equal(
      largeResult.status,
      200,
      JSON.stringify(await largeResult.clone().json()),
    );
    assert.equal(pinned[6].size, large.length + 28);
    assert.equal(pinned[5].size, largeCover.length);
    assert.ok(pinned[4].size < 500000);

    process.env.MUSICCHAIN_LOCAL_SETUP = "0";
    process.env.MUSICCHAIN_PUBLIC_ORIGIN = "https://music.example";
    const hosted = await GET(
      new Request("http://internal/api/upload?address=" + account.address),
    );
    assert.equal(hosted.status, 200);
    assert.match(
      (await hosted.json()).message,
      /Origin: https:\/\/music\.example/,
    );
    assert.equal(
      (await submit({ origin: "https://other.example" })).status,
      403,
    );
  } finally {
    process.chdir(cwd);
    fs.rmSync(workdir, { recursive: true, force: true });
    global.fetch = originalFetch;
    for (const key of [
      "PINATA_JWT",
      "NFT_CONTRACT_ADDRESS",
      "BSC_TESTNET_RPC_URL",
      "MUSICCHAIN_LOCAL_SETUP",
      "MUSICCHAIN_PUBLIC_ORIGIN",
    ]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  }
});
