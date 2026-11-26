// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC721Holder} from "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";

interface ITestMarketplace {
    function list(uint256 tokenId, uint256 price) external;
    function buy(uint256 tokenId) external payable;
}

contract ReentrantSeller is ERC721Holder {
    ITestMarketplace private immutable market;
    IERC721 private immutable nft;
    bool public rejectPayment;
    bool public reentryBlocked;

    constructor(address collection, address marketplace) {
        nft = IERC721(collection);
        market = ITestMarketplace(marketplace);
    }

    function list(uint256 token, uint256 price) external {
        nft.approve(address(market), token);
        market.list(token, price);
    }

    function setRejectPayment(bool reject) external {
        rejectPayment = reject;
    }

    receive() external payable {
        require(!rejectPayment, "Test payment rejection");
        try market.buy{value: msg.value}(2) {
            revert("Nested purchase succeeded");
        } catch (bytes memory reason) {
            reentryBlocked = bytes4(reason) == bytes4(keccak256("ReentrancyGuardReentrantCall()"));
        }
    }
}
