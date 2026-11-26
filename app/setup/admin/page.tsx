import { headers } from "next/headers";
import AdminSetup from "../../../components/AdminSetup";
import SetupPage from "../../../components/SetupPage";
import { loadConfiguration, localSetupEnabled } from "../../../lib/config";

export const metadata = { title: "Admin setup · MusicChain" };

export default async function Page() {
  if (!localSetupEnabled((await headers()).get("host"))) {
    return (
      <SetupPage title="Admin setup">
        <section className="box">
          <p>Manage the deployment from the local MusicChain app.</p>
        </section>
      </SetupPage>
    );
  }
  const { settings, pinataJwt } = await loadConfiguration();
  return <AdminSetup settings={settings} pinataConfigured={!!pinataJwt} />;
}
