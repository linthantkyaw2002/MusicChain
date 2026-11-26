const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { readFileSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const { JsonRpcProvider, ContractFactory, id, parseEther } = require("ethers");

const rpc = "http://127.0.0.1:18546";
const port = 3197;
const room = mkdtempSync(join(tmpdir(), "musicchain-e2e-"));
const children = [];
const assets = new Map();
let closed = false;
function stop() {
  if (closed) return;
  closed = true;
  for (const child of children) child.kill();
  server.close();
  rmSync(room, { recursive: true, force: true });
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

function cid(bytes) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bits = Buffer.concat([
    Buffer.from([1, 85, 18, 32]),
    createHash("sha256").update(bytes).digest(),
  ]).reduce(
    (previous, byte) => previous + byte.toString(2).padStart(8, "0"),
    "",
  );
  return (
    "b" +
    bits
      .match(/.{1,5}/g)
      .map((group) => alphabet[parseInt(group.padEnd(5, "0"), 2)])
      .join("")
  );
}
function save(bytes, type) {
  const key = cid(bytes);
  assets.set(key, { bytes, type });
  return key;
}
const server = createServer(async (req, res) => {
  try {
    if (req.url === "/fixture") {
      res.setHeader("Content-Type", "application/json");
      return res.end(readFileSync(join(room, "fixture.json")));
    }
    if (
      req.method === "POST" &&
      req.url === "/pin" &&
      req.headers.authorization === "Bearer e2e-pinata"
    ) {
      const request = new Request("http://127.0.0.1/pin", {
        method: "POST",
        headers: req.headers,
        body: req,
        duplex: "half",
      });
      const data = await request.formData();
      const file = data.get("file");
      if (!(file instanceof File)) throw Error("Missing pinned file.");
      const key = save(Buffer.from(await file.arrayBuffer()), file.type);
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ data: { cid: key } }));
    }
    const file = assets.get(req.url.split("/").at(-1));
    if (file) {
      res.setHeader("Content-Type", file.type);
      res.setHeader("Content-Length", file.bytes.length);
      return res.end(file.bytes);
    }
    res.writeHead(404).end();
  } catch {
    res.writeHead(500).end();
  }
}).listen(18547, "127.0.0.1");

function child(args, env, silent = false) {
  const processChild = spawn(process.execPath, args, {
    env: { ...process.env, ...env },
    stdio: silent ? "ignore" : "inherit",
  });
  children.push(processChild);
  processChild.on("exit", (code) => {
    if (!closed) {
      console.error("An E2E service stopped with status", code);
      stop();
      process.exitCode = 1;
    }
  });
}

async function run() {
  child(
    [
      "node_modules/hardhat/internal/cli/cli.js",
      "node",
      "--hostname",
      "127.0.0.1",
      "--port",
      "18546",
    ],
    { MUSICCHAIN_E2E_CHAIN: "1" },
    true,
  );
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "eth_chainId",
          params: [],
        }),
      });
      if ((await response.json()).result === "0x61") break;
    } catch {}
    if (attempt === 80) throw Error("Chain 97 E2E RPC did not start.");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const provider = new JsonRpcProvider(rpc);
  const artist = await provider.getSigner(0);
  const a = await provider.getSigner(1);
  const b = await provider.getSigner(2);
  async function deploy(name, ...args) {
    const artifact = require(
      "../../contracts/artifacts/contracts/contracts/" +
        name +
        ".sol/" +
        name +
        ".json",
    );
    const contract = await new ContractFactory(
      artifact.abi,
      artifact.bytecode,
      artist,
    ).deploy(...args);
    await contract.waitForDeployment();
    return contract;
  }
  const nft = await deploy("MusicNFT", 10);
  const previousMarket = await deploy("MusicMarketplace", nft.target);
  const market = await deploy("MusicMarketplace", nft.target);
  const trade = await deploy("MusicTrade", nft.target);
  const deployment = (await nft.deploymentTransaction().wait()).blockNumber;
  const audio = save(
    readFileSync("public/demo/ocean-lights.mp3"),
    "audio/mpeg",
  );
  const image = save(
    readFileSync("public/demo/ocean-lights.jpg"),
    "image/jpeg",
  );
  const metadata = save(
    Buffer.from(
      JSON.stringify({
        name: "Archive Pressing",
        artist: "Fixture Artist",
        genre: "Ambient",
        image: "ipfs://" + image,
        animation_url: "ipfs://" + audio,
      }),
    ),
    "application/json",
  );
  await (await nft.mintRelease("ipfs://" + metadata, id("fixture"), 2)).wait();
  await (await nft.approve(previousMarket.target, 1)).wait();
  await (await previousMarket.list(1, parseEther("0.01"))).wait();
  await (
    await previousMarket.connect(a).buy(1, { value: parseEther("0.01") })
  ).wait();
  await (await nft.connect(a).approve(previousMarket.target, 1)).wait();
  await (await previousMarket.connect(a).list(1, parseEther("0.04"))).wait();
  await (await nft.approve(previousMarket.target, 2)).wait();
  await (await previousMarket.list(2, parseEther("0.05"))).wait();
  // Wagmi batches dashboard reads through the chain's standard Multicall3 address.
  const { multicall3Bytecode } = require(
    join(dirname(require.resolve("viem")), "constants/contracts.js"),
  );
  const multicall = await (
    await artist.sendTransaction({ data: multicall3Bytecode })
  ).wait();
  const multicallCode = await provider.getCode(multicall.contractAddress);
  await provider.send("hardhat_setCode", [
    require("viem/chains").bscTestnet.contracts.multicall3.address,
    multicallCode,
  ]);
  await provider.send("hardhat_mine", ["0x10"]);
  provider.destroy();

  writeFileSync(
    join(room, "fixture.json"),
    JSON.stringify({
      legacyAudio: "ipfs://" + audio,
      admin: artist.address,
      a: a.address,
      b: b.address,
      nft: nft.target,
      market: market.target,
      previousMarket: previousMarket.target,
      trade: trade.target,
    }),
  );
  child(
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      NODE_OPTIONS: "--require=" + join(__dirname, "gateway.cjs"),
      MUSICCHAIN_LOCAL_SETUP: "1",
      MUSICCHAIN_DATA_DIR: room,
      MUSICCHAIN_LEGACY_OFFER_COUNT: "0",
      MUSICCHAIN_AUDIO_KEY: "a".repeat(64),
      IPFS_GATEWAY_URL: "",
      ADMIN_WALLET_ADDRESS: artist.address,
      NFT_CONTRACT_ADDRESS: nft.target,
      MARKETPLACE_CONTRACT_ADDRESS: market.target,
      MUSICCHAIN_PREVIOUS_MARKETS: previousMarket.target,
      TRADE_CONTRACT_ADDRESS: trade.target,
      DEPLOYMENT_BLOCK: String(deployment),
      PINATA_JWT: "e2e-pinata",
      BSC_TESTNET_RPC_URL: rpc,
    },
  );
}

run().catch((error) => {
  console.error(error);
  stop();
  process.exitCode = 1;
});
