"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useAccount,
  useConfig,
  usePublicClient,
  useSignMessage,
  useSwitchChain,
} from "wagmi";
import { getConnection } from "wagmi/actions";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { ArrowLeft, Headphones, Upload, Wallet } from "lucide-react";
import { nftAbi, publisherRole } from "../lib/abis";
import { verifyBrowserWallet } from "../lib/browser-wallet";
import { useMetaMask } from "../lib/useMetaMask";

type Role = "collector" | "admin";
const roles = [
  { id: "collector", label: "Collector", Icon: Headphones },
  { id: "admin", label: "Admin / Artist", Icon: Upload },
] as const;

export default function Login({
  nft,
  setupEnabled,
  initialRole,
}: {
  nft?: Address;
  setupEnabled: boolean;
  initialRole: Role;
}) {
  const { address, status } = useAccount();
  const config = useConfig();
  const client = usePublicClient({ chainId: 97 });
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();
  const connect = useMetaMask();
  const router = useRouter();
  const [role, setRole] = useState(initialRole);
  const [wallet, setWallet] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const typed = wallet.trim();
    if (!isAddress(typed) || typed === zeroAddress) {
      setError("Enter the public address shown in your MetaMask account.");
      return;
    }
    if (!nft || !client) return;
    const requested = getAddress(typed);
    function checkAccount() {
      const active = getConnection(config);
      if (active.address?.toLowerCase() !== requested.toLowerCase()) {
        throw Error(
          "Select the MetaMask account that matches the address you entered.",
        );
      }
      return active;
    }
    function checkWallet() {
      if (checkAccount().chainId !== 97) {
        throw Error("Switch MetaMask to BSC Testnet to sign in.");
      }
    }
    try {
      setPending("Connecting to MetaMask…");
      if (getConnection(config).status !== "connected") await connect();
      if (checkAccount().chainId !== 97)
        await switchChainAsync({ chainId: 97 });
      checkWallet();
      if (role === "admin") {
        setPending("Checking publisher access…");
        const authorized = await client.readContract({
          address: nft,
          abi: nftAbi,
          functionName: "hasRole",
          args: [publisherRole, requested],
        });
        if (!authorized) {
          throw Error(
            "This wallet needs the publisher role for Admin Studio. Choose Collector or use an authorized wallet.",
          );
        }
      }
      setPending("Confirm the sign-in message in MetaMask…");
      await verifyBrowserWallet(
        requested,
        (message) => signMessageAsync({ account: requested, message }),
        checkWallet,
        true,
      );
      router.replace("/" + role);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? ((cause as Error & { shortMessage?: string }).shortMessage ??
              cause.message)
          : "Could not complete wallet sign-in.",
      );
      setPending("");
    }
  }

  return (
    <div className="setup-page login-page">
      <header>
        <Link href="/" className="setup-back">
          <ArrowLeft size={17} /> MusicChain
        </Link>
      </header>
      <main className="login-main">
        <div className="login-title">
          <h1>
            Sign in<span>.</span>
          </h1>
          <p>
            Paste your MetaMask address and sign a message to verify that you
            own the wallet.
          </p>
        </div>
        {!nft ? (
          <section className="login-form">
            <p>
              Wallet sign-in becomes available after the Music NFT contract is
              linked.
            </p>
            {setupEnabled && (
              <Link className="setup-link primary" href="/setup/admin">
                Open Admin setup
              </Link>
            )}
          </section>
        ) : (
          <form className="login-form" onSubmit={enter}>
            <fieldset disabled={!!pending}>
              <legend>Dashboard</legend>
              <div className="login-roles">
                {roles.map(({ id, label, Icon }) => (
                  <label key={id}>
                    <input
                      type="radio"
                      name="role"
                      value={id}
                      checked={role === id}
                      onChange={() => {
                        setRole(id);
                        setError("");
                      }}
                    />
                    <Icon size={17} aria-hidden="true" /> {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="login-wallet">
              <label htmlFor="wallet-address">MetaMask wallet address</label>
              <input
                id="wallet-address"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                disabled={!!pending}
                value={wallet}
                onChange={(event) => {
                  setWallet(event.target.value);
                  setError("");
                }}
                placeholder="0x…"
              />
              {address && (
                <button
                  type="button"
                  className="link"
                  disabled={!!pending}
                  onClick={() => {
                    setWallet(address);
                    setError("");
                  }}
                >
                  Use connected address
                </button>
              )}
            </div>
            {error && (
              <p role="alert" className="setup-error">
                {error}
              </p>
            )}
            {pending && <p role="status">{pending}</p>}
            <button
              className="primary login-submit"
              disabled={!!pending || status === "reconnecting"}
            >
              <Wallet size={16} aria-hidden="true" /> Sign in with MetaMask
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
