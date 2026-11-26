import type { Address } from "viem";

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "MusicChain could not complete the request.");
  return data;
}

export const jsonBody = (data: object) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

let walletMutation: Promise<unknown> = Promise.resolve();

function mutateSession(operation: () => Promise<unknown>) {
  const pending = walletMutation.then(operation);
  walletMutation = pending.catch(() => {});
  return pending;
}

export function resetBrowserWallet() {
  return mutateSession(() => apiJson("/api/session", { method: "DELETE" }));
}

export async function verifyBrowserWallet(
  address: Address,
  sign: (message: string) => Promise<string>,
  checkWallet: () => void,
  fresh = false,
) {
  await walletMutation;
  checkWallet();
  if (!fresh) {
    const current = await apiJson<{ address: Address | null }>("/api/session");
    checkWallet();
    if (current.address?.toLowerCase() === address.toLowerCase()) return;
  }
  const challenge = await apiJson<{ nonce: string; message: string }>(
    "/api/session",
    jsonBody({ address }),
  );
  checkWallet();
  const signature = await sign(challenge.message);
  await mutateSession(async () => {
    checkWallet();
    await apiJson(
      "/api/session",
      jsonBody({ nonce: challenge.nonce, signature }),
    );
  });
  checkWallet();
}
