// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {MusicEscrow} from "./MusicEscrow.sol";

contract MusicMarketplace is MusicEscrow {
    struct Listing { address seller; uint256 price; }
    struct AuthorizedOffer { address buyer; uint256 price; uint256 expiresAt; bytes32 offerRef; }
    mapping(uint256 => Listing) public listings;
    mapping(uint256 => uint256) public listingNumber;
    mapping(uint256 => AuthorizedOffer) public authorizedOffers;
    uint256 public constant offerCheckoutVersion = 1;
    uint256 public totalSales;
    uint256 public totalVolume;
    event Listed(uint256 indexed tokenId, address indexed seller, uint256 price);
    event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 price);
    event ListingCancelled(uint256 indexed tokenId, address indexed seller);
    event OfferAuthorized(uint256 indexed tokenId, address indexed buyer, bytes32 indexed offerRef, uint256 price, uint256 expiresAt);

    constructor(address collection) MusicEscrow(collection) {}

    function list(uint256 tokenId, uint256 price) external nonReentrant {
        require(price > 0 && listings[tokenId].seller == address(0), "Invalid listing");
        require(nft.ownerOf(tokenId) == msg.sender, "Only owner");
        listings[tokenId] = Listing(msg.sender, price);
        ++listingNumber[tokenId];
        nft.safeTransferFrom(msg.sender, address(this), tokenId);
        emit Listed(tokenId, msg.sender, price);
    }

    function cancel(uint256 tokenId) external nonReentrant {
        require(listings[tokenId].seller == msg.sender, "Only seller");
        delete listings[tokenId];
        delete authorizedOffers[tokenId];
        nft.safeTransferFrom(address(this), msg.sender, tokenId);
        emit ListingCancelled(tokenId, msg.sender);
    }

    function buy(uint256 tokenId) external payable nonReentrant {
        Listing memory item = listings[tokenId];
        require(item.seller != address(0) && item.seller != msg.sender, "Unavailable");
        require(msg.value == item.price, "Incorrect price");
        _settle(tokenId, item.seller);
    }

    function authorizeOffer(
        uint256 tokenId, uint256 number, address buyer, uint256 price, uint256 expiresAt, bytes32 offerRef
    ) external nonReentrant {
        Listing memory item = listings[tokenId];
        require(item.seller == msg.sender, "Only seller");
        require(number == listingNumber[tokenId], "Listing changed");
        require(buyer != address(0) && buyer != msg.sender && offerRef != bytes32(0), "Invalid buyer or offer");
        require(price > 0 && price < item.price, "Invalid offer price");
        require(expiresAt > block.timestamp && expiresAt <= block.timestamp + 1 days, "Invalid offer expiry");
        require(authorizedOffers[tokenId].expiresAt <= block.timestamp, "Offer already active");
        authorizedOffers[tokenId] = AuthorizedOffer(buyer, price, expiresAt, offerRef);
        emit OfferAuthorized(tokenId, buyer, offerRef, price, expiresAt);
    }

    function buyAtOfferPrice(uint256 tokenId, uint256 number, bytes32 offerRef) external payable nonReentrant {
        require(number == listingNumber[tokenId], "Listing changed");
        AuthorizedOffer memory offer = authorizedOffers[tokenId];
        require(offer.buyer == msg.sender, "Only offer buyer");
        require(offer.offerRef == offerRef, "Offer changed");
        require(offer.expiresAt > block.timestamp, "Offer expired");
        require(msg.value == offer.price, "Incorrect offer price");
        _settle(tokenId, listings[tokenId].seller);
    }

    function _settle(uint256 tokenId, address seller) private {
        delete listings[tokenId];
        delete authorizedOffers[tokenId];
        ++totalSales;
        totalVolume += msg.value;
        nft.safeTransferFrom(address(this), msg.sender, tokenId);
        (bool paid,) = payable(seller).call{value: msg.value}("");
        require(paid, "Payment failed");
        emit Sold(tokenId, seller, msg.sender, msg.value);
    }
}
