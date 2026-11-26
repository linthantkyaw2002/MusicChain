const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("Marketplace payment and callback security", function () {
  let nft, market, seller, buyer, artist;
  const amount = ethers.parseEther("0.01");

  beforeEach(async function () {
    [artist, buyer] = await ethers.getSigners();
    nft = await ethers.deployContract("MusicNFT", [2]);
    market = await ethers.deployContract("MusicMarketplace", [nft.target]);
    seller = await ethers.deployContract("ReentrantSeller", [
      nft.target,
      market.target,
    ]);
    await nft.mintRelease("ipfs://fixture", ethers.id("fixture terms"), 2);
    await nft["safeTransferFrom(address,address,uint256)"](
      artist.address,
      seller.target,
      1,
    );
    await seller.list(1, amount);
    await nft.approve(market.target, 2);
    await market.list(2, amount);
  });

  it("blocks a nested purchase during the seller payment and settles the original sale once", async function () {
    await market.connect(buyer).buy(1, { value: amount });
    assert.equal(await seller.reentryBlocked(), true);
    assert.equal(await nft.ownerOf(1), buyer.address);
    assert.equal(await nft.ownerOf(2), market.target);
    assert.equal(await market.totalSales(), 1n);
    assert.equal(await market.totalVolume(), amount);
  });

  it("restores the listing and escrowed token when the seller rejects payment", async function () {
    await seller.setRejectPayment(true);
    await assert.rejects(
      market.connect(buyer).buy(1, { value: amount }),
      /Payment failed/,
    );
    assert.equal(await nft.ownerOf(1), market.target);
    assert.equal((await market.listings(1)).seller, seller.target);
    assert.equal(await market.totalSales(), 0n);
    assert.equal(await market.totalVolume(), 0n);
  });
});
