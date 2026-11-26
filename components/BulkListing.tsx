"use client";

import { useEffect, useRef, useState } from "react";
import {
  useAccount,
  useConfig,
  usePublicClient,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { getConnection } from "wagmi/actions";
import { formatEther, isHash, parseEther, type Address, type Hash } from "viem";
import { X } from "lucide-react";
import { marketAbi, nftAbi } from "../lib/abis";
import { listSelected, type ListingProgress } from "../lib/bulk-listing";
import type { Track } from "../lib/catalog";

export default function BulkListing({
  wallet,
  nft,
  market,
  available,
  release,
  refresh,
  close,
}: {
  wallet: Address;
  nft: Address;
  market: Address;
  available: Track[];
  release: Track;
  refresh: () => Promise<unknown>;
  close: () => void;
}) {
  const { chainId } = useAccount();
  const client = usePublicClient({ chainId: 97 });
  const config = useConfig();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync: write } = useWriteContract();
  const [amount, setAmount] = useState("1");
  const [value, setValue] = useState(release.suggestedPrice ?? "");
  const [busy, updateBusy] = useState(false);
  const [results, setResults] = useState<Record<string, ListingProgress>>({});
  const [error, setError] = useState("");
  const [lastPrice, setLastPrice] = useState<bigint>();
  const dialog = useRef<HTMLDialogElement>(null);
  const activePage = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    activePage.current = true;
    const modal = dialog.current;
    modal?.showModal();
    modal?.querySelector<HTMLInputElement>("input[name=quantity]")?.focus();
    return () => {
      modal?.close();
      activePage.current = false;
    };
  }, []);
  const quantity = /^\d+$/.test(amount) ? Number(amount) : 0;
  const quantityValid =
    Number.isSafeInteger(quantity) &&
    quantity > 0 &&
    quantity <= available.length;
  const finished =
    !!Object.keys(results).length &&
    !busy &&
    !error &&
    Object.values(results).every((row) => row.stage === "listed");
  const retries = Object.entries(results)
    .filter(([, row]) => row.stage !== "listed" && row.stage !== "skipped")
    .map(([id]) => BigInt(id));

  async function run(ids: bigint[], retryPrice?: bigint) {
    if (running.current || !client) return;
    setError("");
    let price = retryPrice;
    if (price === undefined && /^\d{1,24}(?:\.\d{1,18})?$/.test(value.trim()))
      price = parseEther(value.trim());
    if (!price || price < 1n || !ids.length) {
      setError("Select available editions and enter a positive price in tBNB.");
      return;
    }
    running.current = true;
    updateBusy(true);
    setLastPrice(price);
    const sameWallet = () =>
      getConnection(config).address?.toLowerCase() === wallet.toLowerCase();
    const active = () =>
      activePage.current &&
      sameWallet() &&
      getConnection(config).chainId === 97;
    const token = {
      address: nft,
      abi: nftAbi,
      account: wallet,
      chainId: 97,
    } as const;
    const marketplace = { ...token, address: market, abi: marketAbi };
    const pendingKey = (id: bigint, step: string) =>
      [
        "musicchain",
        97,
        market.toLowerCase(),
        wallet.toLowerCase(),
        id,
        step,
      ].join(":");
    const confirmed = async (key: string, hash: Hash) => {
      const receipt = await client.waitForTransactionReceipt({
        hash,
        timeout: 90000,
      });
      localStorage.removeItem(key);
      if (receipt.status !== "success")
        throw Error("Transaction reverted. Retry after refreshing.");
    };
    const transact = async (
      id: bigint,
      step: string,
      send: () => Promise<Hash>,
    ) => {
      const key = pendingKey(id, step);
      const existing = localStorage.getItem(key);
      if (existing && isHash(existing)) {
        await confirmed(key, existing);
        return;
      }
      if (!active()) throw Error("The active wallet or network changed.");
      const hash = await send();
      localStorage.setItem(key, hash);
      await confirmed(key, hash);
    };
    try {
      if (chainId !== 97) await switchChainAsync({ chainId: 97 });
      if (!active()) throw Error("Connect this wallet on BSC Testnet.");
      // Reserve every selected edition in the results so a wallet change leaves a resumable queue.
      setResults((previous) => ({
        ...previous,
        ...Object.fromEntries(
          ids.map((id) => [
            String(id),
            { stage: "checking", message: "Queued" },
          ]),
        ),
      }));
      await listSelected(ids, price, {
        active,
        prepare: async (id) => {
          const [seller] = await client.readContract({
            ...marketplace,
            functionName: "listings",
            args: [id],
          });
          if (seller.toLowerCase() === wallet.toLowerCase()) {
            localStorage.removeItem(pendingKey(id, "listing"));
            return "listed";
          }
          const pending = localStorage.getItem(pendingKey(id, "listing"));
          if (pending && isHash(pending)) {
            await confirmed(pendingKey(id, "listing"), pending);
            return "listed";
          }
          const owner = await client.readContract({
            ...token,
            functionName: "ownerOf",
            args: [id],
          });
          return owner.toLowerCase() === wallet.toLowerCase()
            ? "ready"
            : "moved";
        },
        approve: async (id) => {
          const [approval, operator] = await Promise.all([
            client.readContract({
              ...token,
              functionName: "getApproved",
              args: [id],
            }),
            client.readContract({
              ...token,
              functionName: "isApprovedForAll",
              args: [wallet, market],
            }),
          ]);
          if (operator || approval.toLowerCase() === market.toLowerCase()) {
            localStorage.removeItem(pendingKey(id, "approval"));
            return;
          }
          await transact(id, "approval", () =>
            write({ ...token, functionName: "approve", args: [market, id] }),
          );
        },
        list: async (id, nextPrice) => {
          const { request } = await client.simulateContract({
            ...marketplace,
            functionName: "list",
            args: [id, nextPrice],
          });
          await transact(id, "listing", () =>
            write({ ...request, chainId: 97 }),
          );
        },
        report: (id, progress) =>
          setResults((previous) => ({ ...previous, [String(id)]: progress })),
      });
      if (!active())
        setError(
          "Batch paused because the active wallet, network, or page changed.",
        );
      await refresh();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Batch listing failed.",
      );
    } finally {
      running.current = false;
      updateBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dialog listing-dialog"
      aria-labelledby="list-editions-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!running.current) close();
      }}
    >
      <header className="listing-dialog-header">
        <div>
          <h2 id="list-editions-title">List for sale</h2>
          <p>
            {release.title} · {available.length} available
          </p>
        </div>
        <button
          className="icon"
          type="button"
          aria-label="Close listing dialog"
          disabled={busy}
          onClick={close}
        >
          <X size={20} />
        </button>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (quantityValid)
            void run(available.slice(0, quantity).map((edition) => edition.id));
        }}
      >
        <div className="listing-quantity">
          <label>
            Quantity
            <input
              type="number"
              name="quantity"
              min={1}
              max={Math.max(1, available.length)}
              step={1}
              required
              value={amount}
              disabled={busy || finished}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={busy || finished || !available.length}
            onClick={() => setAmount(String(available.length))}
          >
            List all
          </button>
        </div>
        <label>
          Price per NFT (tBNB)
          <input
            required
            inputMode="decimal"
            value={value}
            placeholder="0.001"
            disabled={busy || finished}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {!finished && (
          <p className="listing-help">Confirm each listing in MetaMask.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {!!Object.keys(results).length && (
          <ul className="batch-results" aria-live="polite">
            {Object.entries(results).map(([id, progress]) => (
              <li key={id}>
                #{id} · {progress.message}
              </li>
            ))}
          </ul>
        )}
        <div className="listing-dialog-actions">
          {finished ? (
            <button className="primary" type="button" onClick={close}>
              Done
            </button>
          ) : (
            <button
              className="primary"
              type="submit"
              disabled={busy || !quantityValid}
            >
              {busy ? "Listing editions…" : "Confirm listing"}
            </button>
          )}
          {!!retries.length && lastPrice !== undefined && !busy && (
            <button type="button" onClick={() => void run(retries, lastPrice)}>
              Retry unfinished · {formatEther(lastPrice)} tBNB
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
