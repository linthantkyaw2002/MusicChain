import "./style.css";
import Providers from "../components/Providers";
export const metadata = {
  title: "MusicChain · Independent music editions",
  description:
    "Collect and exchange limited music editions on BNB Smart Chain Testnet.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
