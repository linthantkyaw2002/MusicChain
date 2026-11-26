import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  zeroAddress,
  verifyMessage,
  isHex,
  type Address,
} from "viem";
import { bscTestnet } from "viem/chains";
import { nftAbi, marketAbi, tradeAbi } from "../../../lib/abis";
import {
  loadConfiguration,
  localSettingsPath,
  localSetupEnabled,
  type Settings,
} from "../../../lib/config";

const fail = (error: string, status: number) =>
  Response.json({ error }, { status });

const challenges = new Map<
  string,
  { admin: Address; message: string; origin: string; expires: number }
>();
let pendingSave = Promise.resolve();

export async function GET(request: Request) {
  const host = request.headers.get("host");
  if (!localSetupEnabled(host))
    return fail("Open the local app to configure the marketplace.", 403);
  const value = new URL(request.url).searchParams.get("admin");
  if (!value || !isAddress(value) || value === zeroAddress)
    return fail("Enter the Admin MetaMask address.", 400);
  const admin = getAddress(value);
  const { settings } = await loadConfiguration();
  if (settings.admin && !isAddressEqual(admin, settings.admin))
    return fail("Connect the configured Admin wallet to make changes.", 403);

  const now = Date.now();
  for (const [nonce, challenge] of challenges)
    if (challenge.expires <= now) challenges.delete(nonce);
  if (challenges.size >= 128)
    return fail("Too many pending requests. Try again in a few minutes.", 429);
  const nonce = randomUUID();
  const expires = now + 300_000;
  const origin = "http://" + host;
  const message = [
    "Authorize MusicChain Admin setup",
    "App: " + origin,
    "Wallet: " + admin,
    "Chain: BSC Testnet (97)",
    "Nonce: " + nonce,
    "Expires: " + new Date(expires).toISOString(),
  ].join("\n");
  challenges.set(nonce, { admin, message, origin, expires });
  return Response.json(
    { nonce, message },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const host = request.headers.get("host");
  if (
    !localSetupEnabled(host) ||
    request.headers.get("origin") !== "http://" + host
  ) {
    return fail(
      "Open MusicChain through the local app URL to edit setup.",
      403,
    );
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return fail("Expected setup form data.", 415);
  }

  const body = await request.text();
  if (body.length > 8192) return fail("Setup data is too large.", 413);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  } catch {
    return fail("Invalid setup data.", 400);
  }

  function address(key: string) {
    const value = typeof data[key] === "string" ? data[key].trim() : "";
    return isAddress(value) && value !== zeroAddress
      ? getAddress(value)
      : undefined;
  }
  const admin = address("admin");
  if (!admin) return fail("Enter the Admin MetaMask address.", 400);
  const nonce = typeof data.nonce === "string" ? data.nonce : "";
  const signature = typeof data.signature === "string" ? data.signature : "";
  const challenge = challenges.get(nonce);
  if (
    !challenge ||
    challenge.expires <= Date.now() ||
    challenge.origin !== request.headers.get("origin") ||
    !isAddressEqual(challenge.admin, admin) ||
    !isHex(signature)
  ) {
    return fail("Sign a fresh setup request with the Admin wallet.", 401);
  }
  challenges.delete(nonce);
  const verified = await verifyMessage({
    address: admin,
    message: challenge.message,
    signature,
  }).catch(() => false);
  if (!verified)
    return fail("The setup signature must come from the Admin wallet.", 403);

  const nft = address("nft");
  const market = address("market");
  const trade = address("trade");
  if (
    [data.nft, data.market, data.trade].some(Boolean) &&
    (!nft || !market || !trade || new Set([nft, market, trade]).size !== 3)
  ) {
    return fail("Enter three valid MusicChain contract addresses.", 400);
  }
  const start = data.start || "0";
  if (typeof start !== "string" || !/^\d{1,18}$/.test(start)) {
    return fail("Enter a valid deployment block.", 400);
  }
  const token = typeof data.pinataJwt === "string" ? data.pinataJwt.trim() : "";
  if (token.length > 4096 || /\s/.test(token)) {
    return fail("Paste the Pinata JWT as a single token.", 400);
  }

  const save = pendingSave.then(() =>
    saveSettings({ admin, nft, market, trade, start }, token),
  );
  pendingSave = save.then(
    () => undefined,
    () => undefined,
  );
  return save;
}

