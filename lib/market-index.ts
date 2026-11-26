import { decodeEventLog, type Hash, type Log } from "viem";
import { marketAbi, nftAbi, tradeAbi } from "./abis";
import type { Settings } from "./config";
import { chain, ServiceError } from "./server-chain";
import { store, transaction } from "./store";

type Chain = Awaited<ReturnType<typeof chain>>;
type Deployment = Settings &
  Required<Pick<Settings, "nft" | "market" | "trade">>;
export type IndexedEvent = {
  block: number;
  position: number;
  timestamp: number;
  tx: Hash;
  event: string;
  token: string | null;
  wallet_a: string | null;
  wallet_b: string | null;
  value: string | null;
  details: string;
};

export function configuredDeployment(s: Settings): Deployment {
  if (
    !s.nft ||
    !s.market ||
    !s.trade ||
    !/^\d+$/.test(s.start) ||
    Number(s.start) <= 0 ||
    !Number.isSafeInteger(Number(s.start))
  ) {
    throw new ServiceError(
      "Set the deployment block and all three contract addresses to index complete market history.",
      503,
    );
  }
  return { ...s, nft: s.nft, market: s.market, trade: s.trade };
}

function deploymentKey(s: Deployment) {
  return [
    "97",
    s.nft,
    s.market,
    s.trade,
    s.start,
    ...(s.previousMarkets ?? []).toSorted(),
  ]
    .join(":")
    .toLowerCase();
}

function decode(
  log: Log,
  s: Deployment,
  timestamp: number,
): IndexedEvent | undefined {
  const market = [s.market, ...(s.previousMarkets ?? [])].some(
    (address) => address.toLowerCase() === log.address.toLowerCase(),
  );
  const abi =
    log.address.toLowerCase() === s.nft.toLowerCase()
      ? nftAbi
      : market
        ? marketAbi
        : tradeAbi;
  let record;
  try {
    record = decodeEventLog({ abi, data: log.data, topics: log.topics });
  } catch {
    return;
  }
  if (
    !log.transactionHash ||
    log.blockNumber === null ||
    log.logIndex === null ||
    record.eventName === "Approval"
  )
    return;
  const args = record.args as Record<string, unknown> | undefined;
  if (!args) return;
  const maybe = (...keys: string[]) => {
    const property = keys.find((key) => args[key] !== undefined);
    return property ? String(args[property]).toLowerCase() : null;
  };
  return {
    block: Number(log.blockNumber),
    position: log.logIndex,
    timestamp,
    tx: log.transactionHash,
    event: record.eventName,
    token: maybe("tokenId", "offered"),
    wallet_a: maybe("seller", "maker", "publisher", "from"),
    wallet_b: maybe("buyer", "taker", "to"),
    value: maybe("price"),
    details: JSON.stringify(
      market ? { ...args, marketplace: log.address.toLowerCase() } : args,
      (_key, value) => (typeof value === "bigint" ? String(value) : value),
    ),
  };
}

const jobs = new Map<string, Promise<{ indexed: number; confirmed: number }>>();
const stableBlocks = 12n;

export function syncHistory(client: Chain, s: Deployment) {
  const key = deploymentKey(s);
  const existing = jobs.get(key);
  if (existing) return existing;
  const job = indexHistory(client, s, key).finally(() => jobs.delete(key));
  jobs.set(key, job);
  return job;
}

