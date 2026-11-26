// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {MusicEscrow} from "./MusicEscrow.sol";

contract MusicTrade is MusicEscrow {
    enum Status { None, Open, Settled, Cancelled, Rejected }
    struct Offer { address maker; address taker; uint256 offered; uint256 requested; uint256 expiresAt; Status status; }
    mapping(uint256 => Offer) public offers;
    uint256 public offerCount;

    event Offered(uint256 indexed offerId, address indexed maker, address indexed taker, uint256 offered, uint256 requested, uint256 expiresAt);
    event OfferClosed(uint256 indexed offerId, address indexed maker, address indexed taker, Status status);

    constructor(address collection) MusicEscrow(collection) {}

    function propose(uint256 offered, uint256 requested, address taker, uint256 expiresAt) external nonReentrant {
        require(taker != msg.sender && taker != address(this) && offered != requested, "Invalid swap");
        require(expiresAt > block.timestamp, "Invalid expiry");
        require(nft.ownerOf(offered) == msg.sender && nft.ownerOf(requested) == taker, "Wrong owner");
        uint256 id = ++offerCount;
        offers[id] = Offer(msg.sender, taker, offered, requested, expiresAt, Status.Open);
        nft.safeTransferFrom(msg.sender, address(this), offered);
        emit Offered(id, msg.sender, taker, offered, requested, expiresAt);
    }

    function accept(uint256 id) external nonReentrant {
        Offer storage item = offers[id];
        require(item.taker == msg.sender, "Only targeted recipient");
        require(item.status == Status.Open, "Offer closed");
        require(block.timestamp < item.expiresAt, "Offer expired");
        require(nft.ownerOf(item.requested) == msg.sender, "Requested NFT moved");
        item.status = Status.Settled;
        nft.safeTransferFrom(msg.sender, item.maker, item.requested);
        nft.safeTransferFrom(address(this), msg.sender, item.offered);
        emit OfferClosed(id, item.maker, item.taker, Status.Settled);
    }

    function cancel(uint256 id) external nonReentrant {
        require(offers[id].maker == msg.sender, "Only maker");
        _returnDeposit(id, Status.Cancelled);
    }

    function reject(uint256 id) external nonReentrant {
        require(offers[id].taker == msg.sender, "Only targeted recipient");
        _returnDeposit(id, Status.Rejected);
    }

    function _returnDeposit(uint256 id, Status status) private {
        Offer storage item = offers[id];
        require(item.status == Status.Open, "Offer closed");
        item.status = status;
        nft.safeTransferFrom(address(this), item.maker, item.offered);
        emit OfferClosed(id, item.maker, item.taker, status);
    }
}
