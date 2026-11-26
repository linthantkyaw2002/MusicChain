"use client";
import { useState } from "react";
import {
  useAccount,
  useConfig,
  usePublicClient,
  useWriteContract,
  useSwitchChain,
} from "wagmi";
import { getConnection } from "wagmi/actions";
import {
  isAddress,
  parseEther,
  formatEther,
  zeroAddress,
  type Hash,
} from "viem";
import { X } from "lucide-react";
import { nftAbi, marketAbi, tradeAbi } from "../lib/abis";
import type { Track } from "../lib/catalog";
import { apiJson, jsonBody } from "../lib/browser-wallet";
import PriceOfferDialog from "./PriceOfferDialog";
import { offerReference, type PriceOffer } from "../lib/price-offers";
import type { Settings } from "../lib/config";
export type Operation =
  | "Buy"
  | "List for sale"
  | "Transfer"
  | "Offer trade"
  | "Share song"
  | "Make price offer"
  | "Accept price offer"
  | "Buy at offer price"
  | "Cancel listing"
  | "Accept"
  | "Reject"
  | "Cancel offer";
export type Action = {
  kind: Operation;
  track: Track;
  offer?: bigint;
  requested?: bigint;
  priceOffer?: PriceOffer;
};
export default function Actions({
  action: a,
  settings: s,
  tracks,
  offerUnavailable,
  close,
  refresh,
  verify,
}: {
  action: Action;
  settings: Settings;
  tracks: Track[];
  offerUnavailable?: string;
  close: () => void;
  refresh: () => Promise<unknown>;
  verify: () => Promise<unknown>;
}) {
  const { address, chainId } = useAccount();
  const config = useConfig();
  const client = usePublicClient({ chainId: 97 });
  const { writeContractAsync: write } = useWriteContract();
  const { switchChainAsync } = useSwitchChain();
  const [value, setValue] = useState(
      a.kind === "List for sale" ? a.track.suggestedPrice || "" : "",
    ),
    [busy, setBusy] = useState(false),
    [state, setState] = useState(""),
    [hash, setHash] = useState(""),
    [done, setDone] = useState(false);
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [recipient, setRecipient] = useState("");
  async function submit() {
    if (!client || !address || !s.nft || !s.market || !s.trade) return;
    setBusy(true);
    setHash("");
    try {
      if (a.kind === "Share song") {
        await verify();
        await apiJson(
          "/api/loans",
          jsonBody({
            action: "grant",
            wallet: address,
            token: String(a.track.id),
            borrower: value.trim(),
          }),
        );
        setDone(true);
        setState("Song shared for one hour.");
        await refresh();
        return;
      }
      if (a.kind === "Make price offer") {
        if (offerUnavailable) throw Error(offerUnavailable);
        await verify();
        await apiJson(
          "/api/price-offers",
          jsonBody({
            action: "send",
            wallet: address,
            token: String(a.track.id),
            seller: a.track.seller,
            ask: String(a.track.price),
            amount: value.trim(),
          }),
        );
        setDone(true);
        setState("Offer sent to the seller.");
        await refresh();
        return;
      }
      if (chainId !== 97) await switchChainAsync({ chainId: 97 });
      const nft = {
          address: s.nft,
          abi: nftAbi,
          chainId: 97,
          account: address,
        } as const,
        market = {
          ...nft,
          address:
            a.kind === "Buy" || a.kind === "Cancel listing"
              ? (a.track.market ?? s.market)
              : s.market,
          abi: marketAbi,
        },
        trade = { ...nft, address: s.trade, abi: tradeAbi };
      function ensureWallet() {
        const active = getConnection(config);
        if (
          active.address?.toLowerCase() !== address!.toLowerCase() ||
          active.chainId !== 97
        ) {
          throw Error("The connected wallet or network changed.");
        }
      }
      async function confirm(tx: Promise<Hash>) {
        setState("Confirm in MetaMask");
        const hash = await tx;
        setHash(hash);
        setState("Waiting for blockchain confirmation…");
        const receipt = await client!.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw Error("Transaction reverted.");
      }
      async function approve(id: bigint, spender: `0x${string}`) {
        const approved = await client!.readContract({
          ...nft,
          functionName: "getApproved",
          args: [id],
        });
        if (approved.toLowerCase() !== spender.toLowerCase()) {
          ensureWallet();
          await confirm(
            write({ ...nft, functionName: "approve", args: [spender, id] }),
          );
        }
      }
      const id = a.track.id;
      switch (a.kind) {
        case "List for sale": {
          const price = parseEther(value);
          if (price <= 0n) throw Error("Enter a positive price.");
          await approve(id, s.market);
          await confirm(
            write({ ...market, functionName: "list", args: [id, price] }),
          );
          break;
        }
        case "Accept price offer": {
          const offer = a.priceOffer;
          if (!offer) throw Error("Select a price offer.");
          await verify();
          const prepared = await apiJson<{
            number: string;
            token: string;
            seller: string;
            buyer: `0x${string}`;
            amount: string;
            expiresAt: string;
            reference: Hash;
          }>(
            "/api/price-offers",
            jsonBody({ action: "prepare", id: offer.id, wallet: address }),
          );
          ensureWallet();
          if (
            prepared.token !== String(id) ||
            prepared.seller.toLowerCase() !== address.toLowerCase() ||
            prepared.buyer.toLowerCase() !== offer.buyer.toLowerCase() ||
            prepared.amount !== offer.amount ||
            prepared.reference !== offerReference(offer)
          )
            throw Error("The offer changed. Refresh and try again.");
          await confirm(
            write({
              ...market,
              functionName: "authorizeOffer",
              args: [
                id,
                BigInt(prepared.number),
                prepared.buyer,
                BigInt(prepared.amount),
                BigInt(prepared.expiresAt),
                prepared.reference,
              ],
            }),
          );
          break;
        }
        case "Buy at offer price": {
          const offer = a.priceOffer;
          if (
            !offer?.authorization ||
            offer.buyer.toLowerCase() !== address.toLowerCase()
          )
            throw Error("This price is available only to the original buyer.");
          const reference = offerReference(offer);
          const value = BigInt(offer.amount);
          const [number, [buyer, price, , onChainReference]] =
            await Promise.all([
              client.readContract({
                ...market,
                functionName: "listingNumber",
                args: [id],
              }),
              client.readContract({
                ...market,
                functionName: "authorizedOffers",
                args: [id],
              }),
            ]);
          if (
            buyer.toLowerCase() !== address.toLowerCase() ||
            price !== value ||
            reference !== onChainReference
          )
            throw Error("The accepted offer is no longer available.");
          ensureWallet();
          await confirm(
            write({
              ...market,
              functionName: "buyAtOfferPrice",
              args: [id, number, reference],
              value,
            }),
          );
          break;
        }
        case "Buy": {
          const [seller, price] = await client.readContract({
            ...market,
            functionName: "listings",
            args: [id],
          });
          if (
            seller.toLowerCase() !== a.track.seller.toLowerCase() ||
            price !== a.track.price
          )
            throw Error("Listing changed. Close and refresh before buying.");
          await confirm(
            write({ ...market, functionName: "buy", args: [id], value: price }),
          );
          break;
        }
        case "Transfer":
          if (
            !isAddress(value) ||
            value === zeroAddress ||
            [s.market, s.trade, s.nft, address].some(
              (x) => x.toLowerCase() === value.toLowerCase(),
            )
          )
            throw Error("Enter a different receiving wallet.");
          await confirm(
            write({
              ...nft,
              functionName: "safeTransferFrom",
              args: [address, value, id],
            }),
          );
          break;
        case "Cancel listing":
          await confirm(
            write({ ...market, functionName: "cancel", args: [id] }),
          );
          break;
        case "Offer trade": {
          const requested = tracks.find((x) => String(x.id) === value);
          if (!requested) throw Error("Select the edition to request.");
          if (
            visibility === "private" &&
            requested.owner.toLowerCase() !== recipient.trim().toLowerCase()
          ) {
            throw Error("Enter the wallet that owns the requested edition.");
          }
          await verify();
          const random = crypto.getRandomValues(new Uint32Array(1))[0] % 120;
          const expiry = BigInt(Math.floor(Date.now() / 1000) + 86400 + random);
          await apiJson(
            "/api/trades",
            jsonBody({
              wallet: address,
              mode: visibility,
              offered: String(id),
              requested: String(requested.id),
              taker: requested.owner,
              expiresAt: String(expiry),
            }),
          );
          await approve(id, s.trade);
          await confirm(
            write({
              ...trade,
              functionName: "propose",
              args: [id, requested.id, requested.owner, expiry],
            }),
          );
          break;
        }
        case "Accept":
          await approve(a.requested!, s.trade);
          await confirm(
            write({ ...trade, functionName: "accept", args: [a.offer!] }),
          );
          break;
        case "Reject":
          await confirm(
            write({ ...trade, functionName: "reject", args: [a.offer!] }),
          );
          break;
        case "Cancel offer":
          await confirm(
            write({ ...trade, functionName: "cancel", args: [a.offer!] }),
          );
          break;
      }
      setDone(true);
      setState("Transaction confirmed");
      await refresh();
    } catch (e) {
      setState(e instanceof Error ? e.message : "Transaction failed");
      if (a.kind === "Accept price offer" || a.kind === "Buy at offer price")
        void refresh();
    } finally {
      setBusy(false);
    }
  }
  if (a.kind === "Make price offer") {
    return (
      <PriceOfferDialog
        track={a.track}
        unavailable={offerUnavailable}
        amount={value}
        change={setValue}
        submit={submit}
        busy={busy}
        sent={done}
        message={state}
        close={close}
      />
    );
  }
  return (
    <div className="veil">
      <section
        role="dialog"
        aria-modal="true"
        aria-label={a.kind}
        className="dialog"
      >
        <button
          aria-label="Close dialog"
          disabled={busy}
          className="icon right"
          onClick={close}
        >
          <X />
        </button>
        <small>EDITION #{String(a.track.edition)}</small>
        <h2>{a.kind}</h2>
        <p>
          {a.track.title} · Token #{String(a.track.id)}
        </p>
        {a.kind === "Buy" && <h3>{formatEther(a.track.price)} tBNB</h3>}
        {["Transfer", "List for sale", "Share song"].includes(a.kind) && (
          <label>
            {a.kind === "Transfer" || a.kind === "Share song"
              ? "Recipient wallet address"
              : "Listing price in tBNB"}
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={a.kind === "List for sale" ? "0.015" : "0x…"}
            />
          </label>
        )}
        {a.kind === "Accept price offer" && a.priceOffer && (
          <p>
            Authorize {formatEther(BigInt(a.priceOffer.amount))} tBNB for the
            wallet that sent this offer. Your public asking price stays at{" "}
            {formatEther(a.track.price)} tBNB.
          </p>
        )}
        {a.kind === "Buy at offer price" && a.priceOffer && (
          <h3>{formatEther(BigInt(a.priceOffer.amount))} tBNB</h3>
        )}
        {a.kind === "Offer trade" && (
          <>
            <div
              className="segmented"
              role="group"
              aria-label="Offer visibility"
            >
              <button
                type="button"
                aria-pressed={visibility === "public"}
                onClick={() => {
                  setVisibility("public");
                  setValue("");
                }}
              >
                Public
              </button>
              <button
                type="button"
                aria-pressed={visibility === "private"}
                onClick={() => {
                  setVisibility("private");
                  setValue("");
                }}
              >
                Private
              </button>
            </div>
            <p>
              {visibility === "private"
                ? "Only you and the recipient see this offer in MusicChain. Blockchain data remains public."
                : "Everyone can see this offer. Only the designated owner of the requested edition can accept."}
            </p>
            {visibility === "private" && (
              <label>
                Recipient wallet address
                <input
                  value={recipient}
                  placeholder="0x…"
                  onChange={(event) => {
                    setRecipient(event.target.value);
                    setValue("");
                  }}
                />
              </label>
            )}
            <label>
              Requested edition · offer valid for 24 hours
              <select value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">Choose an edition</option>
                {tracks
                  .filter(
                    (x) =>
                      ![
                        address,
                        s.market,
                        s.trade,
                        ...(s.previousMarkets ?? []),
                      ].some((w) => w?.toLowerCase() === x.owner.toLowerCase()),
                  )
                  .filter(
                    (x) =>
                      visibility === "public" ||
                      x.owner.toLowerCase() === recipient.trim().toLowerCase(),
                  )
                  .map((x) => (
                    <option key={String(x.id)} value={String(x.id)}>
                      {x.title} #{String(x.id)} · {x.owner}
                    </option>
                  ))}
              </select>
            </label>
          </>
        )}
        {state && <p role="status">{state}</p>}
        {hash && (
          <a
            href={"https://testnet.bscscan.com/tx/" + hash}
            target="_blank"
            rel="noreferrer"
          >
            View on BscScan ↗
          </a>
        )}
        <button
          className="primary"
          disabled={busy}
          onClick={done ? close : submit}
        >
          {done
            ? "Done"
            : busy
              ? "Processing…"
              : "Confirm " + a.kind.toLowerCase()}
        </button>
      </section>
    </div>
  );
}
