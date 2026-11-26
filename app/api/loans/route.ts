import { isAddress, zeroAddress } from "viem";
import {
  chain,
  historyChain,
  json,
  requireOrigin,
  sameWallet,
  ServiceError,
  serviceFailure,
  smallJson,
  tokenId,
} from "../../../lib/server-chain";
import { grantLoan, listLoans, revokeLoan } from "../../../lib/playback-access";
import { signedWallet } from "../../../lib/wallet-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { address, settings } = await signedWallet(request);
    if (
      !sameWallet(
        new URL(request.url).searchParams.get("wallet") ?? undefined,
        address,
      )
    )
      throw new ServiceError("Verify the active wallet.", 403);
    return json({
      loans: await listLoans(
        await chain(),
        settings.nft!,
        address,
        historyChain,
      ),
    });
  } catch (error) {
    return serviceFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireOrigin(request);
    const { address, settings } = await signedWallet(request);
    const { action, token, borrower, wallet } = await smallJson(request);
    if (typeof wallet !== "string" || !sameWallet(address, wallet))
      throw new ServiceError("Verify the active wallet.", 403);
    if (
      typeof borrower !== "string" ||
      !isAddress(borrower) ||
      borrower === zeroAddress
    )
      throw new ServiceError("Enter a valid borrower address.", 400);
    const id = tokenId(token);
    if (action === "revoke") {
      if (!revokeLoan(settings.nft!, id, address, borrower))
        throw new ServiceError("Loan not found.", 404);
      return json({ revoked: true });
    }
    if (action !== "grant") throw new ServiceError("Unknown loan action.", 400);
    const expires = await grantLoan(
      await chain(),
      { ...settings, nft: settings.nft! },
      id,
      address,
      borrower,
    );
    return json({ expires }, 201);
  } catch (error) {
    return serviceFailure(error);
  }
}
