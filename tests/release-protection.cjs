const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  module._compile(compiled, filename);
};

const session = require("../app/api/session/route.ts");
const audio = require("../app/api/audio/[kind]/[id]/route.ts");
const { mp3Preview } = require("../lib/mp3-preview.ts");
const { store } = require("../lib/store.ts");
const { listSelected } = require("../lib/bulk-listing.ts");
const { marketMetrics } = require("../lib/market-metrics.ts");
const { listingKey, resolveOffer } = require("../lib/offer-resolution.ts");
const {
  offersFromEvents,
  offerVisible,
  rememberOffer,
} = require("../lib/trade-visibility.ts");
const {
  allowPlayback,
  grantLoan,
  listLoans,
  revokeLoan,
} = require("../lib/playback-access.ts");
const { mp3Response } = require("../lib/audio-response.ts");

const admin = privateKeyToAccount(generatePrivateKey());
const a = privateKeyToAccount(generatePrivateKey());
const b = privateKeyToAccount(generatePrivateKey());
const nft = "0x" + "11".repeat(20);
const market = "0x" + "22".repeat(20);
const trade = "0x" + "33".repeat(20);
const origin = "http://127.0.0.1:3000";
const workdir = fs.mkdtempSync(
  path.join(os.tmpdir(), "musicchain-protection-"),
);
process.env.MUSICCHAIN_DATA_DIR = workdir;
process.env.MUSICCHAIN_LOCAL_SETUP = "1";
process.env.NFT_CONTRACT_ADDRESS = nft;
process.chdir(workdir);
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

