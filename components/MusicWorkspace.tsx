import { headers } from "next/headers";
import Studio, { type Workspace } from "./Studio";
import { loadConfiguration, localSetupEnabled } from "../lib/config";

export default async function MusicWorkspace({
  workspace,
}: {
  workspace: Workspace;
}) {
  const { settings, pinataJwt } = await loadConfiguration();
  return (
    <Studio
      workspace={workspace}
      settings={settings}
      setupEnabled={localSetupEnabled((await headers()).get("host"))}
      uploadsConfigured={workspace === "admin" && !!pinataJwt}
    />
  );
}
