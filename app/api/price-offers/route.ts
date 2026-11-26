import { parseEther, type Address } from "viem";
import { marketAbi, nftAbi } from "../../../lib/abis";
import {
  configuredDeployment,
  marketListingHistory,
} from "../../../lib/market-index";
import {
  findAuthorization,
  listingKey,
  resolveOffer,
  type OfferActivity,
} from "../../../lib/offer-resolution";
import {
  isResaleSeller,
  offerReference,
  type PriceOffer,
} from "../../../lib/price-offers";
import {
  historyChain,
  json,
  requireOrigin,
  sameWallet,
  ServiceError,
  serviceFailure,
  smallJson,
  tokenId,
} from "../../../lib/server-chain";
import { store, transaction } from "../../../lib/store";
import { signedWallet, walletSession } from "../../../lib/wallet-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Deployment = ReturnType<typeof configuredDeployment>;
type ListingHistory = Awaited<ReturnType<typeof marketListingHistory>>;
type HistoryClient = Awaited<ReturnType<typeof historyChain>>;
type StoredOffer = Omit<PriceOffer, "outcome"> & OfferActivity;

function offerView(
  row: StoredOffer,
  outcome: PriceOffer["outcome"] = row.outcome ?? undefined,
  authorization?: string,
): PriceOffer {
  const { id, token, listing, seller, buyer, ask, amount, expires } = row;
  const status =
    outcome === "filled"
      ? "filled"
      : outcome
        ? "declined"
        : expires <= Date.now() && ["accepted", "pending"].includes(row.status)
          ? "expired"
          : authorization
            ? "accepted"
            : row.status;
  return {
    id,
    token,
    listing,
    seller,
    buyer,
    ask,
    amount,
    expires,
    status,
    outcome,
    authorization,
  };
}

function reconcile(row: StoredOffer, market: ListingHistory) {
  if (row.outcome || (row.status !== "pending" && row.status !== "accepted"))
    return offerView(row);
  const offer = { ...offerView(row), status: row.status };
  const history = market.forToken(row.token);
  const resolution = resolveOffer(offer, history, row, Date.now());
  if (!resolution)
    return offerView(row, undefined, findAuthorization(offer, history));
  if (resolution.block <= market.indexed) {
    transaction((db) => {
      const unchanged = db
        .prepare("SELECT status FROM price_offers WHERE id = ?")
        .get(row.id);
      if (unchanged?.status !== row.status) return;
      if (resolution.outcome !== "filled") {
        db.prepare(
          "UPDATE price_offers SET status = 'declined' WHERE id = ?",
        ).run(row.id);
      }
      db.prepare(
        "INSERT INTO price_offer_activity (offer_id, outcome) VALUES (?, ?) ON CONFLICT(offer_id) DO UPDATE SET outcome = excluded.outcome",
      ).run(row.id, resolution.outcome);
    });
  }
  return offerView(row, resolution.outcome);
}

async function editionAtListingHead(
  s: Deployment,
  token: bigint,
  client: HistoryClient,
  listings: ListingHistory,
) {
  const blockNumber = listings.head.number;
  const nft = { address: s.nft, abi: nftAbi, blockNumber } as const;
  const market = { address: s.market, abi: marketAbi, blockNumber } as const;
  const [release, [seller, ask]] = await Promise.all([
    client.readContract({ ...nft, functionName: "releaseOf", args: [token] }),
    client.readContract({ ...market, functionName: "listings", args: [token] }),
  ]);
  if (release === 0n) throw new ServiceError("Edition not found.", 404);
  const [owner, [publisher]] = await Promise.all([
    client.readContract({ ...nft, functionName: "ownerOf", args: [token] }),
    client.readContract({ ...nft, functionName: "releases", args: [release] }),
  ]);
  return { owner, publisher, seller, ask };
}

function identifyResale(
  s: Deployment,
  token: bigint,
  edition: Awaited<ReturnType<typeof editionAtListingHead>>,
  listings: ListingHistory,
) {
  const { owner, publisher, seller, ask } = edition;
  if (
    !ask ||
    !sameWallet(owner, s.market) ||
    !isResaleSeller(seller, publisher, s.admin)
  ) {
    throw new ServiceError(
      "Price offers are only available on active collector resales.",
      409,
    );
  }
  const latest = listings
    .forToken(String(token))
    .findLast((event) => event.event !== "OfferAuthorized");
  if (
    latest?.event !== "Listed" ||
    !sameWallet(latest.wallet_a ?? undefined, seller) ||
    latest.value !== String(ask)
  ) {
    throw new ServiceError(
      "The listing changed. Refresh before sending an offer.",
      409,
    );
  }
  return { seller, ask, listing: listingKey(latest) };
}

