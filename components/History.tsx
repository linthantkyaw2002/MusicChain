"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowUpRight } from "lucide-react";
import { formatEther, type Address } from "viem";
import { apiJson } from "../lib/browser-wallet";
import type { IndexedEvent } from "../lib/market-index";
import type { MarketMetrics, Period } from "../lib/market-metrics";

type MarketView = {
  metrics: MarketMetrics;
  events: IndexedEvent[];
  pages: number;
  total: number;
  indexed: number;
  confirmed: number;
};
const periods: Period[] = ["24H", "7D", "30D", "All"];
type Chart = "Sale price" | "Volume" | "Floor price";
const charts: Chart[] = ["Sale price", "Volume", "Floor price"];
const price = (value?: string | null) =>
  value == null ? "—" : formatEther(BigInt(value));
const shortPrice = (value: number) =>
  new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 }).format(
    value,
  );
const date = (time: number) => new Date(time * 1000).toLocaleString();
const labels: Record<string, string> = {
  Listed: "Listed",
  Sold: "Sale",
  ListingCancelled: "Listing cancelled",
  Transfer: "Transfer",
  ReleaseMinted: "Release minted",
  Offered: "Trade opened",
  OfferClosed: "Trade closed",
};

function ChartPanel({
  metrics,
  metric,
}: {
  metrics: MarketMetrics;
  metric: Chart;
}) {
  const [selected, setSelected] = useState<number>();
  const candles = metrics.candles;
  const points = metrics.floors;
  const volume = metric === "Volume";
  const floor = metric === "Floor price";
  const yValues = (
    floor
      ? points.map((point) => point.price).filter((value) => value !== null)
      : candles.flatMap((candle) =>
          volume ? [candle.volume] : [candle.low, candle.high],
        )
  ).map((value) => Number(price(value)));
  if (!yValues.length)
    return (
      <div className="chart-empty">
        <Activity size={28} />
        <p>
          {floor
            ? "No active listings in this period."
            : "No completed sales in this period."}
        </p>
      </div>
    );
  const high = yValues.reduce((highest, value) => Math.max(highest, value), 0);
  const low = volume
    ? 0
    : yValues.reduce((lowest, value) => Math.min(lowest, value), high);
  const padding = (high - low || high) * 0.12;
  const min = volume ? 0 : Math.max(0, low - padding);
  const max = high + padding;
  const plotHeight = 228;
  const plotWidth = 690;
  const left = 20,
    top = 18;
  const start = metrics.start,
    end = Math.max(start + 1, metrics.end);
  const x = (time: number) =>
    left +
    ((Math.max(start, Math.min(end, time)) - start) / (end - start)) *
      plotWidth;
  const y = (value: number) =>
    top + (1 - (value - min) / (max - min || 1)) * plotHeight;
  const width = Math.min(
    18,
    Math.max(3, (plotWidth * metrics.interval) / (end - start) / 2),
  );
  let path = "";
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const previous = points[i - 1];
    if (previous?.price != null) path += " H " + x(point.time);
    if (point.price != null)
      path +=
        previous?.price != null
          ? " V " + y(Number(price(point.price)))
          : ` M ${x(point.time)} ${y(Number(price(point.price)))}`;
  }
  const active = selected === undefined ? undefined : candles[selected];
  const activeFloor = selected === undefined ? undefined : points[selected];
  return (
    <div className="chart-surface">
      <svg viewBox="0 0 805 285" role="img" aria-label={metric + " in tBNB"}>
        <title>{metric} in tBNB</title>
        {[0, 1, 2, 3, 4].map((line) => {
          const value = max - ((max - min) * line) / 4;
          return (
            <g key={line}>
              <line
                x1={left}
                x2={left + plotWidth}
                y1={y(value)}
                y2={y(value)}
                className="chart-grid"
              />
              <text x={left + plotWidth + 9} y={y(value) + 4}>
                {shortPrice(value)}
              </text>
            </g>
          );
        })}
        {[0, 1, 2, 3].map((index) => {
          const time = start + ((end - start) * index) / 3;
          return (
            <text
              key={index}
              x={x(time)}
              y={top + plotHeight + 25}
              textAnchor={
                index === 0 ? "start" : index === 3 ? "end" : "middle"
              }
            >
              {end - start <= 86400
                ? new Date(time * 1000).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })
                : new Date(time * 1000).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
            </text>
          );
        })}
        {floor ? (
          <>
            <path className="chart-floor" d={path} />
            {points.map(
              (point, index) =>
                point.price !== null && (
                  <circle
                    key={point.time}
                    cx={x(point.time)}
                    cy={y(Number(price(point.price)))}
                    r={selected === index ? 6 : 3}
                    className="chart-point"
                    onPointerEnter={() => setSelected(index)}
                    onPointerLeave={() => setSelected(undefined)}
                  />
                ),
            )}
          </>
        ) : (
          candles.map((candle, index) => {
            const at = x(candle.time + metrics.interval / 2);
            const open = Number(price(candle.open)),
              close = Number(price(candle.close));
            const height = volume
              ? y(0) - y(Number(price(candle.volume)))
              : Math.max(2, Math.abs(y(open) - y(close)));
            return (
              <g
                key={candle.time}
                className={close < open ? "chart-down" : "chart-up"}
                onPointerEnter={() => setSelected(index)}
                onPointerLeave={() => setSelected(undefined)}
              >
                {!volume && (
                  <line
                    x1={at}
                    x2={at}
                    y1={y(Number(price(candle.low)))}
                    y2={y(Number(price(candle.high)))}
                  />
                )}
                <rect
                  x={at - width / 2}
                  y={
                    volume
                      ? y(Number(price(candle.volume)))
                      : Math.min(y(open), y(close))
                  }
                  width={width}
                  height={height}
                  rx="1"
                />
              </g>
            );
          })
        )}
      </svg>
      <p className="chart-caption">
        {floor && activeFloor
          ? date(activeFloor.time) + " · " + price(activeFloor.price) + " tBNB"
          : !floor && active
            ? date(active.time) +
              " · " +
              (volume
                ? price(active.volume) + " tBNB in " + active.sales + " sales"
                : "O " +
                  price(active.open) +
                  "  H " +
                  price(active.high) +
                  "  L " +
                  price(active.low) +
                  "  C " +
                  price(active.close))
            : floor
              ? "Lowest active asking price · gaps indicate no listings"
              : volume
                ? "Paid marketplace sales only · tBNB"
                : "Open, high, low and close · tBNB · empty intervals have no sales"}
      </p>
      <details>
        <summary>View chart data</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {(floor
                  ? ["Time", "Floor"]
                  : ["Time", "Open", "High", "Low", "Close", "Volume", "Sales"]
                ).map((name) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {floor
                ? points.map((point, i) => (
                    <tr key={point.time + ":" + i}>
                      <td>{date(point.time)}</td>
                      <td>{price(point.price)}</td>
                    </tr>
                  ))
                : candles.map((candle) => (
                    <tr key={candle.time}>
                      <td>{date(candle.time)}</td>
                      <td>{price(candle.open)}</td>
                      <td>{price(candle.high)}</td>
                      <td>{price(candle.low)}</td>
                      <td>{price(candle.close)}</td>
                      <td>{price(candle.volume)}</td>
                      <td>{candle.sales}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export default function History({
  wallet,
  deployment,
  verify,
  showAnalytics = true,
}: {
  wallet?: Address;
  deployment?: Address;
  verify?: () => Promise<unknown>;
  showAnalytics?: boolean;
}) {
  const [period, setPeriod] = useState<Period>("7D");
  const [metric, setMetric] = useState<Chart>("Sale price");
  const [page, setPage] = useState(1);
  const [mine, setMine] = useState(false);
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const q = useQuery({
    queryKey: ["market-history", deployment, wallet, period, page, mine],
    queryFn: () =>
      apiJson<MarketView>(
        "/api/market?" +
          new URLSearchParams({
            period,
            page: String(page),
            ...(wallet ? { wallet } : {}),
            ...(mine ? { mine: "1" } : {}),
          }),
      ),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && data.indexed < data.confirmed ? 2500 : 20000;
    },
  });
  async function toggleMine() {
    setError("");
    setVerifying(true);
    try {
      if (!mine) await verify?.();
      setPage(1);
      setMine(!mine);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Wallet verification failed.",
      );
    } finally {
      setVerifying(false);
    }
  }
  const view = q.data;
  const m = view?.metrics;
  return (
    <div className="market-history">
      {showAnalytics && (
        <section className="box product-panel" aria-label="Market analytics">
          <div className="panel-title">
            <div>
              <h2>Market history</h2>
              <p>
                Confirmed activity from the MusicChain contracts on BSC Testnet.
              </p>
            </div>
            <Activity size={24} />
          </div>
          {m && (
            <>
              <div className="market-stats">
                {[
                  [
                    "Latest sale",
                    price(m.latest),
                    m.latest === null ? "" : "tBNB",
                  ],
                  [
                    "Floor price",
                    price(m.floor),
                    m.floor === null ? "" : "tBNB",
                  ],
                  ["Volume · " + period, price(m.periodVolume), "tBNB"],
                  ["Completed sales", m.sales.toLocaleString(), ""],
                  ["Available editions", m.listed + " / " + m.supply, ""],
                  ["Unique holders", m.holders.toLocaleString(), ""],
                ].map(([name, value, unit]) => (
                  <div key={name}>
                    <small>{name}</small>
                    <strong>
                      {value} <span>{unit}</span>
                    </strong>
                  </div>
                ))}
              </div>
              <div className="chart-controls">
                <div
                  className="segmented"
                  role="group"
                  aria-label="Chart metric"
                >
                  {charts.map((name) => (
                    <button
                      key={name}
                      aria-pressed={metric === name}
                      onClick={() => setMetric(name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <div
                  className="segmented"
                  role="group"
                  aria-label="Chart period"
                >
                  {periods.map((name) => (
                    <button
                      key={name}
                      aria-pressed={period === name}
                      onClick={() => setPeriod(name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <ChartPanel key={period + metric} metrics={m} metric={metric} />
              <small>
                Available editions are active listings. Holder counts exclude
                marketplace and trade escrow.
              </small>
            </>
          )}
        </section>
      )}
      <section className="box product-panel">
        <div className="panel-title">
          <div>
            <h2>Transaction history</h2>
            <p>Sales, listings, mints, transfers and swaps since deployment.</p>
          </div>
          {wallet && (
            <button
              disabled={verifying}
              aria-pressed={mine}
              onClick={toggleMine}
            >
              My activity
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {q.isError && (
          <p role="alert">
            {q.error.message}{" "}
            <button onClick={() => void q.refetch()}>Retry</button>
          </p>
        )}
        {q.isPending && <p role="status">Reading indexed activity…</p>}
        {view && view.indexed < view.confirmed && (
          <p className="index-progress" role="status">
            Backfill in progress. Indexed through block{" "}
            {view.indexed.toLocaleString()} of {view.confirmed.toLocaleString()}
            . Figures update as blocks are indexed.
          </p>
        )}

        {view && (
          <div className="table-scroll">
            {view.events.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Edition</th>
                    <th>Sale price</th>
                    <th>Time</th>
                    <th>Transaction</th>
                  </tr>
                </thead>
                <tbody>
                  {view.events.map((event) => {
                    const status =
                      event.event === "OfferClosed"
                        ? JSON.parse(event.details).status
                        : undefined;
                    return (
                      <tr key={event.tx + ":" + event.position}>
                        <td>
                          {status === 2
                            ? "Swap settled"
                            : status === 3
                              ? "Trade cancelled"
                              : status === 4
                                ? "Trade rejected"
                                : labels[event.event] || event.event}
                        </td>
                        <td>{event.token ? "#" + event.token : "—"}</td>
                        <td>
                          {event.event === "Sold"
                            ? price(event.value) + " tBNB"
                            : "—"}
                        </td>
                        <td>{date(event.timestamp)}</td>
                        <td>
                          <a
                            href={"https://testnet.bscscan.com/tx/" + event.tx}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {event.tx.slice(0, 10)} <ArrowUpRight size={13} />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p>No matching events in the indexed history.</p>
            )}
          </div>
        )}
        {view && view.pages > 1 && (
          <div className="history-paging">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>
              Page {page} of {view.pages}
            </span>
            <button
              disabled={page >= view.pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
