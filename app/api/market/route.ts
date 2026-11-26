import type { Address } from "viem";
import {
  configuredDeployment,
  indexedEvents,
  syncHistory,
} from "../../../lib/market-index";
import {
  marketMetrics,
  marketPeriods,
  type Period,
} from "../../../lib/market-metrics";
import {
  historyChain,
  json,
  sameWallet,
  ServiceError,
  serviceFailure,
} from "../../../lib/server-chain";
import {
  activeViewer,
  bootstrapTrades,
  offerVisible,
  offersFromEvents,
} from "../../../lib/trade-visibility";
import { walletSession } from "../../../lib/wallet-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const period = (url.searchParams.get("period") ?? "7D") as Period;
    const page = Number(url.searchParams.get("page") ?? "1");
    if (
      !marketPeriods.includes(period) ||
      !Number.isSafeInteger(page) ||
      page < 1
    )
      throw new ServiceError("Invalid market history selection.", 400);
    const { address, settings } = await walletSession(request);
    const s = configuredDeployment(settings);
    const client = await historyChain();
    const cutover = await bootstrapTrades(client, s.trade);
    const progress = await syncHistory(client, s);
    const events = indexedEvents(s);
    const { offers, transactions } = offersFromEvents(events, s.trade, cutover);
    const viewer = activeViewer(request.url, address) as Address | undefined;
    const mine = url.searchParams.get("mine") === "1";
    const history = events
      .filter((row) => {
        if (row.event === "OfferAuthorized") return false;
        const trades = transactions.get(row.tx);
        if (
          trades &&
          [...trades].some((trade) => !offerVisible(offers.get(trade), viewer))
        )
          return false;
        if (mine)
          return (
            sameWallet(viewer, row.wallet_a ?? undefined) ||
            sameWallet(viewer, row.wallet_b ?? undefined)
          );
        return true;
      })
      .reverse();
    const pageSize = 25;
    const head =
      progress.indexed >= Number(s.start)
        ? await client.getBlock({ blockNumber: BigInt(progress.indexed) })
        : undefined;
    const metrics = marketMetrics(
      events,
      period,
      Number(head?.timestamp ?? Math.floor(Date.now() / 1000)),
      [s.market, s.trade, ...(s.previousMarkets ?? [])].map((address) =>
        address.toLowerCase(),
      ),
    );
    return json({
      ...progress,
      metrics,
      total: history.length,
      sellerTokens: /^0x[0-9a-f]{40}$/i.test(
        url.searchParams.get("seller") ?? "",
      )
        ? [
            ...new Set(
              events
                .filter(
                  (row) =>
                    row.event === "Sold" &&
                    sameWallet(
                      row.wallet_a ?? undefined,
                      url.searchParams.get("seller") ?? undefined,
                    ),
                )
                .map((row) => row.token),
            ),
          ]
        : undefined,
      events: history.slice((page - 1) * pageSize, page * pageSize),
      pages: Math.max(1, Math.ceil(history.length / pageSize)),
    });
  } catch (error) {
    return serviceFailure(error);
  }
}
