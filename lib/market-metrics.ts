import { zeroAddress } from "viem";
import type { IndexedEvent } from "./market-index";

export const marketPeriods = ["24H", "7D", "30D", "All"] as const;
export type Period = (typeof marketPeriods)[number];
type Candle = {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  sales: number;
};
type Floor = { time: number; price: string | null };

export function marketMetrics(
  events: IndexedEvent[],
  period: Period,
  now: number,
  escrow: string[],
) {
  const range = { "24H": 86400, "7D": 604800, "30D": 2592000, All: 0 }[period];
  const start = range ? now - range : (events[0]?.timestamp ?? now);
  const interval =
    period === "24H"
      ? 3600
      : period === "7D"
        ? 21600
        : period === "30D"
          ? 86400
          : Math.max(86400, Math.ceil((now - start) / 100 / 86400) * 86400);
  const holdings = new Map<string, string>();
  const listed = new Map<string, bigint>();
  const asks = new Map<bigint, number>();
  const candles = new Map<number, Candle>();
  const floors: Floor[] = [];
  let floor: bigint | undefined;
  let latest: string | null = null;
  let volume = 0n,
    periodVolume = 0n,
    sales = 0,
    periodSales = 0;
  let openingFloor = false;

  function captureFloor(time: number, price?: bigint) {
    const value = price === undefined ? null : String(price);
    if (floors.at(-1)?.time === time)
      floors[floors.length - 1] = { time, price: value };
    else if (floors.at(-1)?.price !== value)
      floors.push({ time, price: value });
  }

  for (const row of events) {
    if (!openingFloor && row.timestamp >= start) {
      captureFloor(start, floor);
      openingFloor = true;
    }
    if (row.event === "Transfer" && row.token && row.wallet_b) {
      if (row.wallet_b === zeroAddress) holdings.delete(row.token);
      else holdings.set(row.token, row.wallet_b);
    }
    if (
      (row.event === "Listed" ||
        row.event === "Sold" ||
        row.event === "ListingCancelled") &&
      row.token
    ) {
      const old = listed.get(row.token);
      if (old !== undefined) {
        const count = asks.get(old)! - 1;
        if (count > 0) asks.set(old, count);
        else asks.delete(old);
        listed.delete(row.token);
      }
      if (row.event === "Listed" && row.value) {
        const price = BigInt(row.value);
        listed.set(row.token, price);
        asks.set(price, (asks.get(price) ?? 0) + 1);
        if (floor === undefined || price < floor) floor = price;
      }
      if (floor !== undefined && !asks.has(floor)) {
        floor = undefined;
        for (const price of asks.keys()) {
          if (floor === undefined || price < floor) floor = price;
        }
      }
      if (row.timestamp >= start) captureFloor(row.timestamp, floor);
    }
    if (row.event !== "Sold" || !row.value) continue;
    const paid = BigInt(row.value);
    latest = row.value;
    volume += paid;
    sales++;
    if (row.timestamp < start) continue;
    periodVolume += paid;
    periodSales++;
    const time = Math.floor(row.timestamp / interval) * interval;
    const candle = candles.get(time);
    if (!candle) {
      candles.set(time, {
        time,
        open: row.value,
        high: row.value,
        low: row.value,
        close: row.value,
        volume: row.value,
        sales: 1,
      });
      continue;
    }
    if (paid > BigInt(candle.high)) candle.high = row.value;
    if (paid < BigInt(candle.low)) candle.low = row.value;
    candle.close = row.value;
    candle.volume = String(BigInt(candle.volume) + paid);
    candle.sales++;
  }
  if (!openingFloor) captureFloor(start, floor);
  if (now > start)
    floors.push({
      time: now,
      price: floor === undefined ? null : String(floor),
    });
  const holderCount = new Set(
    [...holdings.values()].filter((wallet) => !escrow.includes(wallet)),
  ).size;

  return {
    start,
    end: now,
    interval,
    latest,
    floor: floor === undefined ? null : String(floor),
    sales,
    periodSales,
    volume: String(volume),
    periodVolume: String(periodVolume),
    listed: listed.size,
    supply: holdings.size,
    holders: holderCount,
    candles: [...candles.values()],
    floors,
  };
}

export type MarketMetrics = ReturnType<typeof marketMetrics>;
