import { createHash, randomBytes } from "node:crypto";
import { isAddress, isHex, verifyMessage, type Address } from "viem";
import { loadConfiguration } from "./config";
import { appOrigin, json, requireOrigin, ServiceError } from "./server-chain";
import { store, transaction } from "./store";

const cookie = "musicchain_wallet";
const challengeLifetime = 5 * 60_000;
const sessionLifetime = 30 * 60_000;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function scope(request: Request) {
  const { settings } = await loadConfiguration();
  if (!settings.nft)
    throw new ServiceError("Configure the Music NFT contract first.", 503);
  return {
    scope: appOrigin(request) + "|97|" + settings.nft.toLowerCase(),
    settings,
  };
}

function credential(request: Request) {
  const value = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)musicchain_wallet=([a-f0-9]{64})(?:;|$)/)?.[1];
  return value ? hash(value) : "";
}

function withCookie(
  response: Response,
  origin: string,
  value: string,
  maxAge: number,
) {
  response.headers.set(
    "Set-Cookie",
    [
      cookie + "=" + value,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      "Max-Age=" + maxAge,
      ...(origin.startsWith("https:") ? ["Secure"] : []),
    ].join("; "),
  );
  return response;
}

export async function walletSession(request: Request) {
  const { scope: binding, settings } = await scope(request);
  const key = credential(request);
  if (!key) return { address: undefined, settings };
  const row = store()
    .prepare(
      "SELECT address FROM wallet_sessions WHERE hash = ? AND scope = ? AND expires > ?",
    )
    .get(key, binding, Date.now());
  return { address: row?.address as Address | undefined, settings };
}

export async function signedWallet(request: Request) {
  const session = await walletSession(request);
  if (!session.address)
    throw new ServiceError("Verify your wallet to continue.", 401);
  return { ...session, address: session.address };
}

export async function newChallenge(request: Request, address: unknown) {
  const origin = requireOrigin(request);
  const { scope: binding, settings } = await scope(request);
  if (typeof address !== "string" || !isAddress(address))
    throw new ServiceError("A valid wallet address is required.", 400);
  const nonce = randomBytes(24).toString("hex");
  const expires = Date.now() + challengeLifetime;
  const message = [
    "Sign in to MusicChain for playback and private offers.",
    "Origin: " + origin,
    "Wallet: " + address,
    "Chain ID: 97",
    "Collection: " + settings.nft,
    "Nonce: " + nonce,
    "Expires: " + new Date(expires).toISOString(),
  ].join("\n");
  transaction((db) => {
    db.prepare("DELETE FROM wallet_challenges WHERE expires <= ?").run(
      Date.now(),
    );
    const count = db
      .prepare("SELECT count(*) AS total FROM wallet_challenges")
      .get()?.total;
    if (Number(count) >= 1024)
      throw new ServiceError(
        "Too many verification requests. Retry shortly.",
        429,
      );
    db.prepare("INSERT INTO wallet_challenges VALUES (?, ?, ?, ?, ?)").run(
      nonce,
      address,
      binding,
      message,
      expires,
    );
  });
  return json({ nonce, message });
}

export async function verifyWallet(
  request: Request,
  nonce: unknown,
  signature: unknown,
) {
  const origin = requireOrigin(request);
  const { scope: binding } = await scope(request);
  if (
    typeof nonce !== "string" ||
    typeof signature !== "string" ||
    signature.length !== 132 ||
    !isHex(signature)
  ) {
    throw new ServiceError("Invalid wallet signature request.", 400);
  }
  const db = store();
  const row = db
    .prepare(
      "SELECT address, message FROM wallet_challenges WHERE nonce = ? AND scope = ? AND expires > ?",
    )
    .get(nonce, binding, Date.now());
  if (
    !row ||
    !(await verifyMessage({
      address: row.address as Address,
      message: String(row.message),
      signature,
    }))
  ) {
    throw new ServiceError(
      "Request a fresh challenge and sign with the connected wallet.",
      401,
    );
  }
  const secret = randomBytes(32).toString("hex");
  transaction((database) => {
    const used = database
      .prepare("DELETE FROM wallet_challenges WHERE nonce = ? AND expires > ?")
      .run(nonce, Date.now());
    if (!used.changes)
      throw new ServiceError(
        "This challenge has already been used or expired.",
        401,
      );
    database
      .prepare("DELETE FROM wallet_sessions WHERE hash = ? OR expires <= ?")
      .run(credential(request), Date.now());
    database
      .prepare("INSERT INTO wallet_sessions VALUES (?, ?, ?, ?)")
      .run(
        hash(secret),
        row.address as string,
        binding,
        Date.now() + sessionLifetime,
      );
  });
  return withCookie(
    json({ address: row.address }),
    origin,
    secret,
    sessionLifetime / 1000,
  );
}

export function clearWallet(request: Request) {
  const origin = requireOrigin(request);
  store()
    .prepare("DELETE FROM wallet_sessions WHERE hash = ?")
    .run(credential(request));
  return withCookie(json({ cleared: true }), origin, "", 0);
}