function scope(s: Deployment) {
  return [s.nft.toLowerCase(), s.market.toLowerCase()] as const;
}

async function requireOfferCheckout(client: HistoryClient, market: Address) {
  const version = await client
    .readContract({
      address: market,
      abi: marketAbi,
      functionName: "offerCheckoutVersion",
    })
    .catch(() => 0n);
  if (version !== 1n) {
    throw new ServiceError(
      "This marketplace needs the buyer-only checkout upgrade to accept price offers.",
      409,
    );
  }
}

async function recentOffers(s: Deployment, address: Address) {
  const wallet = address.toLowerCase();
  const rows = store()
    .prepare(
      `
    SELECT offers.*, activity.cancel_hash, activity.prepared_until, activity.outcome
    FROM price_offers offers LEFT JOIN price_offer_activity activity ON activity.offer_id = offers.id
    WHERE offers.collection = ? AND offers.market = ? AND (offers.buyer = ? OR offers.seller = ?)
    ORDER BY CASE WHEN activity.outcome IS NULL AND offers.status IN ('pending','accepted') AND offers.expires > ? THEN 0 ELSE 1 END, offers.id DESC LIMIT 100
  `,
    )
    .all(...scope(s), wallet, wallet, Date.now()) as StoredOffer[];
  if (
    !rows.some(
      (row) => !row.outcome && ["pending", "accepted"].includes(row.status),
    )
  )
    return rows.map((row) => offerView(row));
  const market = await marketListingHistory(await historyChain(), s);
  return rows.map((row) => reconcile(row, market));
}

function offerAmount(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{1,24}(\.\d{1,18})?$/.test(value.trim())
  ) {
    throw new ServiceError("Enter a valid price in tBNB.", 400);
  }
  const amount = parseEther(value.trim());
  if (!amount) throw new ServiceError("Enter a price greater than zero.", 400);
  return amount;
}

async function sendOffer(
  s: Deployment,
  buyer: Address,
  body: Record<string, unknown>,
) {
  const token = tokenId(body.token);
  const amount = offerAmount(body.amount);
  const expectedAsk = tokenId(body.ask);
  const client = await historyChain();
  await requireOfferCheckout(client, s.market);
  const listings = await marketListingHistory(client, s);
  const current = identifyResale(
    s,
    token,
    await editionAtListingHead(s, token, client, listings),
    listings,
  );
  if (
    typeof body.seller !== "string" ||
    !sameWallet(body.seller, current.seller) ||
    expectedAsk !== current.ask
  ) {
    throw new ServiceError(
      "The asking price or seller changed. Refresh the listing.",
      409,
    );
  }
  if (sameWallet(buyer, current.seller))
    throw new ServiceError("You already own this listing.", 403);
  if (amount >= current.ask)
    throw new ServiceError(
      "Offer less than the asking price, or use Buy edition.",
      400,
    );
  const id = transaction((db) => {
    const key = [
      ...scope(s),
      String(token),
      current.listing,
      buyer.toLowerCase(),
    ] as const;
    db.prepare(
      "UPDATE price_offers SET status = 'expired' WHERE collection = ? AND market = ? AND token = ? AND listing = ? AND buyer = ? AND expires <= ? AND status IN ('pending','accepted')",
    ).run(...key, Date.now());
    if (
      db
        .prepare(
          "SELECT id FROM price_offers WHERE collection = ? AND market = ? AND token = ? AND listing = ? AND buyer = ? AND status IN ('pending','accepted')",
        )
        .get(...key)
    ) {
      throw new ServiceError("You already have an offer on this listing.", 409);
    }
    return Number(
      db
        .prepare(
          "INSERT INTO price_offers (collection, market, token, listing, buyer, seller, ask, amount, expires, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
        )
        .run(
          ...key,
          current.seller.toLowerCase(),
          String(current.ask),
          String(amount),
          Date.now() + 86400000,
        ).lastInsertRowid,
    );
  });
  return json({ id }, 201);
}

