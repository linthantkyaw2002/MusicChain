// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

abstract contract MusicEscrow is IERC721Receiver, ReentrancyGuard {
    IERC721 public immutable nft;

    constructor(address collection) {
        require(collection.code.length > 0, "Missing collection");
        nft = IERC721(collection);
    }

    function onERC721Received(address operator, address, uint256, bytes calldata)
        external view returns (bytes4)
    {
        require(msg.sender == address(nft) && operator == address(this), "Unsolicited deposit");
        return IERC721Receiver.onERC721Received.selector;
    }
}