function request(route, method, body, headers = {}) {
  return new Request(origin + route, {
    method,
    headers: {
      host: "127.0.0.1:3000",
      origin,
      "content-type": "application/json",
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("wallet sessions bind to origin, collection and signer, reject replay, and clear on signout", async () => {
  const challengeResponse = await session.POST(
    request("/api/session", "POST", { address: admin.address }),
  );
  assert.equal(challengeResponse.status, 200);
  const { nonce, message } = await challengeResponse.json();
  const signature = await admin.signMessage({ message });
  const wrong = await a.signMessage({ message });
  assert.equal(
    (
      await session.POST(
        request("/api/session", "POST", { nonce, signature: wrong }),
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await session.POST(
        request(
          "/api/session",
          "POST",
          { nonce, signature },
          { origin: "http://other.example" },
        ),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await session.POST(
        request(
          "/api/session",
          "POST",
          { nonce, signature },
          { host: "localhost:3000", origin: "http://localhost:3000" },
        ),
      )
    ).status,
    401,
  );
  const concurrent = await Promise.all([
    session.POST(request("/api/session", "POST", { nonce, signature })),
    session.POST(request("/api/session", "POST", { nonce, signature })),
  ]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 401]);
  const cookieHeader = concurrent.find((r) => r.ok).headers.get("set-cookie");
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Strict/);
  const cookie = cookieHeader.split(";")[0];
  assert.deepEqual(
    await (
      await session.GET(request("/api/session", "GET", null, { cookie }))
    ).json(),
    { address: admin.address },
  );
  const access = { params: Promise.resolve({ kind: "access", id: "1" }) };
  assert.equal(
    (await audio.GET(request("/api/audio/access/1", "GET"), access)).status,
    401,
  );
  assert.equal(
    (
      await audio.GET(
        request("/api/audio/access/1?wallet=" + a.address, "GET", null, {
          cookie,
        }),
        access,
      )
    ).status,
    403,
  );
  assert.equal(
    (await session.DELETE(request("/api/session", "DELETE", null, { cookie })))
      .status,
    200,
  );
  assert.deepEqual(
    await (
      await session.GET(request("/api/session", "GET", null, { cookie }))
    ).json(),
    { address: null },
  );
});

test("playback follows direct ownership, escrow and the uninterrupted loan ownership epoch", async () => {
  const s = { nft, market, trade, start: "1" };
  const hash = "0x" + "ab".repeat(32);
  let owner = admin.address;
  let block = 1n;
  let transfers = [];
  const client = {
    getBlock: async ({ blockNumber }) => ({
      number: blockNumber ?? block,
      hash,
    }),
    readContract: async ({ functionName }) =>
      functionName === "tokenCount" ? 1n : owner,
    getLogs: async () => transfers,
  };
  await allowPlayback(client, s, 1n, admin.address);
  await assert.rejects(allowPlayback(client, s, 1n, a.address), {
    status: 403,
  });
  await assert.rejects(grantLoan(client, s, 1n, a.address, b.address), {
    status: 403,
  });
  await grantLoan(client, s, 1n, admin.address, a.address);
  await allowPlayback(client, s, 1n, a.address);
  assert.equal((await listLoans(client, nft, a.address)).length, 1);
  assert.equal(Number(revokeLoan(nft, 1n, a.address, a.address)), 0);
  assert.equal(Number(revokeLoan(nft, 1n, admin.address, a.address)), 1);
  await assert.rejects(allowPlayback(client, s, 1n, a.address), {
    status: 403,
  });
  await grantLoan(client, s, 1n, admin.address, a.address);
  store()
    .prepare("UPDATE playback_loans SET expires = ?")
    .run(Date.now() - 100);
  await assert.rejects(allowPlayback(client, s, 1n, a.address), {
    status: 403,
  });
  await grantLoan(client, s, 1n, admin.address, a.address);
  block = 2n;
  transfers = [1];
  for (const escrow of [market, trade]) {
    owner = escrow;
    assert.deepEqual(await listLoans(client, nft, a.address), []);
    assert.deepEqual(await listLoans(client, nft, admin.address), []);
    await assert.rejects(allowPlayback(client, s, 1n, admin.address), {
      status: 403,
    });
    await assert.rejects(allowPlayback(client, s, 1n, a.address), {
      status: 403,
    });
  }
  owner = b.address;
  await assert.rejects(allowPlayback(client, s, 1n, admin.address), {
    status: 403,
  });
  await allowPlayback(client, s, 1n, b.address);
  owner = admin.address;
  assert.deepEqual(await listLoans(client, nft, a.address), []);
  await assert.rejects(allowPlayback(client, s, 1n, a.address), {
    status: 403,
  });
});

test("price offers follow the original listing and only a linked repricing can carry an acceptance forward", () => {
  const seller = a.address.toLowerCase();
  const buyer = b.address.toLowerCase();
  const original = {
    event: "Listed",
    tx: "0x01",
    position: 0,
    block: 1,
    wallet_a: seller,
    value: "300",
  };
  const cancel = {
    event: "ListingCancelled",
    tx: "0x02",
    position: 0,
    block: 2,
    wallet_a: seller,
  };
  const relist = { ...original, tx: "0x03", block: 3, value: "250" };
  const sold = {
    event: "Sold",
    tx: "0x04",
    position: 0,
    block: 4,
    wallet_b: buyer,
    value: "250",
  };
  const base = { listing: listingKey(original), seller, buyer, amount: "250" };
  const pending = { ...base, status: "pending" };
  const accepted = { ...base, status: "accepted" };
  const linked = { cancel_hash: cancel.tx };

  assert.equal(resolveOffer(pending, [original], {}, 0), undefined);
  assert.deepEqual(resolveOffer(pending, [original, cancel, relist], {}, 0), {
    outcome: "listing_cancelled",
    block: 2,
  });
  assert.deepEqual(resolveOffer(accepted, [original, cancel], {}, 0), {
    outcome: "listing_cancelled",
    block: 2,
  });
  assert.equal(
    resolveOffer(accepted, [original, cancel], linked, 0),
    undefined,
  );
  assert.equal(
    resolveOffer(accepted, [original, cancel, relist], linked, 0),
    undefined,
  );
  assert.deepEqual(
    resolveOffer(accepted, [original, cancel, relist, sold], linked, 0),
    {
      outcome: "filled",
      block: 4,
    },
  );
  assert.deepEqual(
    resolveOffer(
      accepted,
      [
        original,
        cancel,
        relist,
        { ...sold, wallet_b: admin.address.toLowerCase() },
      ],
      linked,
      0,
    ),
    {
      outcome: "sold",
      block: 4,
    },
  );
  assert.deepEqual(resolveOffer(pending, [original, sold], {}, 0), {
    outcome: "sold",
    block: 4,
  });
});

test("MP3 previews are independently playable frames, cap duration, and reject spoofed input", async () => {
  const original = fs.readFileSync(
    path.resolve(__dirname, "../public/demo/midnight-drive.mp3"),
  );
  const frameSize = 417;
  const atom = Buffer.alloc(frameSize);
  atom.set([0xff, 0xfb, 0x90, 0x64]); // 128 kbps, 44.1 kHz, MPEG-1 Layer III.
  const maximum = Buffer.alloc(
    Math.floor((12 * 1024 * 1024) / frameSize) * frameSize,
  );
  for (let i = 0; i < maximum.length; i += frameSize) atom.copy(maximum, i);
  assert.ok(mp3Preview(original).length < original.length / 3);
  assert.equal(
    mp3Preview(maximum).length,
    Math.floor(30 / (1152 / 44100)) * frameSize,
  );
  assert.equal(mp3Preview(Buffer.from("ID3" + "z".repeat(200))), undefined);
  assert.equal(mp3Preview(original.subarray(0, 12)), undefined);
  const response = mp3Response(original, "bytes=17-48", true);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(
    Buffer.from(await response.arrayBuffer()),
    original.subarray(17, 49),
  );
  assert.equal(mp3Response(original, "bytes=0-1,2-3", true).status, 416);
  assert.deepEqual(
    Buffer.from(await mp3Response(original, "bytes=-20", true).arrayBuffer()),
    original.subarray(-20),
  );
});

const event = (name, timestamp, data, row = {}) => ({
  event: name,
  block: 1,
  position: 1,
  timestamp,
  tx: "0x" + "ab".repeat(32),
  token: null,
  wallet_a: null,
  wallet_b: null,
  value: null,
  details: JSON.stringify(data),
  ...row,
});

test("trade intent is immutable and authenticated viewer scope hides restricted offers", () => {
  const payload = {
    maker: admin.address,
    taker: a.address,
    offered: "1",
    requested: "2",
    expiresAt: "5000",
  };
  rememberOffer(trade, payload, "public");
  const secret = { ...payload, offered: "3" };
  rememberOffer(trade, secret, "private");
  assert.throws(() => rememberOffer(trade, secret, "public"), { status: 409 });
  const events = [
    event("Offered", 1, { offerId: "1", ...payload }),
    event("Offered", 2, { offerId: "2", ...secret }),
    event("OfferClosed", 3, { offerId: "2", status: 2 }),
  ];
  const { offers, transactions } = offersFromEvents(events, trade, 0n);
  assert.equal(offerVisible(offers.get("1")), true);
  assert.equal(offerVisible(offers.get("2")), false);
  assert.equal(offerVisible(offers.get("2"), b.address), false);
  assert.equal(offerVisible(offers.get("2"), admin.address), true);
  assert.equal(offerVisible(offers.get("2"), a.address), true);
  assert.equal(offers.get("2").status, 2);
  assert.deepEqual([...transactions.values()][0], new Set(["1", "2"]));
});

test("financial series use exact paid-sale amounts and replay pre-window floor state", () => {
  const row = (type, time, id, amount = null, wallet = null) =>
    event(type, time, {}, { token: id, value: amount, wallet_b: wallet });
  const data = [
    row("Transfer", 3200, "1", null, admin.address.toLowerCase()),
    row("Transfer", 3250, "2", null, market),
    row("Listed", 3400, "1", "100"),
    row("Listed", 3600, "2", "300"),
    row("OfferClosed", 4400, "2", "9000000"),
    row("Sold", 4800, "1", "100"),
    row("ListingCancelled", 6400, "2"),
    row("Listed", 6700, "1", "120"),
    row("Sold", 6800, "1", "120"),
    row("Transfer", 6900, "1", null, a.address.toLowerCase()),
  ];
  const metrics = marketMetrics(data, "24H", 90400, [market, trade]);
  assert.equal(metrics.floors[0].price, "100");
  assert.equal(metrics.floors.find((item) => item.time === 4800).price, "300");
  assert.equal(metrics.floors.find((item) => item.time === 6400).price, null);
  assert.equal(metrics.floor, null);
  assert.equal(metrics.latest, "120");
  assert.equal(metrics.volume, "220");
  assert.equal(metrics.sales, 2);
  assert.equal(metrics.holders, 1);
  assert.equal(metrics.listed, 0);
  assert.deepEqual(
    metrics.candles.map(({ open, high, low, close, volume }) => [
      open,
      high,
      low,
      close,
      volume,
    ]),
    [["100", "120", "100", "120", "220"]],
  );
});

test("bulk listing continues past failed editions and retries only unresolved on-chain listings", async () => {
  const listed = new Set();
  const results = new Map();
  let first = true,
    active = true;
  const submitted = [];
  const ops = {
    active: () => active,
    prepare: async (id) =>
      listed.has(id) ? "listed" : id === 4n ? "moved" : "ready",
    approve: async (id) => {
      if (id === 2n && first) throw Error("User rejected");
      if (id === 5n) active = false;
    },
    list: async (id, amount) => {
      submitted.push([id, amount]);
      listed.add(id);
    },
    report: (id, row) => results.set(id, row.stage),
  };
  await listSelected([1n, 2n, 3n, 3n, 4n, 5n, 6n], 45n, ops);
  assert.deepEqual(
    [...results.values()],
    ["listed", "failed", "listed", "skipped", "approval"],
  );
  first = false;
  active = true;
  await listSelected([1n, 2n, 3n], 45n, ops);
  assert.deepEqual(submitted, [
    [1n, 45n],
    [3n, 45n],
    [2n, 45n],
  ]);
});

test("event backfill adapts to RPC limits, checkpoints 23,000 blocks, and rebuilds after a reorg", async () => {
  const { indexedEvents, syncHistory } = require("../lib/market-index.ts");
  const { encodeAbiParameters, encodeEventTopics } = require("viem");
  const { marketAbi } = require("../lib/abis.ts");
  const s = { nft, market, trade, start: "1" };
  let fork = false;
  let attempts = 0;
  const hash = (height) =>
    "0x" + (height + (fork ? 0x100000n : 0n)).toString(16).padStart(64, "0");
  const seller = admin.address;
  const logs = () => [
    {
      address: market,
      blockNumber: 5n,
      blockHash: hash(5n),
      logIndex: 0,
      transactionHash: hash(900n),
      topics: encodeEventTopics({
        abi: marketAbi,
        eventName: "Listed",
        args: { tokenId: 1n, seller },
      }),
      data: encodeAbiParameters([{ type: "uint256" }], [fork ? 200n : 100n]),
    },
  ];
  const client = {
    getBlockNumber: async () => 23012n,
    getBlock: async ({ blockNumber }) => ({
      hash: hash(blockNumber),
      timestamp: blockNumber + 100000n,
    }),
    getLogs: async ({ fromBlock, toBlock }) => {
      attempts++;
      if (toBlock - fromBlock > 1500n) throw Error("Provider range limit");
      return logs().filter(
        (log) => log.blockNumber >= fromBlock && log.blockNumber <= toBlock,
      );
    },
  };
  let progress = await syncHistory(client, s);
  if (progress.indexed < progress.confirmed)
    progress = await syncHistory(client, s);
  assert.deepEqual(progress, { indexed: 23000, confirmed: 23000 });
  assert.equal(indexedEvents(s)[0].value, "100");
  const before = attempts;
  await syncHistory(client, s);
  assert.equal(attempts, before);
  fork = true;
  progress = await syncHistory(client, s);
  if (progress.indexed < progress.confirmed)
    progress = await syncHistory(client, s);
  assert.equal(progress.indexed, 23000);
  assert.equal(indexedEvents(s).length, 1);
  assert.equal(indexedEvents(s)[0].value, "200");
});
