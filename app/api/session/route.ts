import {
  clearWallet,
  newChallenge,
  verifyWallet,
  walletSession,
} from "../../../lib/wallet-session";
import { json, serviceFailure, smallJson } from "../../../lib/server-chain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return json({ address: (await walletSession(request)).address ?? null });
  } catch (error) {
    return serviceFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const data = await smallJson(request);
    return await ("signature" in data
      ? verifyWallet(request, data.nonce, data.signature)
      : newChallenge(request, data.address));
  } catch (error) {
    return serviceFailure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    return clearWallet(request);
  } catch (error) {
    return serviceFailure(error);
  }
}
