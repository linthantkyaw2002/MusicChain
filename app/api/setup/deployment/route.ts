import { localSetupEnabled } from "../../../../lib/config";
import nft from "../../../../contracts/artifacts/contracts/contracts/MusicNFT.sol/MusicNFT.json";
import market from "../../../../contracts/artifacts/contracts/contracts/MusicMarketplace.sol/MusicMarketplace.json";
import trade from "../../../../contracts/artifacts/contracts/contracts/MusicTrade.sol/MusicTrade.json";

export function GET(request: Request) {
  if (!localSetupEnabled(request.headers.get("host"))) {
    return Response.json(
      { error: "Open MusicChain at its local app URL." },
      { status: 403 },
    );
  }
  const cap = Number(process.env.MAX_EDITIONS || 10);
  const maxEditions = Number.isInteger(cap) && cap >= 1 && cap <= 50 ? cap : 10;
  return Response.json({
    nft: nft.bytecode,
    market: market.bytecode,
    trade: trade.bytecode,
    maxEditions,
  });
}
