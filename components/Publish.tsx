"use client";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  useAccount,
  usePublicClient,
  useReadContract,
  useSignMessage,
  useWriteContract,
} from "wagmi";
import { parseEventLogs } from "viem";
import type { Address, Hash } from "viem";
import { FileAudio, ImagePlus, Disc3, ExternalLink } from "lucide-react";
import { nftAbi } from "../lib/abis";
import { declaration, maxAudio, maxCover } from "../lib/release";
import styles from "./Publish.module.css";

type Prepared = {
  uri: string;
  termsHash: Hash;
  editions: number;
  title: string;
  price: string;
};
export default function Publish(props: {
  nft?: Address;
  blockers: string[];
  onOpenSetup: () => void;
  onConfirmed?: () => void;
  onListEditions: () => void;
}) {
  const account = useAccount();
  return <ReleaseForm key={account.address} {...props} />;
}
function ReleaseForm({
  nft,
  blockers,
  onOpenSetup,
  onConfirmed,
  onListEditions,
}: {
  nft?: Address;
  blockers: string[];
  onOpenSetup: () => void;
  onConfirmed?: () => void;
  onListEditions: () => void;
}) {
  const { address, chainId } = useAccount();
  const blocked = blockers.length > 0;
  const client = usePublicClient({ chainId: 97 });
  const { signMessageAsync } = useSignMessage();
  const { writeContractAsync } = useWriteContract();
  const { data: limit } = useReadContract({
    address: nft,
    abi: nftAbi,
    functionName: "maxEditions",
    chainId: 97,
    query: { enabled: !!nft },
  });
  const [prepared, setPrepared] = useState<Prepared>();
  const [hash, setHash] = useState<Hash>();
  const [result, setResult] = useState("");
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [audioName, setAudioName] = useState("");
  const [coverName, setCoverName] = useState("");
  const [previousNft, setPreviousNft] = useState(nft);
  if (previousNft !== nft) {
    setPreviousNft(nft);
    setPrepared(undefined);
    setHash(undefined);
    setResult("");
    setStage("");
    setError("");
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || result || (blocked && !hash) || !nft) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!address || chainId !== 97 || !client)
        throw new Error("Connect your publisher wallet on BSC Testnet.");
      let draft = prepared;
      if (!draft) {
        const form = new FormData(event.currentTarget);
        for (const [key, max] of [
          ["audio", maxAudio],
          ["cover", maxCover],
        ] as const) {
          const file = form.get(key);
          if (!(file instanceof File) || !file.size || file.size > max)
            throw new Error("Check the " + key + " file and its size.");
        }
        setStage("Authorizing upload");
        const challengeRes = await fetch("/api/upload?address=" + address, {
          cache: "no-store",
        });
        const challenge = await challengeRes.json();
        if (!challengeRes.ok) throw new Error(challenge.error);
        const signature = await signMessageAsync({
          message: challenge.message,
          account: address,
        });
        setStage(
          "Encrypting the recording and uploading the preview and artwork",
        );
        const response = await fetch("/api/upload", {
          method: "POST",
          headers: {
            "x-upload-nonce": challenge.nonce,
            "x-wallet-signature": signature,
          },
          body: form,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        draft = body as Prepared;
        setPrepared(draft);
      }
      let tx = hash;
      if (!tx) {
        setStage("Metadata created. Confirm minting in MetaMask.");
        const { request } = await client.simulateContract({
          abi: nftAbi,
          address: nft,
          functionName: "mintRelease",
          args: [draft.uri, draft.termsHash, BigInt(draft.editions)],
          account: address,
        });
        tx = await writeContractAsync({ ...request, chainId: 97 });
        setHash(tx);
      }
      setStage("Minting · awaiting confirmation");
      const receipt = await client.waitForTransactionReceipt({ hash: tx });
      if (receipt.status !== "success") {
        setHash(undefined);
        throw new Error(
          "Mint transaction reverted. Your metadata is ready for another attempt.",
        );
      }
      const minted = parseEventLogs({
        abi: nftAbi,
        logs: receipt.logs,
        eventName: "ReleaseMinted",
      })[0];
      if (!minted)
        throw new Error(
          "The transaction confirmed without the expected mint event. Inspect the receipt before continuing.",
        );
      const { firstToken, supply } = minted.args;
      setResult(
        draft.title +
          " · " +
          (supply === BigInt(1)
            ? "token #" + firstToken
            : "tokens #" +
              firstToken +
              "–#" +
              (firstToken + supply - BigInt(1))),
      );
      setStage("Confirmed · ready for sale");
      onConfirmed?.();
    } catch (e) {
      setStage("");
      setError(
        e instanceof Error
          ? "shortMessage" in e && typeof e.shortMessage === "string"
            ? e.shortMessage
            : e.message
          : "Publishing failed.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={publish} className={styles.form}>
      <div className={styles.intro}>
        <Disc3 aria-hidden="true" size={26} />
        <div>
          <h2>Publish a release</h2>
          <p>
            Upload the recording and artwork, then mint its limited editions.
          </p>
        </div>
      </div>
      <fieldset disabled={busy || !!prepared} className={styles.fields}>
        <label>
          Song title
          <input
            name="title"
            maxLength={100}
            required
            placeholder="Midnight Drive"
          />
        </label>
        <label>
          Artist name
          <input
            name="artist"
            maxLength={100}
            required
            placeholder="Recording artist"
          />
        </label>
        <label className={styles.wide}>
          Description
          <textarea name="description" maxLength={1000} required rows={3} />
        </label>
        <label>
          Genre
          <input
            name="genre"
            maxLength={50}
            required
            placeholder="Electronic"
          />
        </label>
        <label>
          Release date
          <input type="date" name="date" required />
        </label>
        <label className={styles.file}>
          <FileAudio />
          MP3 recording<small>{audioName || "Select MP3 · up to 12 MiB"}</small>
          <input
            name="audio"
            type="file"
            accept="audio/mpeg,.mp3"
            required
            onChange={(e) => setAudioName(e.target.files?.[0]?.name || "")}
          />
        </label>
        <label className={styles.file}>
          <ImagePlus />
          Cover artwork
          <small>{coverName || "Select JPEG, PNG or WebP · up to 3 MiB"}</small>
          <input
            name="cover"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            onChange={(e) => setCoverName(e.target.files?.[0]?.name || "")}
          />
        </label>
        <label>
          Edition supply
          <input
            type="number"
            min="1"
            max={Number(limit ?? 10)}
            defaultValue="2"
            name="editions"
            required
          />
        </label>
        <label>
          Initial asking price (tBNB)
          <small>
            The price collectors pay when a minted edition is listed.
          </small>
          <input
            name="price"
            defaultValue="0.01"
            inputMode="decimal"
            pattern="[0-9]+(\.[0-9]{1,18})?"
            required
          />
        </label>
        <label className={styles.wide}>
          Publisher note (optional)
          <textarea name="note" maxLength={500} rows={2} />
        </label>
        <label className={styles.check}>
          <input type="checkbox" name="declaration" value="yes" required />
          {declaration}
        </label>
      </fieldset>
      <p>
        The preview and artwork will be public on IPFS. Owners can play the
        protected recording. Collectors receive a transferable personal-use
        collectible. Copyright stays with its rights holders.
      </p>
      {blocked && !hash && (
        <div className={styles.blockers} id="mint-blockers">
          <ul>
            {blockers.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <a href="#publishing-setup" onClick={onOpenSetup}>
            Open publishing setup
          </a>
        </div>
      )}
      {stage && <p role="status">{stage}</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {hash && (
        <a
          target="_blank"
          rel="noreferrer"
          href={"https://testnet.bscscan.com/tx/" + hash}
        >
          View mint transaction <ExternalLink size={14} />
        </a>
      )}
      {result ? (
        <div role="status">
          <strong>{result}</strong>
          <p>Contract {nft}</p>
          <p>Suggested listing price {prepared?.price} tBNB.</p>
          <div className="setup-actions">
            <button type="button" onClick={onListEditions}>
              Open My releases
            </button>
            <button
              type="button"
              onClick={() => {
                setResult("");
                setStage("");
                setHash(undefined);
                setPrepared(undefined);
              }}
            >
              Publish another release
            </button>
          </div>
        </div>
      ) : (
        <button
          disabled={
            busy || (blocked && !hash) || !nft || !address || chainId !== 97
          }
          aria-describedby={blocked && !hash ? "mint-blockers" : undefined}
          type="submit"
        >
          {busy
            ? "Working…"
            : hash
              ? "Check mint confirmation"
              : prepared
                ? "Mint prepared release"
                : blocked
                  ? "Complete setup to mint"
                  : "Upload and mint editions"}
        </button>
      )}
    </form>
  );
}