async function saveSettings(
  settings: Settings & { admin: Address },
  token: string,
) {
  const { admin, nft, market, trade } = settings;
  try {
    const current = await loadConfiguration();
    if (
      current.settings.admin &&
      !isAddressEqual(current.settings.admin, admin)
    ) {
      return fail("Connect the configured Admin wallet to make changes.", 403);
    }
    if (
      current.settings.nft &&
      current.settings.market &&
      current.settings.trade &&
      !(nft && market && trade)
    ) {
      return fail(
        "A deployment is already saved. Reload Setup to see its addresses.",
        409,
      );
    }
    settings.userA = current.settings.userA;
    settings.userB = current.settings.userB;
    if (
      nft &&
      market &&
      current.settings.nft &&
      isAddressEqual(nft, current.settings.nft)
    ) {
      settings.previousMarkets = [
        ...new Set(
          [
            ...(current.settings.previousMarkets ?? []),
            ...(current.settings.market ? [current.settings.market] : []),
          ].map((address) => getAddress(address)),
        ),
      ].filter((address) => !isAddressEqual(address, market));
    }
    const deploymentFields = ["admin", "nft", "market", "trade"] as const;
    const changed = deploymentFields.some(
      (field) =>
        current.settings[field]?.toLowerCase() !==
        settings[field]?.toLowerCase(),
    );
    const legacyNft = current.settings.admin ? undefined : current.settings.nft;
    if (legacyNft || (changed && nft && market && trade)) {
      try {
        const client = createPublicClient({
          chain: bscTestnet,
          transport: http(
            process.env.BSC_TESTNET_RPC_URL ||
              "https://bsc-testnet-dataseed.bnbchain.org",
            { timeout: 8000, retryCount: 0 },
          ),
        });
        if ((await client.getChainId()) !== 97) throw Error();
        async function hasPublisherRole(collection: Address) {
          const role = await client.readContract({
            address: collection,
            abi: nftAbi,
            functionName: "PUBLISHER_ROLE",
          });
          return client.readContract({
            address: collection,
            abi: nftAbi,
            functionName: "hasRole",
            args: [role, admin],
          });
        }
        if (legacyNft && !(await hasPublisherRole(legacyNft)))
          return fail(
            "Use the publisher wallet for the existing deployment.",
            403,
          );
        if (changed && nft && market && trade) {
          const [publisher, marketNft, tradeNft] = await Promise.all([
            hasPublisherRole(nft),
            client.readContract({
              address: market,
              abi: marketAbi,
              functionName: "nft",
            }),
            client.readContract({
              address: trade,
              abi: tradeAbi,
              functionName: "nft",
            }),
            client.readContract({
              address: market,
              abi: marketAbi,
              functionName: "totalSales",
            }),
            client.readContract({
              address: trade,
              abi: tradeAbi,
              functionName: "offerCount",
            }),
          ]);
          if (
            !publisher ||
            !isAddressEqual(nft, marketNft) ||
            !isAddressEqual(nft, tradeNft)
          )
            throw Error();
        }
      } catch {
        return fail(
          "Could not verify the contracts on BSC Testnet. Check that they belong to the same MusicChain deployment and that the Admin address has the publisher role.",
          422,
        );
      }
    }

    const path = localSettingsPath();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temp = path + "." + randomUUID();
    try {
      await writeFile(
        temp,
        JSON.stringify({
          settings,
          pinataJwt: token || current.savedPinataJwt,
        }),
        { mode: 0o600, flag: "wx" },
      );
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
    return Response.json({
      settings,
      pinataConfigured: !!(token || current.pinataJwt),
    });
  } catch {
    return fail(
      "MusicChain could not save the local settings. Check that the app directory is writable.",
      500,
    );
  }
}