export async function GET(request: Request) {
  try {
    const { address, settings } = await walletSession(request);
    const wallet = new URL(request.url).searchParams.get("wallet");
    if (!address || !sameWallet(wallet ?? undefined, address))
      return json({ authenticated: false, offers: [] });
    return json({
      authenticated: true,
      offers: await recentOffers(configuredDeployment(settings), address),
    });
  } catch (error) {
    return serviceFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireOrigin(request);
    const { address, settings } = await signedWallet(request);
    const body = await smallJson(request);
    if (typeof body.wallet !== "string" || !sameWallet(body.wallet, address)) {
      throw new ServiceError("Verify the active wallet.", 403);
    }
    const s = configuredDeployment(settings);
    if (body.action === "send") return await sendOffer(s, address, body);
    if (
      typeof body.id !== "number" ||
      !Number.isSafeInteger(body.id) ||
      body.id < 1
    ) {
      throw new ServiceError("Invalid offer.", 400);
    }
    const row = store()
      .prepare(
        "SELECT offers.*, activity.cancel_hash, activity.prepared_until, activity.outcome FROM price_offers offers LEFT JOIN price_offer_activity activity ON activity.offer_id = offers.id WHERE offers.collection = ? AND offers.market = ? AND offers.id = ? AND (offers.buyer = ? OR offers.seller = ?)",
      )
      .get(
        ...scope(s),
        body.id,
        address.toLowerCase(),
        address.toLowerCase(),
      ) as StoredOffer | undefined;
    if (!row) throw new ServiceError("Offer not found.", 404);
    const seller = sameWallet(row.seller, address);
    const action = body.action;
    if (action !== "decline" && action !== "withdraw" && action !== "prepare") {
      throw new ServiceError("Unknown offer action.", 400);
    }
    if (action === "withdraw" ? seller : !seller) {
      throw new ServiceError("This wallet cannot take that action.", 403);
    }
    if (row.expires <= Date.now()) {
      throw new ServiceError("This offer has expired.", 409);
    }
    if (row.outcome || row.status !== "pending") {
      throw new ServiceError("This offer is already closed.", 409);
    }
    const client = await historyChain();
    if (action === "prepare") await requireOfferCheckout(client, s.market);
    const listings = await marketListingHistory(client, s);
    const current = reconcile(row, listings);
    if (
      current.outcome ||
      current.authorization ||
      current.status !== "pending"
    ) {
      throw new ServiceError(
        "This offer is already closed or authorized.",
        409,
      );
    }
    if (action === "prepare") {
      const token = BigInt(row.token);
      const edition = await editionAtListingHead(s, token, client, listings);
      if (identifyResale(s, token, edition, listings).listing !== row.listing) {
        throw new ServiceError(
          "The original listing changed. Ask the buyer to make a new offer.",
          409,
        );
      }
      const market = {
        address: s.market,
        abi: marketAbi,
        blockNumber: listings.head.number,
      } as const;
      const [number, [, , activeUntil]] = await Promise.all([
        client.readContract({
          ...market,
          functionName: "listingNumber",
          args: [token],
        }),
        client.readContract({
          ...market,
          functionName: "authorizedOffers",
          args: [token],
        }),
      ]);
      if (activeUntil > listings.head.timestamp) {
        throw new ServiceError(
          "This edition already has an active buyer price.",
          409,
        );
      }
      const requestedExpiry = BigInt(Math.floor(row.expires / 1000));
      const chainLimit = listings.head.timestamp + 86400n;
      const expiresAt =
        requestedExpiry < chainLimit ? requestedExpiry : chainLimit;
      if (expiresAt <= listings.head.timestamp) {
        throw new ServiceError("This offer has expired.", 409);
      }
      return json({
        number: String(number),
        token: row.token,
        seller: row.seller,
        buyer: row.buyer,
        amount: row.amount,
        expiresAt: String(expiresAt),
        reference: offerReference(current),
      });
    }
    const status = action === "decline" ? "declined" : "withdrawn";
    const updated = store()
      .prepare(
        "UPDATE price_offers SET status = ? WHERE id = ? AND status = 'pending' AND expires > ?",
      )
      .run(status, row.id, Date.now());
    if (!updated.changes)
      throw new ServiceError("The offer changed. Refresh the list.", 409);
    return json({ status });
  } catch (error) {
    return serviceFailure(error);
  }
}
