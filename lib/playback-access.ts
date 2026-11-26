import { parseAbiItem, type Address } from "viem";
import { nftAbi } from "./abis";
import type { Settings } from "./config";
import { chain, sameWallet, ServiceError } from "./server-chain";
import { store } from "./store";

type Chain = Awaited<ReturnType<typeof chain>>;
type Loan = {
  lender: Address;
  borrower: Address;
  block: string;
  block_hash: string;
  expires: number;
  token: string;
};

export async function tokenOwner(
  client: Chain,
  nft: Address,
  id: bigint,
  blockNumber?: bigint,
) {
  const token = { address: nft, abi: nftAbi, blockNumber } as const;
  const count = await client.readContract({
    ...token,
    functionName: "tokenCount",
  });
  if (id > count) throw new ServiceError("Edition not found.", 404);
  return client.readContract({ ...token, functionName: "ownerOf", args: [id] });
}

export async function allowPlayback(
  client: Chain,
  s: Settings & { nft: Address },
  id: bigint,
  address: Address,
  history = async () => client,
) {
  const owner = await tokenOwner(client, s.nft, id);
  if (sameWallet(owner, s.market) || sameWallet(owner, s.trade)) {
    throw new ServiceError(
      "Full playback is paused while this edition is held in escrow.",
      403,
    );
  }
  if (sameWallet(owner, address)) return;

  const loan = store()
    .prepare(
      "SELECT lender, borrower, token, block, block_hash, expires FROM playback_loans WHERE collection = ? AND token = ? AND borrower = ? AND expires > ?",
    )
    .get(s.nft.toLowerCase(), String(id), address.toLowerCase(), Date.now()) as
    Loan | undefined;
  if (loan && (await loanStillValid(client, s.nft, loan, owner, history)))
    return;
  throw new ServiceError(
    "Full playback requires a current NFT or playback loan for this release.",
    403,
  );
}

const transferEvent = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
);

async function loanStillValid(
  client: Chain,
  nft: Address,
  loan: Loan,
  owner: Address,
  history: () => Promise<Chain>,
) {
  if (!sameWallet(owner, loan.lender) || loan.expires <= Date.now())
    return false;
  const head = await client.getBlock({ blockTag: "latest" });
  const start = BigInt(loan.block);
  const token = BigInt(loan.token);
  if (
    head.number < start ||
    !sameWallet(await tokenOwner(client, nft, token, head.number), loan.lender)
  ) {
    return false;
  }
  const logsClient = await history();
  const [indexedHead, grantBlock] = await Promise.all([
    logsClient.getBlock({ blockNumber: head.number }),
    logsClient.getBlock({ blockNumber: start }),
  ]);
  if (indexedHead.hash !== head.hash || grantBlock.hash !== loan.block_hash)
    return false;
  for (
    let fromBlock = start + 1n;
    fromBlock <= head.number;
    fromBlock += 1000n
  ) {
    const end = fromBlock + 999n;
    const logs = await logsClient.getLogs({
      address: nft,
      event: transferEvent,
      args: { tokenId: token },
      fromBlock,
      toBlock: end < head.number ? end : head.number,
    });
    if (logs.length) return false;
  }
  return Date.now() < loan.expires;
}

export async function listLoans(
  client: Chain,
  collection: Address,
  wallet: Address,
  history = async () => client,
) {
  const loans = store()
    .prepare(
      "SELECT token, lender, borrower, expires, block, block_hash FROM playback_loans WHERE collection = ? AND (lender = ? OR borrower = ?) AND expires > ? ORDER BY expires",
    )
    .all(
      collection.toLowerCase(),
      wallet.toLowerCase(),
      wallet.toLowerCase(),
      Date.now(),
    ) as Loan[];
  let archive: Promise<Chain> | undefined;
  const active = await Promise.all(
    loans.map(async (loan) => {
      const owner = await tokenOwner(client, collection, BigInt(loan.token));
      if (
        !(await loanStillValid(
          client,
          collection,
          loan,
          owner,
          () => (archive ??= history()),
        ))
      )
        return null;
      const { token, lender, borrower, expires } = loan;
      return { token, lender, borrower, expires };
    }),
  );
  return active.filter((loan) => loan !== null);
}

export async function grantLoan(
  client: Chain,
  s: Settings & { nft: Address },
  token: bigint,
  lender: Address,
  borrower: Address,
) {
  if (
    sameWallet(borrower, lender) ||
    [s.nft, s.market, s.trade].some((address) => sameWallet(address, borrower))
  ) {
    throw new ServiceError("Enter a different borrower wallet.", 400);
  }
  const head = await client.getBlock({ blockTag: "latest" });
  const owner = await tokenOwner(client, s.nft, token, head.number);
  if (!sameWallet(owner, lender))
    throw new ServiceError(
      "Only the current owner can authorize playback.",
      403,
    );
  const expires = Date.now() + 3600_000;
  store()
    .prepare(
      "INSERT INTO playback_loans VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(collection, token, borrower) DO UPDATE SET lender=excluded.lender, block=excluded.block, block_hash=excluded.block_hash, expires=excluded.expires",
    )
    .run(
      s.nft.toLowerCase(),
      String(token),
      borrower.toLowerCase(),
      lender.toLowerCase(),
      String(head.number),
      head.hash,
      expires,
    );
  return expires;
}

export function revokeLoan(
  collection: Address,
  token: bigint,
  lender: Address,
  borrower: Address,
) {
  return store()
    .prepare(
      "DELETE FROM playback_loans WHERE collection = ? AND token = ? AND lender = ? AND borrower = ?",
    )
    .run(
      collection.toLowerCase(),
      String(token),
      lender.toLowerCase(),
      borrower.toLowerCase(),
    ).changes;
}
