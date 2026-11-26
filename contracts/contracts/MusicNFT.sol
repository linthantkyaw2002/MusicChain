// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract MusicNFT is ERC721, AccessControl, ReentrancyGuard {
    bytes32 public constant PUBLISHER_ROLE = keccak256("PUBLISHER_ROLE");

    struct Release { address publisher; string metadataURI; bytes32 termsHash; uint256 supply; }
    uint256 public immutable maxEditions;
    uint256 public releaseCount;
    uint256 public tokenCount;
    mapping(uint256 => Release) public releases;
    mapping(uint256 => uint256) public releaseOf;
    mapping(uint256 => uint256) public editionOf;
    mapping(bytes32 => bool) private registered;

    event ReleaseMinted(uint256 indexed releaseId, address indexed publisher, uint256 firstToken, uint256 supply, bytes32 termsHash);

    constructor(uint256 limit) ERC721("MusicChain Edition", "MUSIC") {
        require(limit > 0 && limit <= 50, "Invalid edition cap");
        maxEditions = limit;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(PUBLISHER_ROLE, msg.sender);
    }

    function mintRelease(string calldata metadataURI, bytes32 termsHash, uint256 supply)
        external onlyRole(PUBLISHER_ROLE) nonReentrant returns (uint256 id)
    {
        require(supply > 0 && supply <= maxEditions, "Invalid supply");
        require(bytes(metadataURI).length > 0 && termsHash != bytes32(0), "Missing release information");
        bytes32 key = keccak256(bytes(metadataURI));
        require(!registered[key], "Release already registered");
        registered[key] = true;
        id = ++releaseCount;
        releases[id] = Release(msg.sender, metadataURI, termsHash, supply);
        uint256 first = tokenCount + 1;
        for (uint256 edition = 1; edition <= supply; ++edition) {
            uint256 token = ++tokenCount;
            releaseOf[token] = id;
            editionOf[token] = edition;
            _safeMint(msg.sender, token);
        }
        emit ReleaseMinted(id, msg.sender, first, supply, termsHash);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return releases[releaseOf[tokenId]].metadataURI;
    }

    function supportsInterface(bytes4 id) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(id);
    }
}
