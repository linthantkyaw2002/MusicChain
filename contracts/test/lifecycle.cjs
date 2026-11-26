const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("MusicChain ownership lifecycle", function () {
  let artist, a, b, nft, market, trade, marketAddress, tradeAddress;
  const terms = ethers.id("Personal-use collectible");
  const price = ethers.parseEther("0.01");
  const resale = ethers.parseEther("0.015");
  const edition = async (owner, to, token) =>
    nft
      .connect(owner)
      ["safeTransferFrom(address,address,uint256)"](owner.address, to, token);
  const list = async (owner, token, amount) => {
    await nft.connect(owner).approve(marketAddress, token);
    await market.connect(owner).list(token, amount);
  };
  const prepareSwap = async () => {
    await edition(artist, a.address, 1);
    await edition(artist, b.address, 3);
    await nft.connect(a).approve(tradeAddress, 1);
  };
  const expiry = async () =>
    (await ethers.provider.getBlock("latest")).timestamp + 1000;
  const propose = async () =>
    trade.connect(a).propose(1, 3, b.address, await expiry());

  beforeEach(async () => {
    [artist, a, b] = await ethers.getSigners();
    nft = await ethers.deployContract("MusicNFT", [10]);
    market = await ethers.deployContract("MusicMarketplace", [
      await nft.getAddress(),
    ]);
    trade = await ethers.deployContract("MusicTrade", [await nft.getAddress()]);
    marketAddress = await market.getAddress();
    tradeAddress = await trade.getAddress();
    await nft.mintRelease("ipfs://song-a", terms, 2);
    await nft.mintRelease("ipfs://song-b", terms, 1);
  });

  it("mints finite numbered editions with release provenance and unique token IDs", async () => {
    assert.equal(await nft.releaseCount(), 2n);
    assert.equal(await nft.tokenCount(), 3n);
    assert.equal(await nft.ownerOf(3), artist.address);
    assert.equal(await nft.editionOf(2), 2n);
    assert.equal(await nft.editionOf(3), 1n);
    assert.equal(await nft.releaseOf(3), 2n);
    assert.equal(await nft.tokenURI(2), "ipfs://song-a");
    const release = await nft.releases(1);
    assert.equal(release.termsHash, terms);
    assert.equal(release.publisher, artist.address);
    assert.equal(release.supply, 2n);
  });

  it("requires the publisher role and supports explicit grants", async () => {
    await assert.rejects(
      nft.connect(a).mintRelease("ipfs://other", terms, 1),
      /AccessControlUnauthorizedAccount/,
    );
    await nft.grantRole(await nft.PUBLISHER_ROLE(), a.address);
    await nft.connect(a).mintRelease("ipfs://other", terms, 1);
    assert.equal(await nft.ownerOf(4), a.address);
  });

  it("rejects empty, duplicated, or out-of-cap releases", async () => {
    await assert.rejects(
      nft.mintRelease("ipfs://song-a", terms, 1),
      /already registered/,
    );
    for (const invalid of [0, 11])
      await assert.rejects(
        nft.mintRelease("ipfs://more", terms, invalid),
        /Invalid supply/,
      );
    await assert.rejects(nft.mintRelease("", terms, 1), /Missing release/);
    await assert.rejects(
      nft.mintRelease("ipfs://more", ethers.ZeroHash, 1),
      /Missing release/,
    );
    assert.equal(await nft.tokenCount(), 3n);
  });

  it("requires ownership, approval and a positive price to escrow a listing", async () => {
    await assert.rejects(market.connect(a).list(1, price), /Only owner/);
    await assert.rejects(market.list(1, 0), /Invalid listing/);
    await assert.rejects(market.list(1, price), /ERC721InsufficientApproval/);
    await list(artist, 1, price);
    assert.equal(await nft.ownerOf(1), marketAddress);
    assert.equal((await market.listings(1)).seller, artist.address);
  });

  it("rejects unsolicited safe deposits and leaves ownership intact", async () => {
    for (const escrow of [marketAddress, tradeAddress])
      await assert.rejects(edition(artist, escrow, 1), /Unsolicited deposit/);
    assert.equal(await nft.ownerOf(1), artist.address);
  });

  it("cancels only for the original seller, returns the NFT, and permits relisting", async () => {
    await list(artist, 1, price);
    await assert.rejects(market.connect(a).cancel(1), /Only seller/);
    await market.cancel(1);
    assert.equal(await nft.ownerOf(1), artist.address);
    await list(artist, 1, resale);
    assert.equal((await market.listings(1)).price, resale);
  });

  it("pays the exact seller price and settles a secondary sale", async () => {
    await list(artist, 1, price);
    const before = await ethers.provider.getBalance(artist.address);
    await market.connect(a).buy(1, { value: price });
    assert.equal(
      (await ethers.provider.getBalance(artist.address)) - before,
      price,
    );
    await list(a, 1, resale);
    const second = await ethers.provider.getBalance(a.address);
    await market.connect(b).buy(1, { value: resale });
    assert.equal(
      (await ethers.provider.getBalance(a.address)) - second,
      resale,
    );
    assert.equal(await nft.ownerOf(1), b.address);
    assert.equal(await market.totalSales(), 2n);
    assert.equal(await market.totalVolume(), price + resale);
  });

  it("rejects incorrect price, self-purchase and repeated purchases", async () => {
    await list(artist, 1, price);
    for (const value of [price - 1n, price + 1n])
      await assert.rejects(
        market.connect(a).buy(1, { value }),
        /Incorrect price/,
      );
    await assert.rejects(market.buy(1, { value: price }), /Unavailable/);
    await market.connect(a).buy(1, { value: price });
    await assert.rejects(
      market.connect(b).buy(1, { value: price }),
      /Unavailable/,
    );
    assert.equal(await nft.ownerOf(1), a.address);
  });

  it("gives only the authorized wallet the agreed price without changing the public listing", async () => {
    await edition(artist, a.address, 1);
    await list(a, 1, resale);
    const number = await market.listingNumber(1);
    const reference = ethers.id("B's original offer");
    const until = await expiry();
    await assert.rejects(
      market
        .connect(b)
        .authorizeOffer(1, number, b.address, price, until, reference),
      /Only seller/,
    );
    await market
      .connect(a)
      .authorizeOffer(1, number, b.address, price, until, reference);
    assert.equal((await market.listings(1)).price, resale);
    assert.equal(await nft.ownerOf(1), marketAddress);
    await assert.rejects(
      market.buyAtOfferPrice(1, number, reference, { value: price }),
      /Only offer buyer/,
    );
    await assert.rejects(market.buy(1, { value: price }), /Incorrect price/);
    await assert.rejects(
      market.connect(b).buyAtOfferPrice(1, number, terms, { value: price }),
      /Offer changed/,
    );
    await assert.rejects(
      market
        .connect(b)
        .buyAtOfferPrice(1, number, reference, { value: price + 1n }),
      /Incorrect offer price/,
    );
    const before = await ethers.provider.getBalance(a.address);
    await market
      .connect(b)
      .buyAtOfferPrice(1, number, reference, { value: price });
    assert.equal((await ethers.provider.getBalance(a.address)) - before, price);
    assert.equal(await nft.ownerOf(1), b.address);
    assert.equal(await market.totalSales(), 1n);
    assert.equal(await market.totalVolume(), price);
    await assert.rejects(
      market.connect(b).buyAtOfferPrice(1, number, reference, { value: price }),
      /Only offer buyer/,
    );
  });

  it("expires a discount and rejects replay after cancellation and the same-price relist", async () => {
    await list(artist, 1, resale);
    const original = await market.listingNumber(1);
    const until = await expiry();
    await market.authorizeOffer(1, original, a.address, price, until, terms);
    await assert.rejects(
      market.authorizeOffer(1, original, b.address, price, until, terms),
      /Offer already active/,
    );
    await ethers.provider.send("evm_setNextBlockTimestamp", [until]);
    await ethers.provider.send("evm_mine", []);
    await assert.rejects(
      market.connect(a).buyAtOfferPrice(1, original, terms, { value: price }),
      /Offer expired/,
    );
    await market.cancel(1);
    await list(artist, 1, resale);
    await assert.rejects(
      market.authorizeOffer(
        1,
        original,
        a.address,
        price,
        await expiry(),
        terms,
      ),
      /Listing changed/,
    );
    await assert.rejects(
      market.connect(a).buyAtOfferPrice(1, original, terms, { value: price }),
      /Listing changed/,
    );
  });

  it("allows a public purchase at the asking price and closes the buyer discount", async () => {
    await list(artist, 1, resale);
    const number = await market.listingNumber(1);
    await market.authorizeOffer(
      1,
      number,
      a.address,
      price,
      await expiry(),
      terms,
    );
    await market.connect(b).buy(1, { value: resale });
    assert.equal(await nft.ownerOf(1), b.address);
    assert.equal(await market.totalVolume(), resale);
    await assert.rejects(
      market.connect(a).buyAtOfferPrice(1, number, terms, { value: price }),
      /Only offer buyer/,
    );
  });

  it("supports direct wallet transfers", async () => {
    await edition(artist, a.address, 1);
    await edition(a, b.address, 1);
    assert.equal(await nft.ownerOf(1), b.address);
  });

  it("escrows the offered token and excludes conflicting custody", async () => {
    await prepareSwap();
    await propose();
    assert.equal((await trade.offers(1)).status, 1n);
    assert.equal(await nft.ownerOf(1), tradeAddress);
    await assert.rejects(propose(), /Wrong owner/);
    await assert.rejects(market.connect(a).list(1, price), /Only owner/);
  });

  it("allows only the target to settle and swaps both tokens exactly once", async () => {
    await prepareSwap();
    await propose();
    await assert.rejects(
      trade.connect(artist).accept(1),
      /Only targeted recipient/,
    );
    await nft.connect(b).approve(tradeAddress, 3);
    await trade.connect(b).accept(1);
    assert.equal(await nft.ownerOf(1), b.address);
    assert.equal(await nft.ownerOf(3), a.address);
    assert.equal((await trade.offers(1)).status, 2n);
    await assert.rejects(trade.connect(b).accept(1), /Offer closed/);
  });

  it("rolls back both legs when the requested token has no approval", async () => {
    await prepareSwap();
    await propose();
    await assert.rejects(
      trade.connect(b).accept(1),
      /ERC721InsufficientApproval/,
    );
    assert.equal(await nft.ownerOf(1), tradeAddress);
    assert.equal(await nft.ownerOf(3), b.address);
    assert.equal((await trade.offers(1)).status, 1n);
  });

  it("rejects the wrong target and expired offers", async () => {
    await prepareSwap();
    await assert.rejects(
      trade.connect(a).propose(1, 3, artist.address, await expiry()),
      /Wrong owner/,
    );
    await assert.rejects(
      trade.connect(a).propose(1, 3, b.address, 1),
      /Invalid expiry/,
    );
    await propose();
    await ethers.provider.send("evm_increaseTime", [1001]);
    await ethers.provider.send("evm_mine", []);
    await assert.rejects(trade.connect(b).accept(1), /Offer expired/);
    await trade.connect(a).cancel(1);
    assert.equal(await nft.ownerOf(1), a.address);
  });

  it("prevents settlement after target ownership changes", async () => {
    await prepareSwap();
    await propose();
    await edition(b, artist.address, 3);
    await assert.rejects(trade.connect(b).accept(1), /Requested NFT moved/);
    await trade.connect(a).cancel(1);
    assert.equal(await nft.ownerOf(1), a.address);
  });

  it("permits the maker to cancel or the recipient to reject and returns escrow", async () => {
    await prepareSwap();
    await propose();
    await assert.rejects(trade.connect(b).cancel(1), /Only maker/);
    await assert.rejects(
      trade.connect(artist).reject(1),
      /Only targeted recipient/,
    );
    await trade.connect(b).reject(1);
    assert.equal((await trade.offers(1)).status, 4n);
    assert.equal(await nft.ownerOf(1), a.address);
    await nft.connect(a).approve(tradeAddress, 1);
    await propose();
    await trade.connect(a).cancel(2);
    assert.equal((await trade.offers(2)).status, 3n);
    assert.equal(await nft.ownerOf(1), a.address);
  });
});
