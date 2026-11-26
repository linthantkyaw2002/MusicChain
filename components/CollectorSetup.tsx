"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useAccount, useConfig } from "wagmi";
import { getAccount } from "wagmi/actions";
import { isAddress, isAddressEqual, type Address } from "viem";
import SetupPage from "./SetupPage";
import { collectorKey, savedCollectorName } from "../lib/collector";

export default function CollectorSetup() {
  const { address } = useAccount();
  return (
    <SetupPage title="Collector setup">
      <CollectorForm key={address ?? "disconnected"} connected={address} />
    </SetupPage>
  );
}

function CollectorForm({ connected }: { connected?: Address }) {
  const [initialName] = useState(() => savedCollectorName(connected));
  const [address, setAddress] = useState(
    initialName !== null ? connected || "" : "",
  );
  const [name, setName] = useState(initialName || "");
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);
  const config = useConfig();

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const account = getAccount(config).address;
    const entered = address.trim();
    if (!account) {
      setMessage("Connect your MetaMask wallet to save your setup.");
      return;
    }
    if (!isAddress(entered) || !isAddressEqual(entered, account)) {
      setMessage("Paste the address of your connected MetaMask account.");
      return;
    }
    try {
      localStorage.setItem(collectorKey(account), name.trim());
      setSaved(true);
      setMessage("Collector setup saved for this wallet.");
    } catch {
      setMessage("This browser could not save your setup.");
    }
  }

  return (
    <form className="setup-form" onSubmit={save}>
      <fieldset>
        <legend>Your wallet</legend>
        <p>
          Connect your MetaMask account, then paste its public address. Your
          display name is saved in this browser for this wallet.
        </p>
        <label>
          MetaMask address
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        {connected && (
          <button type="button" onClick={() => setAddress(connected)}>
            Use connected address
          </button>
        )}
        <label>
          Display name (optional)
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. User A"
            maxLength={40}
          />
        </label>
      </fieldset>
      {message && (
        <p
          role={saved ? "status" : "alert"}
          className={saved ? undefined : "setup-error"}
        >
          {message}
        </p>
      )}
      <div className="setup-actions">
        <button className="primary" type="submit">
          Save my setup
        </button>
        {saved && (
          <Link className="setup-link" href="/collector">
            Open Collector Dashboard
          </Link>
        )}
      </div>
    </form>
  );
}
