import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isAddress, zeroAddress, type Address } from "viem";

export type Settings = {
  admin?: Address;
  nft?: Address;
  market?: Address;
  previousMarkets?: Address[];
  trade?: Address;
  userA?: Address;
  userB?: Address;
  start: string;
};

export type StoredSettings = { settings: Settings; pinataJwt?: string };

const valid = (value?: string): Address | undefined =>
  value && isAddress(value) && value !== zeroAddress ? value : undefined;

export function localSettingsPath() {
  const directory =
    process.env.MUSICCHAIN_DATA_DIR || join(process.cwd(), ".musicchain");
  if (!isAbsolute(directory))
    throw Error("MUSICCHAIN_DATA_DIR must be an absolute path.");
  return join(directory, "settings.json");
}

export async function loadConfiguration(): Promise<
  StoredSettings & { savedPinataJwt?: string }
> {
  let saved: StoredSettings | undefined;
  try {
    if (process.env.MUSICCHAIN_LOCAL_SETUP !== "0") {
      saved = JSON.parse(await readFile(localSettingsPath(), "utf8"));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const settings = saved?.settings ?? {
    admin: valid(process.env.ADMIN_WALLET_ADDRESS),
    nft: valid(process.env.NFT_CONTRACT_ADDRESS),
    market: valid(process.env.MARKETPLACE_CONTRACT_ADDRESS),
    previousMarkets: (process.env.MUSICCHAIN_PREVIOUS_MARKETS || "")
      .split(",")
      .map((entry) => valid(entry.trim()))
      .filter(
        (address): address is Address =>
          address !== undefined &&
          address.toLowerCase() !==
            process.env.MARKETPLACE_CONTRACT_ADDRESS?.toLowerCase(),
      ),
    trade: valid(process.env.TRADE_CONTRACT_ADDRESS),
    userA: valid(process.env.DEMO_USER_A_ADDRESS),
    userB: valid(process.env.DEMO_USER_B_ADDRESS),
    start: process.env.DEPLOYMENT_BLOCK || "0",
  };
  return {
    settings,
    pinataJwt: saved?.pinataJwt || process.env.PINATA_JWT,
    savedPinataJwt: saved?.pinataJwt,
  };
}

export function localSetupEnabled(host: string | null) {
  return (
    process.env.MUSICCHAIN_LOCAL_SETUP === "1" &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? "")
  );
}
