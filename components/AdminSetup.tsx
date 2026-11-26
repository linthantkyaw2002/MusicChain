"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SetupPage from "./SetupPage";
import {
  useAccount,
  useBalance,
  useConfig,
  usePublicClient,
  useReadContract,
  useSignMessage,
  useSwitchChain,
} from "wagmi";
import { getAccount, getWalletClient } from "wagmi/actions";
import {
  encodeAbiParameters,
  formatEther,
  getAddress,
  isAddress,
  zeroAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { Check, Wallet } from "lucide-react";
import type { Settings } from "../lib/config";
import { marketAbi } from "../lib/abis";

const contracts = [
  { key: "nft", label: "Music NFT" },
  { key: "market", label: "Marketplace" },
  { key: "trade", label: "Trade" },
] as const;
type ContractKey = (typeof contracts)[number]["key"];
type Deployment = Partial<
  Record<ContractKey, { hash: Hash; address?: Address; block?: string }>
>;
type Draft = Record<"admin" | ContractKey | "start" | "pinataJwt", string>;

export default function AdminSetup({
  settings,
  pinataConfigured,
}: {
  settings: Settings;
  pinataConfigured: boolean;
}) {
  return (
    <SetupPage title="Admin setup">
      <AdminSetupForm settings={settings} pinataConfigured={pinataConfigured} />
    </SetupPage>
  );
}

export function AdminSetupForm({
  settings,
  pinataConfigured,
  inStudio = false,
}: {
  settings: Settings;
  pinataConfigured: boolean;
  inStudio?: boolean;
}) {
  const { address } = useAccount();
  const router = useRouter();
  return (
    <AdminForm
      key={address}
      settings={settings}
      pinataConfigured={pinataConfigured}
      inStudio={inStudio}
      onSaved={() => router.refresh()}
    />
  );
}

function AdminForm({
  settings,
  pinataConfigured,
  inStudio,
  onSaved,
}: {
  settings: Settings;
  pinataConfigured: boolean;
  inStudio: boolean;
  onSaved: () => void;
}) {
  const { address } = useAccount();
  const [draft, setDraft] = useState<Draft>({
    admin: settings.admin ?? address ?? "",
    nft: settings.nft ?? "",
    market: settings.market ?? "",
    trade: settings.trade ?? "",
    start: settings.start === "0" ? "" : settings.start,
    pinataJwt: "",
  });
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deployment, setDeployment] = useState<Deployment>({});
  const { signMessageAsync } = useSignMessage();
  const config = useConfig();
  const client = usePublicClient({ chainId: 97 });
  const { switchChainAsync } = useSwitchChain();
  const hasContracts = !!(settings.nft && settings.market && settings.trade);
  const checkout = useReadContract({
    address: settings.market,
    abi: marketAbi,
    functionName: "offerCheckoutVersion",
    chainId: 97,
    query: { enabled: hasContracts && !inStudio, retry: false },
  });
  const canUpgradeMarket =
    hasContracts && !inStudio && !checkout.isPending && checkout.data !== 1n;
  const balance = useBalance({
    address,
    chainId: 97,
    query: { enabled: !!address && !hasContracts, refetchInterval: 15000 },
  });

  function field(key: keyof Draft, value: string) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  async function save(values: Draft, admin: Address) {
    const challengeResponse = await fetch("/api/setup?admin=" + admin, {
      cache: "no-store",
    });
    const challenge = await challengeResponse.json();
    if (!challengeResponse.ok) throw Error(challenge.error);
    setStep("Sign the Admin setup request in MetaMask.");
    const signature = await signMessageAsync({
      account: admin,
      message: challenge.message,
    });
    setStep("Saving Admin setup…");
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...values,
        admin,
        nonce: challenge.nonce,
        signature,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Could not save setup.");
    onSaved();
    field("pinataJwt", "");
  }

  async function deploy(
    admin: Address,
    values: Draft,
    upgradeMarket: boolean,
  ): Promise<Draft> {
    if (!client) throw Error("Unable to connect to BSC Testnet.");
    const connected = getAccount(config);
    if (connected.chainId !== 97) await switchChainAsync({ chainId: 97 });
    if ((await client.getChainId()) !== 97)
      throw Error("BSC Testnet is unavailable.");
    const response = await fetch("/api/setup/deployment");
    const bytecode = (await response.json()) as Record<ContractKey, Hex> & {
      maxEditions: number;
      error?: string;
    };
    if (!response.ok)
      throw Error(bytecode.error || "Could not load the contract deployment.");

    const storageKey = upgradeMarket
      ? `musicchain:market-upgrade:${admin}:${settings.nft}:${settings.market}`
      : "musicchain:testnet-deployment:" + admin;
    const progress: Deployment = JSON.parse(
      localStorage.getItem(storageKey) || "{}",
    );
    function record() {
      localStorage.setItem(storageKey, JSON.stringify(progress));
      setDeployment({ ...progress });
    }
    record();
    const targets = upgradeMarket
      ? contracts.filter(({ key }) => key === "market")
      : contracts;
    for (const { key, label } of targets) {
      if (progress[key]?.address) continue;
      if (!progress[key]?.hash) {
        if ((await client.getBalance({ address: admin })) === 0n) {
          throw Error(
            "This wallet has 0 tBNB. Fund it on BSC Testnet before deploying.",
          );
        }
        const wallet = await getWalletClient(config, {
          chainId: 97,
          account: admin,
        });
        const constructorArgs =
          key === "nft"
            ? encodeAbiParameters(
                [{ type: "uint256" }],
                [BigInt(bytecode.maxEditions)],
              )
            : encodeAbiParameters(
                [{ type: "address" }],
                [upgradeMarket ? settings.nft! : progress.nft!.address!],
              );
        setStep("Confirm the " + label + " deployment in MetaMask.");
        const hash = await wallet.sendTransaction({
          data: (bytecode[key] + constructorArgs.slice(2)) as Hex,
          account: admin,
          chain: client.chain,
        });
        progress[key] = { hash };
        record();
      }
      const hash = progress[key]!.hash;
      setStep("Waiting for " + label + " confirmation on BSC Testnet…");
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success" || !receipt.contractAddress) {
        delete progress[key];
        record();
        throw Error(
          label + " deployment did not complete. Retry to resume setup.",
        );
      }
      progress[key] = {
        hash: receipt.transactionHash,
        address: receipt.contractAddress,
        block: String(receipt.blockNumber),
      };
      record();
    }
    if (upgradeMarket) {
      return {
        ...values,
        nft: settings.nft!,
        market: progress.market!.address!,
        trade: settings.trade!,
        start: settings.start,
      };
    }
    return {
      ...values,
      nft: progress.nft!.address!,
      market: progress.market!.address!,
      trade: progress.trade!.address!,
      start: progress.nft!.block!,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const mode = submitter?.getAttribute("value");
    const upgradeMarket = mode === "upgrade-market";
    const values = { ...draft };
    const entered = values.admin.trim();
    setError("");
    setStep("");
    if (!isAddress(entered) || entered === zeroAddress) {
      setError("Enter your Admin MetaMask address.");
      return;
    }
    const admin = getAddress(entered);
    if (getAccount(config).address?.toLowerCase() !== admin.toLowerCase()) {
      setError("Connect the MetaMask account that matches your Admin address.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "deploy" || upgradeMarket) {
        const deployed = await deploy(admin, values, upgradeMarket);
        setDraft(deployed);
        setStep("Verifying and saving the deployment…");
        await save(deployed, admin);
        setStep(
          upgradeMarket
            ? "Buyer-only offers are enabled for new listings."
            : "Deployment confirmed. MusicChain is ready to use.",
        );
      } else {
        await save(values, admin);
        setStep("Admin setup saved.");
      }
    } catch (cause) {
      setStep("");
      setError(
        cause instanceof Error
          ? "shortMessage" in cause && typeof cause.shortMessage === "string"
            ? cause.shortMessage
            : cause.message
          : "Setup could not finish. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (
    settings.admin &&
    address?.toLowerCase() !== settings.admin.toLowerCase()
  ) {
    return (
      <section className="box">
        <p>Connect the configured Admin wallet to manage this deployment.</p>
      </section>
    );
  }

  return (
    <form className="setup-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>
          <Wallet size={19} /> Admin wallet
        </legend>
        <label>
          <span>Admin / Artist MetaMask address</span>
          <input
            value={draft.admin}
            onChange={(e) => field("admin", e.target.value)}
            placeholder="0x…"
            required
            autoComplete="off"
            spellCheck={false}
            readOnly={!!settings.admin}
          />
        </label>
        {!settings.admin && address && (
          <button type="button" onClick={() => field("admin", address)}>
            Use connected address
          </button>
        )}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Music uploads</legend>
        <label>
          <span>
            Pinata JWT{" "}
            <span className="setup-hint">
              {pinataConfigured
                ? "Saved · paste a new token to replace it"
                : "Optional until you publish your first track"}
            </span>
          </span>
          <input
            type="password"
            value={draft.pinataJwt}
            onChange={(e) => field("pinataJwt", e.target.value)}
            placeholder={
              pinataConfigured
                ? "Saved on this computer"
                : "Paste your Pinata JWT"
            }
            autoComplete="new-password"
            maxLength={4096}
          />
        </label>
        {!pinataConfigured && (
          <a
            href="https://knowledge.pinata.cloud/en/articles/6191471-how-to-create-an-pinata-api-key"
            target="_blank"
            rel="noreferrer"
          >
            Create a Pinata API key ↗
          </a>
        )}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>
          {hasContracts ? "Active deployment" : "BSC Testnet deployment"}
        </legend>
        <p>
          {hasContracts ? (
            <>
              <Check size={15} /> MusicChain contracts are connected.
            </>
          ) : (
            "Connect the funded Admin wallet above. MetaMask will ask you to confirm three testnet transactions."
          )}
        </p>
        {!hasContracts && address && (
          <p className="setup-funding">
            {balance.data
              ? `Wallet balance ${formatEther(balance.data.value)} tBNB.`
              : "Check your tBNB balance in MetaMask."}{" "}
            <a
              href="https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/"
              target="_blank"
              rel="noreferrer"
            >
              Get testnet BNB ↗
            </a>
          </p>
        )}
        {canUpgradeMarket && (
          <p>
            Upgrade just the marketplace to enable buyer-only prices on new
            listings. Existing listings can still be bought or cancelled.
          </p>
        )}
        <details>
          <summary>
            {hasContracts
              ? "View or change contract addresses"
              : "Use existing contracts"}
          </summary>
          {contracts.map(({ key, label }) => (
            <label key={key}>
              {label} address
              <input
                value={draft[key]}
                onChange={(e) => field(key, e.target.value)}
                placeholder="0x…"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          ))}
          <label>
            Deployment block (optional)
            <input
              value={draft.start}
              onChange={(e) => field("start", e.target.value)}
              inputMode="numeric"
            />
          </label>
        </details>
      </fieldset>
      {error && (
        <p role="alert" className="setup-error">
          {error}
        </p>
      )}
      {step && <p role="status">{step}</p>}
      {!!Object.keys(deployment).length && (
        <ul className="setup-receipts">
          {contracts.map(({ key, label }) => {
            const transaction = deployment[key];
            return (
              transaction && (
                <li key={key}>
                  <a
                    href={"https://testnet.bscscan.com/tx/" + transaction.hash}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {label} {transaction.address ? "receipt" : "transaction"} ↗
                  </a>
                </li>
              )
            );
          })}
        </ul>
      )}
      <div className="setup-actions">
        <button className="primary" type="submit" value="save" disabled={busy}>
          Save Admin setup
        </button>
        {!hasContracts && !contracts.some(({ key }) => draft[key].trim()) && (
          <button type="submit" value="deploy" disabled={busy}>
            {Object.keys(deployment).length
              ? "Resume deployment"
              : "Deploy with MetaMask"}
          </button>
        )}
        {canUpgradeMarket && (
          <button type="submit" value="upgrade-market" disabled={busy}>
            Upgrade marketplace with MetaMask
          </button>
        )}
        {hasContracts && !inStudio && (
          <Link className="setup-link" href="/admin">
            Open Admin Studio
          </Link>
        )}
      </div>
    </form>
  );
}