async function indexHistory(client: Chain, s: Deployment, key: string) {
  const height = await client.getBlockNumber({ cacheTime: 0 });
  const confirmed = Number(height > stableBlocks ? height - stableBlocks : 0n);
  const start = Number(s.start);
  const db = store();
  db.prepare("INSERT OR IGNORE INTO event_cursors VALUES (?, ?, NULL)").run(
    key,
    start,
  );
  const cursor = db
    .prepare(
      "SELECT next_block, last_hash FROM event_cursors WHERE deployment = ?",
    )
    .get(key)!;
  let next = Number(cursor.next_block);
  let lastHash = cursor.last_hash as Hash | null;
  if (lastHash && next - 1 > confirmed) {
    throw new ServiceError(
      "The RPC is behind the index. Retry when the node catches up.",
      503,
    );
  }
  if (
    lastHash &&
    (await client.getBlock({ blockNumber: BigInt(next - 1) })).hash !== lastHash
  ) {
    const reset = transaction((database) => {
      const changed = database
        .prepare(
          "UPDATE event_cursors SET next_block = ?, last_hash = NULL WHERE deployment = ? AND next_block = ? AND last_hash = ?",
        )
        .run(start, key, next, lastHash);
      if (changed.changes)
        database
          .prepare("DELETE FROM chain_events WHERE deployment = ?")
          .run(key);
      return changed.changes;
    });
    if (!reset) return { indexed: next - 1, confirmed };
    next = start;
    lastHash = null;
  }
  const deadline = Date.now() + 6500;
  let step = 5000;
  for (
    let queries = 0;
    next <= confirmed && Date.now() < deadline && queries < 20;
    queries++
  ) {
    const end = Math.min(next + step - 1, confirmed);
    const endBlock = await client.getBlock({ blockNumber: BigInt(end) });
    let logs: Log[];
    try {
      logs = await client.getLogs({
        address: [s.nft, s.market, s.trade, ...(s.previousMarkets ?? [])],
        fromBlock: BigInt(next),
        toBlock: BigInt(end),
      });
    } catch {
      if (step <= 32)
        throw new ServiceError(
          "The BSC Testnet history RPC is not serving historical logs. Check BSC_TESTNET_HISTORY_RPC_URL.",
          503,
        );
      step = Math.max(32, Math.floor(step / 2));
      continue;
    }
    const blocks = new Map<bigint, Awaited<ReturnType<typeof client.getBlock>>>(
      [[BigInt(end), endBlock]],
    );
    const heights = [
      ...new Set(
        logs.flatMap((log) =>
          log.blockNumber !== null && !blocks.has(log.blockNumber)
            ? [log.blockNumber]
            : [],
        ),
      ),
    ];
    for (let i = 0; i < heights.length; i += 8) {
      await Promise.all(
        heights.slice(i, i + 8).map(async (blockNumber) => {
          blocks.set(blockNumber, await client.getBlock({ blockNumber }));
        }),
      );
    }
    if (
      logs.some(
        (log) =>
          log.blockNumber === null ||
          blocks.get(log.blockNumber)?.hash !== log.blockHash,
      ) ||
      (await client.getBlock({ blockNumber: BigInt(end) })).hash !==
        endBlock.hash
    )
      break;
    const events = logs.flatMap((log) => {
      const event = decode(
        log,
        s,
        Number(blocks.get(log.blockNumber!)!.timestamp),
      );
      return event ? [event] : [];
    });
    const advanced = transaction((database) => {
      const updated = database
        .prepare(
          "UPDATE event_cursors SET next_block = ?, last_hash = ? WHERE deployment = ? AND next_block = ? AND last_hash IS ?",
        )
        .run(end + 1, endBlock.hash, key, next, lastHash);
      if (!updated.changes) return false;
      const write = database.prepare(
        "INSERT INTO chain_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const row of events) {
        write.run(
          key,
          row.block,
          row.position,
          row.timestamp,
          row.tx,
          row.event,
          row.token,
          row.wallet_a,
          row.wallet_b,
          row.value,
          row.details,
        );
      }
      return true;
    });
    if (!advanced) break;
    next = end + 1;
    lastHash = endBlock.hash;
  }
  const current = db
    .prepare("SELECT next_block FROM event_cursors WHERE deployment = ?")
    .get(key);
  return { indexed: Number(current?.next_block) - 1, confirmed };
}

export function indexedEvents(s: Deployment) {
  return store()
    .prepare(
      "SELECT block, position, timestamp, tx, event, token, wallet_a, wallet_b, value, details FROM chain_events WHERE deployment = ? ORDER BY block, position",
    )
    .all(deploymentKey(s)) as IndexedEvent[];
}

const listingKinds = new Set([
  "Listed",
  "ListingCancelled",
  "Sold",
  "OfferAuthorized",
]);

export async function marketListingHistory(client: Chain, s: Deployment) {
  const { indexed, confirmed } = await syncHistory(client, s);
  if (indexed < confirmed) {
    throw new ServiceError(
      "Market history is syncing. Try again shortly.",
      503,
    );
  }
  const head = await client.getBlock({ blockTag: "latest" });
  if (head.number < BigInt(indexed)) {
    throw new ServiceError(
      "The market node is catching up. Try again shortly.",
      503,
    );
  }
  const fromBlock = BigInt(indexed) + 1n;
  const logs =
    fromBlock > head.number
      ? []
      : await client.getLogs({
          address: s.market,
          fromBlock,
          toBlock: head.number,
        });
  const tail = logs
    .flatMap((log) => {
      const row = decode(log, s, 0);
      return row && listingKinds.has(row.event) ? [row] : [];
    })
    .sort(
      (left, right) =>
        left.block - right.block || left.position - right.position,
    );
  if (
    logs.length &&
    (await client.getBlock({ blockNumber: head.number })).hash !== head.hash
  ) {
    throw new ServiceError(
      "The market changed while checking listings. Try again.",
      503,
    );
  }
  const history = new Map<string, IndexedEvent[]>();
  return {
    indexed,
    head,
    forToken(token: string) {
      const loaded = history.get(token);
      if (loaded) return loaded;
      const rows = store()
        .prepare(
          `SELECT block, position, timestamp, tx, event, token, wallet_a, wallet_b, value, details
           FROM chain_events WHERE deployment = ? AND token = ? AND block <= ?
           AND event IN ('Listed','ListingCancelled','Sold','OfferAuthorized')
           AND COALESCE(json_extract(details, '$.marketplace'), ?) = ? ORDER BY block, position`,
        )
        .all(
          deploymentKey(s),
          token,
          indexed,
          s.market.toLowerCase(),
          s.market.toLowerCase(),
        ) as IndexedEvent[];
      rows.push(...tail.filter((row) => row.token === token));
      history.set(token, rows);
      return rows;
    },
  };
}
