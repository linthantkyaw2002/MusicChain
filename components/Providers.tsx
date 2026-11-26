"use client";
import { useEffect, useState } from "react";
import { createConfig, WagmiProvider, http } from "wagmi";
import { watchConnection } from "wagmi/actions";
import { injected } from "wagmi";
import { resetBrowserWallet } from "../lib/browser-wallet";
import { bscTestnet } from "wagmi/chains";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const config = createConfig({
  chains: [bscTestnet],
  connectors: [injected()],
  transports: {
    [bscTestnet.id]: http("https://bsc-testnet-dataseed.bnbchain.org"),
  },
  ssr: true,
});
export default function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient());
  useEffect(
    () =>
      watchConnection(config, {
        onChange(next, previous) {
          if (!previous.address || next.address === previous.address) return;
          client.removeQueries({ queryKey: ["trade-feed"] });
          client.removeQueries({ queryKey: ["playback-loans"] });
          client.removeQueries({ queryKey: ["price-offers"] });
          client.removeQueries({ queryKey: ["market-history"] });
          void resetBrowserWallet().catch(() => {});
        },
      }),
    [client],
  );
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
