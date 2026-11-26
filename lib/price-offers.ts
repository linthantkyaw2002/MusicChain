import { keccak256, toBytes, zeroAddress } from "viem";
import type { Address } from "viem";

export type PriceOffer = {
  id: number;
  token: string;
  listing: string;
  seller: Address;
  buyer: Address;
  ask: string;
  amount: string;
  expires: number;
  status:
    "pending" | "accepted" | "declined" | "withdrawn" | "expired" | "filled";
  authorization?: string;
  outcome?: "filled" | "listing_cancelled" | "sold" | "listing_changed";
};

export function offerReference(offer: PriceOffer) {
  return keccak256(
    toBytes(
      JSON.stringify([
        offer.id,
        offer.listing,
        offer.buyer,
        offer.amount,
        offer.expires,
      ]),
    ),
  );
}

export function isResaleSeller(
  seller: Address,
  publisher?: Address,
  admin?: Address,
) {
  const address = seller.toLowerCase();
  return (
    !!publisher &&
    address !== zeroAddress &&
    address !== publisher.toLowerCase() &&
    address !== admin?.toLowerCase()
  );
}
