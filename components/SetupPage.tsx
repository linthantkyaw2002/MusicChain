"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useAccount, useDisconnect, useSwitchChain } from "wagmi";
import { ArrowLeft, Wallet } from "lucide-react";
import { useMetaMask } from "../lib/useMetaMask";

export default function SetupPage({
  title,
  children,
  showWallet = true,
}: {
  title: string;
  children: ReactNode;
  showWallet?: boolean;
}) {
  const { address, chainId } = useAccount();
  const connectWallet = useMetaMask();
  const [isPending, setPending] = useState(false);
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const [error, setError] = useState("");

  async function connect() {
    setError("");
    setPending(true);
    try {
      await connectWallet();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not connect the wallet.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="setup-page">
      <header>
        <Link href="/" className="setup-back">
          <ArrowLeft size={17} /> MusicChain
        </Link>
        {showWallet && (
          <button
            className="wallet"
            disabled={isPending}
            onClick={() => (address ? disconnect() : void connect())}
          >
            <Wallet size={17} />
            {address
              ? address.slice(0, 6) + "…" + address.slice(-4)
              : "Connect MetaMask"}
          </button>
        )}
      </header>
      <article>
        <h1>
          {title}
          <span>.</span>
        </h1>
        {error && (
          <p className="setup-error" role="alert">
            {error}
          </p>
        )}
        {showWallet && address && chainId !== 97 && (
          <button
            type="button"
            onClick={() =>
              switchChainAsync({ chainId: 97 }).catch((cause) =>
                setError(cause.message),
              )
            }
          >
            Switch to BSC Testnet
          </button>
        )}
        {children}
      </article>
    </div>
  );
}
