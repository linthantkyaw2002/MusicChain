import { createPublicClient, http } from "viem";
import { bscTestnet } from "viem/chains";
import { localSetupEnabled } from "./config";

export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function json(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function serviceFailure(error: unknown) {
  return error instanceof ServiceError
    ? json({ error: error.message }, error.status)
    : json(
        {
          error:
            "MusicChain could not reach a required service. Retry shortly.",
        },
        502,
      );
}

export function appOrigin(request: Request) {
  if (process.env.MUSICCHAIN_LOCAL_SETUP === "1") {
    const host = request.headers.get("host");
    if (!localSetupEnabled(host))
      throw new ServiceError("Open MusicChain at its local address.", 403);
    return new URL("http://" + host).origin;
  }
  const configured = process.env.MUSICCHAIN_PUBLIC_ORIGIN;
  if (!configured) {
    throw new ServiceError("Configure the MusicChain HTTPS origin.", 503);
  }
  const url = new URL(configured);
  if (
    configured &&
    (url.protocol !== "https:" || url.href !== url.origin + "/")
  ) {
    throw new ServiceError(
      "MUSICCHAIN_PUBLIC_ORIGIN must be an HTTPS origin.",
      503,
    );
  }
  return url.origin;
}

export function requireOrigin(request: Request) {
  const origin = appOrigin(request);
  if (request.headers.get("origin") !== origin) {
    throw new ServiceError("Open MusicChain at its configured origin.", 403);
  }
  return origin;
}

export async function smallJson(
  request: Request,
): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (
    !reader ||
    !request.headers.get("content-type")?.startsWith("application/json")
  ) {
    throw new ServiceError("Expected a JSON request.", 400);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 8192) {
        await reader.cancel();
        throw new ServiceError("Request is too large.", 413);
      }
      chunks.push(value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
  }
  throw new ServiceError("Invalid JSON request.", 400);
}

const readRpc = "https://bsc-testnet-dataseed.bnbchain.org";
const historyRpc = "https://bsc-prebsc-dataseed.bnbchain.org";

export async function chain(url = process.env.BSC_TESTNET_RPC_URL || readRpc) {
  const client = createPublicClient({
    chain: bscTestnet,
    transport: http(url, {
      timeout: 12000,
      retryCount: 1,
    }),
  });
  if ((await client.getChainId()) !== 97)
    throw new ServiceError("The server RPC must point to BSC Testnet.", 503);
  return client;
}

export function historyChain() {
  const rpc = process.env.BSC_TESTNET_RPC_URL || readRpc;
  const host = new URL(rpc).hostname;
  const officialPublic =
    host === "bsc-testnet-dataseed.bnbchain.org" ||
    host === "bsc-testnet.bnbchain.org" ||
    /^data-seed-prebsc-[12]-s[123]\.bnbchain\.org$/.test(host);
  return chain(
    process.env.BSC_TESTNET_HISTORY_RPC_URL ||
      (officialPublic ? historyRpc : rpc),
  );
}

export function tokenId(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,77}$/.test(value) ||
    BigInt(value) >= 2n ** 256n
  ) {
    throw new ServiceError("Invalid token identifier.", 400);
  }
  return BigInt(value);
}

export const sameWallet = (a?: string, b?: string) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
