import { keccak256, parseAbi, toBytes } from "viem";

export const publisherRole = keccak256(toBytes("PUBLISHER_ROLE"));

export const nftAbi = parseAbi([
  "function PUBLISHER_ROLE() view returns (bytes32)",
  "function hasRole(bytes32 role,address account) view returns (bool)",
  "function maxEditions() view returns (uint256)",
  "function releaseCount() view returns (uint256)",
  "function tokenCount() view returns (uint256)",
  "function releases(uint256) view returns (address publisher,string metadataURI,bytes32 termsHash,uint256 supply)",
  "function releaseOf(uint256) view returns (uint256)",
  "function editionOf(uint256) view returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner,address operator) view returns (bool)",
  "function approve(address to,uint256 tokenId)",
  "function safeTransferFrom(address from,address to,uint256 tokenId)",
  "function mintRelease(string metadataURI,bytes32 termsHash,uint256 supply) returns (uint256 id)",
  "event ReleaseMinted(uint256 indexed releaseId,address indexed publisher,uint256 firstToken,uint256 supply,bytes32 termsHash)",
  "event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)",
  "event Approval(address indexed owner,address indexed approved,uint256 indexed tokenId)",
]);
export const marketAbi = parseAbi([
  "function nft() view returns (address)",
  "function listings(uint256 tokenId) view returns (address seller,uint256 price)",
  "function offerCheckoutVersion() view returns (uint256)",
  "function listingNumber(uint256 tokenId) view returns (uint256)",
  "function authorizedOffers(uint256 tokenId) view returns (address buyer,uint256 price,uint256 expiresAt,bytes32 offerRef)",
  "function authorizeOffer(uint256 tokenId,uint256 number,address buyer,uint256 price,uint256 expiresAt,bytes32 offerRef)",
  "function buyAtOfferPrice(uint256 tokenId,uint256 number,bytes32 offerRef) payable",
  "function list(uint256 tokenId,uint256 price)",
  "function buy(uint256 tokenId) payable",
  "function cancel(uint256 tokenId)",
  "function totalSales() view returns (uint256)",
  "function totalVolume() view returns (uint256)",
  "event Listed(uint256 indexed tokenId,address indexed seller,uint256 price)",
  "event Sold(uint256 indexed tokenId,address indexed seller,address indexed buyer,uint256 price)",
  "event ListingCancelled(uint256 indexed tokenId,address indexed seller)",
  "event OfferAuthorized(uint256 indexed tokenId,address indexed buyer,bytes32 indexed offerRef,uint256 price,uint256 expiresAt)",
]);
export const tradeAbi = parseAbi([
  "function nft() view returns (address)",
  "function offerCount() view returns (uint256)",
  "function offers(uint256 id) view returns (address maker,address taker,uint256 offered,uint256 requested,uint256 expiresAt,uint8 status)",
  "function propose(uint256 offered,uint256 requested,address taker,uint256 expiresAt)",
  "function accept(uint256 id)",
  "function cancel(uint256 id)",
  "function reject(uint256 id)",
  "event Offered(uint256 indexed offerId,address indexed maker,address indexed taker,uint256 offered,uint256 requested,uint256 expiresAt)",
  "event OfferClosed(uint256 indexed offerId,address indexed maker,address indexed taker,uint8 status)",
]);
