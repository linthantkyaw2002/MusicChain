import { isAddress } from "viem";
import {
  configuredDeployment,
  indexedEvents,
  syncHistory,
} from "../../../lib/market-index";
import {
  historyChain,
  chain,
  json,
  requireOrigin,
  sameWallet,
  ServiceError,
  serviceFailure,
  smallJson,
  tokenId,
} from "../../../lib/server-chain";
import {
  activeViewer,
  bootstrapTrades,
  offerVisible,
  offersFromEvents,
  rememberOffer,
} from "../../../lib/trade-visibility";
import { signedWallet, walletSession } from "../../../lib/wallet-session";
import { tokenOwner } from "../../../lib/playback-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { address, settings } = await walletSession(request);
    const s = configuredDeployment(settings);
    const client = await historyChain();
    const cutover = await bootstrapTrades(client, s.trade);
    const progress = await syncHistory(client, s);
    const { offers } = offersFromEvents(indexedEvents(s), s.trade, cutover);
    const viewer = activeViewer(request.url, address);
    return json({
      offers: [...offers.values()]
        .reverse()
        .filter((offer) => offerVisible(offer, viewer)),
      verified: !!viewer,
      ...progress,
      now: Math.floor(Date.now() / 1000),
    });
  } catch (error) {
    return serviceFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireOrigin(request);
    const { address, settings } = await signedWallet(request);
    const { wallet, mode, offered, requested, taker, expiresAt } =
      await smallJson(request);
    if (typeof wallet !== "string" || !sameWallet(wallet, address))
      throw new ServiceError("Verify the active wallet.", 403);
    const s = configuredDeployment(settings);
    const client = await chain();
    await bootstrapTrades(client, s.trade);
    if (mode !== "public" && mode !== "private")
      throw new ServiceError("Choose a trading mode.", 400);
    const first = tokenId(offered),
      second = tokenId(requested),
      expiry = tokenId(expiresAt);
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (
      typeof taker !== "string" ||
      !isAddress(taker) ||
      sameWallet(taker, address) ||
      first === second ||
      expiry <= now ||
      expiry > now + 90000n
    ) {
      throw new ServiceError("Invalid trade details.", 400);
    }
    const [owner, recipient] = await Promise.all([
      tokenOwner(client, s.nft, first),
      tokenOwner(client, s.nft, second),
    ]);
    if (!sameWallet(owner, address) || !sameWallet(recipient, taker))
      throw new ServiceError(
        "An edition changed owners. Refresh the selection.",
        409,
      );
    rememberOffer(
      s.trade,
      {
        maker: address,
        taker,
        offered: String(first),
        requested: String(second),
        expiresAt: String(expiry),
      },
      mode,
    );
    return json({ prepared: true });
  } catch (error) {
    return serviceFailure(error);
  }
}
