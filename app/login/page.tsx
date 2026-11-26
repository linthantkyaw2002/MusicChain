import { headers } from "next/headers";
import Login from "../../components/Login";
import { loadConfiguration, localSetupEnabled } from "../../lib/config";

export const metadata = { title: "Sign in · MusicChain" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>;
}) {
  const [{ settings }, requestHeaders, { role }] = await Promise.all([
    loadConfiguration(),
    headers(),
    searchParams,
  ]);
  return (
    <Login
      nft={settings.nft}
      setupEnabled={localSetupEnabled(requestHeaders.get("host"))}
      initialRole={role === "admin" ? "admin" : "collector"}
    />
  );
}
