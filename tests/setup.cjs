const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");
const { keccak256, toBytes, toFunctionSelector, toHex } = require("viem");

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

const { GET, POST } = require("../app/api/setup/route.ts");
const { loadConfiguration } = require("../lib/config.ts");

test("Admin setup requires the configured wallet signature and preserves collector labels", async () => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "musicchain-setup-"));
  const cwd = process.cwd();
  const originalFetch = global.fetch;
  const address = (suffix) => "0x" + suffix.padStart(40, "0");
  const admin = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const wallets = {
    admin: admin.address,
    userA: address("2"),
    userB: address("3"),
  };
  const deployment = {
    nft: address("4"),
    market: address("5"),
    trade: address("6"),
    start: "150",
  };
  const host = "127.0.0.1:3000";
  const origin = "http://" + host;
  const token = "private-test-credential";
  const submit = (values, site = origin, requestHost = host) =>
    POST(
      new Request(origin + "/api/setup", {
        method: "POST",
        headers: {
          origin: site,
          host: requestHost,
          "content-type": "application/json",
        },
        body: JSON.stringify(values),
      }),
    );
  const challenge = (account) =>
    GET(
      new Request(origin + "/api/setup?admin=" + account.address, {
        headers: { host },
      }),
    );
  async function proof(target = admin, signer = target) {
    const response = await challenge(target);
    assert.equal(response.status, 200);
    const { nonce, message } = await response.json();
    return { nonce, signature: await signer.signMessage({ message }) };
  }
  async function authorized(values = {}) {
    return submit({ ...values, admin: admin.address, ...(await proof()) });
  }
  try {
    process.chdir(workdir);
    process.env.DEMO_USER_A_ADDRESS = wallets.userA;
    process.env.DEMO_USER_B_ADDRESS = wallets.userB;
    delete process.env.MUSICCHAIN_LOCAL_SETUP;
    assert.equal((await submit(wallets)).status, 403);
    process.env.MUSICCHAIN_LOCAL_SETUP = "1";
    assert.equal((await submit(wallets, "http://other.test")).status, 403);
    assert.equal(
      (await submit(wallets, "http://other.test", "other.test")).status,
      403,
    );
    assert.equal((await submit(wallets)).status, 401);
    assert.equal(
      (await submit({ admin: admin.address, ...(await proof(admin, other)) }))
        .status,
      403,
    );
    assert.equal((await authorized({ nft: deployment.nft })).status, 400);

    const earlierOtherProof = await proof(other);
    const credentials = await proof();
    const saved = await submit({
      admin: admin.address,
      pinataJwt: token,
      userA: other.address,
      ...credentials,
    });
    assert.equal(saved.status, 200);
    const payload = await saved.json();
    assert.deepEqual(payload.settings, { ...wallets, start: "0" });
    assert.equal(payload.pinataConfigured, true);
    assert.equal(JSON.stringify(payload).includes(token), false);
    assert.equal(
      (await submit({ admin: admin.address, ...credentials })).status,
      401,
    );
    assert.equal((await challenge(other)).status, 403);
    assert.equal(
      (
        await submit({
          admin: other.address,
          pinataJwt: "overwrite",
          ...earlierOtherProof,
        })
      ).status,
      403,
    );
    const config = await loadConfiguration();
    assert.equal(config.pinataJwt, token);
    assert.equal(config.settings.userB, wallets.userB);
    assert.equal(fs.statSync(".musicchain/settings.json").mode & 0o777, 0o600);

    let connectedNft = wallets.admin;
    process.env.BSC_TESTNET_RPC_URL = "http://local-rpc.invalid";
    global.fetch = async (url, init) => {
      const request =
        url instanceof Request ? await url.json() : JSON.parse(init.body);
      let result;
      if (request.method === "eth_chainId") result = "0x61";
      else {
        assert.equal(request.method, "eth_call");
        const { data, to } = request.params[0];
        const selector = data.slice(0, 10);
        if (selector === toFunctionSelector("PUBLISHER_ROLE()")) {
          assert.equal(to, deployment.nft);
          result = keccak256(toBytes("PUBLISHER_ROLE"));
        } else if (
          selector === toFunctionSelector("hasRole(bytes32,address)")
        ) {
          assert.equal(data.slice(-40), wallets.admin.slice(2).toLowerCase());
          result = toHex(1, { size: 32 });
        } else if (selector === toFunctionSelector("nft()")) {
          result = "0x" + connectedNft.slice(2).padStart(64, "0");
        } else {
          assert.ok(
            ["totalSales()", "offerCount()"].some(
              (signature) => selector === toFunctionSelector(signature),
            ),
          );
          result = toHex(0, { size: 32 });
        }
      }
      return Response.json({ id: request.id, jsonrpc: "2.0", result });
    };

    assert.equal((await authorized(deployment)).status, 422);
    assert.equal((await loadConfiguration()).settings.nft, undefined);
    connectedNft = deployment.nft;
    assert.equal((await authorized(deployment)).status, 200);
    const active = await loadConfiguration();
    assert.deepEqual(active.settings, { ...wallets, ...deployment });
    assert.equal(active.pinataJwt, token);
    assert.equal((await authorized()).status, 409);
  } finally {
    global.fetch = originalFetch;
    process.chdir(cwd);
    fs.rmSync(workdir, { recursive: true, force: true });
  }
});
