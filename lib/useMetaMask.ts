"use client";

import { useConnect } from "wagmi";

export function useMetaMask() {
  const { connectors, connectAsync } = useConnect();
  return async () => {
    const connector =
      connectors.find((item) => item.id === "io.metamask") ?? connectors[0];
    if (!connector || !(await connector.getProvider())) {
      throw Error("Open MusicChain in a browser with MetaMask enabled.");
    }
    await connectAsync({ connector, chainId: 97 });
  };
}
