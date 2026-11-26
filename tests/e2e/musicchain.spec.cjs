const { test, expect } = require("@playwright/test");
const { id, Interface } = require("ethers");

const rpcUrl = "http://127.0.0.1:18546";
const browserRpc = "https://bsc-testnet-dataseed.bnbchain.org/**";
const asset = "public/demo/midnight-drive.";
let fixture;

async function rpc(method, params = []) {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
  });
  const data = await response.json();
  if (data.error) throw data.error;
  return data.result;
}

test.beforeAll(async () => {
  fixture = await (await fetch("http://127.0.0.1:18547/fixture")).json();
});

async function wallet(browser, address) {
  const context = await browser.newContext();
  await context.route(browserRpc, async (route) => {
    const request = route.request();
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: request.postData(),
    });
    await route.fulfill({
      contentType: "application/json",
      body: await response.text(),
    });
  });
  if (!address) return context;
  await context.exposeBinding("fixtureRpc", (_source, method, params) =>
    rpc(method, params),
  );
  await context.addInitScript(
    ({ address, listSelector, authorizeSelector }) => {
      let active = address;
      let chain = "0x61";
      let rejectId;
      let rejectSignature;
      let rejectAuthorization;
      const listeners = new Map();
      const emit = (name, data) =>
        listeners.get(name)?.forEach((fn) => fn(data));
      window.fixtureWallet = {
        rejectListing(token) {
          rejectId = token;
        },
        rejectPriceAuthorization() {
          rejectAuthorization = true;
        },
        rejectSignIn() {
          rejectSignature = true;
        },
        switchAccount(account) {
          active = account;
          emit("accountsChanged", [account]);
        },
        switchNetwork(network) {
          chain = network;
          emit("chainChanged", network);
        },
      };
      window.ethereum = {
        isMetaMask: true,
        on(name, fn) {
          listeners.set(name, [...(listeners.get(name) || []), fn]);
        },
        removeListener(name, fn) {
          listeners.set(
            name,
            (listeners.get(name) || []).filter((item) => item !== fn),
          );
        },
        async request({ method, params = [] }) {
          if (["eth_accounts", "eth_requestAccounts"].includes(method))
            return [active];
          if (method === "eth_chainId") return chain;
          if (method === "wallet_switchEthereumChain") {
            chain = params[0].chainId;
            emit("chainChanged", chain);
            return null;
          }
          if (method === "wallet_requestPermissions")
            return [{ parentCapability: "eth_accounts" }];
          if (method === "personal_sign" && rejectSignature) {
            rejectSignature = false;
            throw Object.assign(new Error("User rejected the signature"), {
              code: 4001,
            });
          }
          if (
            method === "eth_sendTransaction" &&
            rejectAuthorization &&
            params[0].data?.startsWith(authorizeSelector)
          ) {
            rejectAuthorization = false;
            throw Object.assign(
              new Error("User rejected the offer authorization"),
              { code: 4001 },
            );
          }
          if (
            method === "eth_sendTransaction" &&
            rejectId &&
            params[0].data?.startsWith(listSelector) &&
            BigInt("0x" + params[0].data.slice(10, 74)) === BigInt(rejectId)
          ) {
            rejectId = undefined;
            throw Object.assign(new Error("User rejected the listing"), {
              code: 4001,
            });
          }
          return window.fixtureRpc(method, params);
        },
      };
    },
    {
      address,
      listSelector: id("list(uint256,uint256)").slice(0, 10),
      authorizeSelector: id(
        "authorizeOffer(uint256,uint256,address,uint256,uint256,bytes32)",
      ).slice(0, 10),
    },
  );
  return context;
}

async function login(context, mode, address) {
  const page = await context.newPage();
  await page.goto("/login");
  await signIn(page, mode, address);
  return page;
}

async function signIn(page, mode, address) {
  await page
    .getByRole("radio", {
      name: mode === "Admin" ? "Admin / Artist" : "Collector",
    })
    .check();
  await page.getByLabel("MetaMask wallet address").fill(address);
  await page.getByRole("button", { name: "Sign in with MetaMask" }).click();
  await expect(page).toHaveURL(new RegExp("/" + mode.toLowerCase() + "$"));
}

async function go(page, name) {
  await page.getByRole("button", { name, exact: true }).first().click();
}

function card(page, title, token) {
  const cards = page
    .locator(".release-card")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  return token
    ? cards.filter({
        has: page.getByRole("link", { name: "#" + token, exact: true }),
      })
    : cards.first();
}

async function confirm(page, button, status = "Transaction confirmed") {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: button, exact: true }).click();
  await expect(dialog.getByText(status, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}

async function access(context, user, token) {
  return context.request.get("/api/audio/access/" + token + "?wallet=" + user);
}

async function priceOffers(context, user) {
  const response = await context.request.get(
    "/api/price-offers?wallet=" + user,
  );
  expect(response.ok()).toBeTruthy();
  return (await response.json()).offers;
}

async function audioAdvances(page) {
  const player = page.getByRole("contentinfo", { name: "Music player" });
  const play = player.getByRole("button", { name: "Play", exact: true });
  await expect
    .poll(async () => {
      const playback = await page.locator("audio").evaluate((element) => ({
        time: element.currentTime,
        paused: element.paused,
      }));
      if (playback.paused && playback.time < 0.05 && (await play.isVisible()))
        await play.click();
      return playback.time;
    })
    .toBeGreaterThan(0.05);
}

test("admin, User A and User B publish, buy, protect playback, trade, and reconcile history", async ({
  browser,
}) => {
  const [adminContext, aContext, bContext, guest] = await Promise.all([
    wallet(browser, fixture.admin),
    wallet(browser, fixture.a),
    wallet(browser, fixture.b),
    wallet(browser),
  ]);
  // Reproduce the metadata response kept by browsers that used the old HTTP cache.
  await aContext.route("**/api/ipfs/metadata/**", async (route) => {
    const response = await route.fetch();
    const metadata = await response.json();
    if (response.ok() && metadata.name === "Archive Pressing") {
      delete metadata.legacy_audio;
      metadata.animation_url = fixture.legacyAudio;
      await route.fulfill({ response, json: metadata });
    } else {
      await route.fulfill({ response });
    }
  });
  const admin = await login(adminContext, "Admin", fixture.admin);
  const a = await login(aContext, "Collector", fixture.a);
  const b = await login(bContext, "Collector", fixture.b);
  const visitor = await guest.newPage();

  await go(b, "Marketplace");
  const oldListing = card(b, "Archive Pressing", 2);
  await expect(
    oldListing.getByRole("button", { name: "Buy edition" }),
  ).toBeEnabled();
  await expect(
    oldListing.getByRole("button", { name: "Make price offer" }),
  ).toHaveCount(0);
  await card(b, "Archive Pressing", 1)
    .getByRole("button", { name: "Make price offer" })
    .click();
  const olderOffer = b.getByRole("dialog", { name: "Make price offer" });
  await expect(olderOffer.getByRole("status")).toContainText(
    "previous marketplace",
  );
  await expect(
    olderOffer.getByRole("button", { name: "Send offer" }),
  ).toHaveCount(0);
  await olderOffer.getByRole("button", { name: "Close", exact: true }).click();
  await go(admin, "My releases");
  await admin
    .getByRole("region", { name: "Active listings on the market" })
    .getByRole("article", { name: "Archive Pressing #2" })
    .getByRole("button", { name: "Cancel listing" })
    .click();
  await confirm(admin, "Confirm cancel listing");
  await go(admin, "Upload music");

  await go(a, "My collection");
  await a
    .getByRole("region", { name: "Active listings on the market" })
    .getByRole("article", { name: "Archive Pressing #1" })
    .getByRole("button", { name: "Cancel listing" })
    .click();
  await confirm(a, "Confirm cancel listing");
  const legacy = card(a, "Archive Pressing", 1);
  await expect(
    legacy.getByRole("button", { name: "Play preview of Archive Pressing" }),
  ).toHaveCount(0);
  await legacy.getByRole("button", { name: "Play full track" }).click();
  await audioAdvances(a);
  await expect(a.locator("audio")).toHaveAttribute(
    "src",
    /^\/api\/audio\/full\/1\?wallet=/,
  );

  await expect(
    admin.getByRole("heading", { name: "Publish a release" }),
  ).toBeVisible();
  await admin.getByLabel("Song title").fill("Vault Sessions");
  await admin.getByLabel("Artist name").fill("Fixture Artist");
  await admin.getByLabel("Description").fill("A protected edition.");
  await admin.getByLabel("Genre").fill("Electronic");
  await admin.getByLabel("Release date").fill("2026-01-01");
  await admin.locator("input[name=audio]").setInputFiles(asset + "mp3");
  await admin.locator("input[name=cover]").setInputFiles(asset + "jpg");
  await admin.getByLabel("Edition supply").fill("3");
  await admin.getByRole("checkbox", { name: /I confirm/ }).check();
  await admin.getByRole("button", { name: "Upload and mint editions" }).click();
  await expect(admin.getByText(/Vault Sessions · tokens #3–#5/)).toBeVisible({
    timeout: 22000,
  });
  for (const page of [admin, a]) {
    const nav = page.getByRole("complementary");
    for (const name of ["My listings", "History"]) {
      await expect(nav.getByRole("button", { name, exact: true })).toHaveCount(
        0,
      );
    }
  }
  await expect(
    admin.getByRole("button", { name: "Trade center", exact: true }),
  ).toHaveCount(0);
  await go(admin, "My releases");
  const inventory = admin.getByRole("region", {
    name: "Vault Sessions inventory",
  });
  const counters = async (region, minted, available, listed, moved) => {
    for (const [label, number] of [
      ["Total minted", minted],
      ["Available stock", available],
      ["Currently listed", listed],
      ["Sold / transferred", moved],
    ]) {
      await expect(
        region.getByText(label, { exact: true }).locator("..").locator("dd"),
      ).toHaveText(String(number));
    }
  };
  await counters(inventory, 3, 3, 0, 0);
  await counters(
    admin.getByRole("region", { name: "Archive Pressing inventory" }),
    2,
    1,
    0,
    1,
  );
  await inventory.getByText("Transfer an edition", { exact: true }).click();
  await expect(
    inventory.getByRole("button", { name: "Transfer", exact: true }),
  ).toHaveCount(3);
  await expect(
    inventory.getByRole("button", { name: /trade|share playback/i }),
  ).toHaveCount(0);
  await inventory
    .getByRole("button", { name: "List for sale", exact: true })
    .click();
  const bulk = admin.getByRole("dialog", { name: "List for sale" });
  const quantity = bulk.getByLabel("Quantity");
  await expect(quantity).toHaveAttribute("max", "3");
  await quantity.fill("4");
  await expect(
    bulk.getByRole("button", { name: "Confirm listing" }),
  ).toBeDisabled();
  await quantity.fill("2");
  await bulk.getByLabel("Price per NFT (tBNB)").fill("0.02");
  await admin.evaluate(() => window.fixtureWallet.rejectListing(4));
  await bulk.getByRole("button", { name: "Confirm listing" }).click();
  await expect(bulk.getByText("#3 · Listing confirmed")).toBeVisible();
  await expect(bulk.getByText(/#4 · .*reject/i)).toBeVisible();
  await bulk.getByRole("button", { name: /Retry unfinished/ }).click();
  await expect(bulk.getByText("#4 · Listing confirmed")).toBeVisible();
  await bulk.getByRole("button", { name: "Done", exact: true }).click();
  await counters(inventory, 3, 1, 2, 0);
  await inventory
    .getByRole("button", { name: "List for sale", exact: true })
    .click();
  await quantity.fill("");
  await bulk.getByRole("button", { name: "List all", exact: true }).click();
  await expect(quantity).toHaveValue("1");
  await bulk.getByLabel("Price per NFT (tBNB)").fill("0.02");
  await bulk.getByRole("button", { name: "Confirm listing" }).click();
  await expect(bulk.getByText("#5 · Listing confirmed")).toBeVisible();
  await bulk.getByRole("button", { name: "Done", exact: true }).click();
  await counters(inventory, 3, 0, 3, 0);
  await go(admin, "Marketplace");
  await expect(card(admin, "Vault Sessions", 3)).toBeVisible();
  await expect(
    card(admin, "Vault Sessions", 3).getByRole("button", {
      name: "Play preview of Vault Sessions",
    }),
  ).toBeEnabled();
  await go(admin, "Overview");
  await expect(
    admin.getByRole("region", { name: "Market analytics" }),
  ).toBeVisible();
  await expect(
    admin.getByRole("heading", { name: "Transaction history" }),
  ).toBeVisible();
  await go(admin, "My releases");
  const activeListings = admin.getByRole("region", {
    name: "Active listings on the market",
  });
  const listedAlbum = activeListings.getByRole("article", {
    name: "Vault Sessions #5",
  });
  await expect(listedAlbum.locator(".edition-card-art img")).toBeVisible();
  await expect(listedAlbum.getByText("Asking price")).toBeVisible();
  await listedAlbum.getByRole("button", { name: "Cancel listing" }).click();
  await confirm(admin, "Confirm cancel listing");
  await go(admin, "My releases");
  await counters(inventory, 3, 1, 2, 0);

  await visitor.goto("/");
  await expect(
    visitor.getByRole("button", { name: "Trade center", exact: true }),
  ).toHaveCount(0);
  await expect(card(visitor, "Vault Sessions")).toBeVisible();
  await card(visitor, "Vault Sessions")
    .getByRole("button", { name: "Play preview of Vault Sessions" })
    .click();
  await expect
    .poll(() => visitor.locator("audio").evaluate((node) => node.duration))
    .toBeGreaterThan(1);
  const preview = await visitor
    .locator("audio")
    .evaluate((node) => node.duration);
  await audioAdvances(visitor);
  await expect(
    card(visitor, "Vault Sessions").getByRole("button", {
      name: "Play full track",
    }),
  ).toHaveCount(0);
  expect(
    (
      await guest.request.get("/api/audio/full/3?wallet=" + fixture.admin)
    ).status(),
  ).toBe(401);

  await expect
    .poll(
      async () =>
        (await (await bContext.request.get("/api/session")).json()).address,
    )
    .toBe(fixture.b);
  await go(b, "Marketplace");
  await b.reload();
  const nonOwnerCard = card(b, "Vault Sessions", 3);
  await expect(
    nonOwnerCard.getByRole("button", { name: "Make price offer" }),
  ).toHaveCount(0);
  async function offerRequest(context, wallet, data) {
    return context.request.post("/api/price-offers", {
      data: { wallet, ...data },
      headers: { origin: "http://127.0.0.1:3197" },
    });
  }
  const primary = {
    action: "send",
    token: "3",
    seller: fixture.admin,
    ask: "20000000000000000",
    amount: "0.015",
  };
  expect((await offerRequest(bContext, fixture.b, primary)).status()).toBe(409);
  expect((await offerRequest(guest, fixture.b, primary)).status()).toBe(401);
  await expect(
    nonOwnerCard.getByRole("button", {
      name: "Play preview of Vault Sessions",
    }),
  ).toBeVisible();
  await expect(
    nonOwnerCard.getByRole("button", { name: "Play full track" }),
  ).toHaveCount(0);
  expect(
    (
      await bContext.request.get("/api/audio/full/3?wallet=" + fixture.b)
    ).status(),
  ).toBe(403);

  await a.reload();
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Buy edition" })
    .click();
  await confirm(a, "Confirm buy");
  await go(admin, "Overview");
  await go(admin, "My releases");
  await counters(inventory, 3, 1, 1, 1);
  await go(a, "My collection");
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Play full track" })
    .click();
  await expect
    .poll(() => a.locator("audio").evaluate((node) => node.duration))
    .toBeGreaterThan(preview * 2);
  await audioAdvances(a);
  expect((await access(aContext, fixture.a, 3)).status()).toBe(200);
  const privateAudio = await aContext.request.get(
    "/api/audio/full/3?wallet=" + fixture.a,
    { headers: { Range: "bytes=0-511" } },
  );
  expect(privateAudio.status()).toBe(206);
  expect(privateAudio.headers()["cache-control"]).toBe("private, no-store");
  expect((await privateAudio.body()).length).toBe(512);

  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Share song" })
    .click();
  await a
    .getByRole("dialog")
    .getByLabel("Recipient wallet address")
    .fill(fixture.b);
  await confirm(a, "Confirm share song", "Song shared for one hour.");
  await go(b, "My collection");
  await expect(b.getByRole("region", { name: "Shared songs" })).toHaveCount(0);
  await go(b, "Shared songs");
  const loan = b
    .getByRole("region", { name: "Shared songs" })
    .getByRole("article", { name: "Vault Sessions #3" });
  await expect(loan.locator(".edition-card-art img")).toBeVisible();
  await expect(loan.getByText("Shared with you")).toBeVisible();
  await loan.getByRole("button", { name: "Play full track" }).click();
  await expect
    .poll(() => b.locator("audio").evaluate((node) => node.duration))
    .toBeGreaterThan(preview * 2);

  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Resell" })
    .click();
  await a.getByRole("dialog").getByLabel("Listing price in tBNB").fill("0.03");
  await confirm(a, "Confirm list for sale");
  await expect(
    a
      .getByRole("region", { name: "Active listings on the market" })
      .getByText("#3", { exact: true }),
  ).toBeVisible();
  await go(a, "Overview");
  await expect(
    a.getByRole("region", { name: "Market analytics" }),
  ).toBeVisible();
  await expect(
    a.getByRole("heading", { name: "Transaction history" }),
  ).toBeVisible();
  await expect(
    a.getByRole("region", { name: "Active listings on the market" }),
  ).toHaveCount(0);
  expect((await access(aContext, fixture.a, 3)).status()).toBe(403);
  expect((await access(bContext, fixture.b, 3)).status()).toBe(403);
  await expect(loan).toHaveCount(0);

  await go(b, "Marketplace");
  await b.reload();
  const resaleCard = card(b, "Vault Sessions", 3);
  const resale = {
    action: "send",
    token: "3",
    seller: fixture.a,
    ask: "30000000000000000",
    amount: "0.025",
  };
  expect(
    (
      await offerRequest(bContext, fixture.b, { ...resale, amount: "0.031" })
    ).status(),
  ).toBe(400);
  expect((await offerRequest(aContext, fixture.a, resale)).status()).toBe(403);
  await resaleCard
    .getByRole("button", { name: "Make price offer", exact: true })
    .click();
  const priceDialog = b.getByRole("dialog", { name: "Make price offer" });
  const offerInput = priceDialog.getByLabel("Your offer (tBNB)");
  await expect(priceDialog.locator(".offer-edition-art img")).toBeVisible();
  await expect(offerInput).toBeFocused();
  await offerInput.fill("0.031");
  await expect(
    priceDialog.getByRole("button", { name: "Send offer" }),
  ).toBeDisabled();
  await offerInput.fill("0.025");
  await b.setViewportSize({ width: 390, height: 844 });
  const priceDialogBox = await priceDialog.boundingBox();
  expect(
    Math.abs(priceDialogBox.x + priceDialogBox.width / 2 - 195),
  ).toBeLessThan(3);
  expect(await b.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await confirm(b, "Send offer", "Offer sent to the seller.");
  await b.setViewportSize({ width: 1280, height: 800 });
  expect((await offerRequest(bContext, fixture.b, resale)).status()).toBe(409);
  const sent = await (
    await bContext.request.get("/api/price-offers?wallet=" + fixture.b)
  ).json();
  expect(sent.offers.length).toBe(1);
  const offerId = sent.offers[0].id;
  expect(
    (
      await offerRequest(bContext, fixture.b, {
        id: offerId,
        action: "prepare",
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await (
        await guest.request.get("/api/price-offers?wallet=" + fixture.b)
      ).json()
    ).offers,
  ).toEqual([]);

  await go(b, "Price offers");
  await b.getByRole("button", { name: "Sent", exact: true }).click();
  const outbox = b.getByRole("region", { name: "Price offers" });
  await expect(outbox.getByText("Pending", { exact: true })).toBeVisible();
  await go(a, "My collection");
  await a
    .getByRole("region", { name: "Active listings on the market" })
    .getByRole("button", { name: "Cancel listing" })
    .click();
  await confirm(a, "Confirm cancel listing");
  await expect(outbox.getByText("Declined · listing cancelled")).toBeVisible();
  expect((await priceOffers(bContext, fixture.b))[0]).toMatchObject({
    id: offerId,
    status: "declined",
    outcome: "listing_cancelled",
  });
  expect(
    (
      await (
        await bContext.request.get("/api/loans?wallet=" + fixture.b)
      ).json()
    ).loans,
  ).toEqual([]);
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Resell" })
    .click();
  await a.getByRole("dialog").getByLabel("Listing price in tBNB").fill("0.03");
  await confirm(a, "Confirm list for sale");
  expect(
    (
      await offerRequest(aContext, fixture.a, {
        id: offerId,
        action: "prepare",
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await offerRequest(bContext, fixture.b, {
        id: offerId,
        action: "withdraw",
      })
    ).status(),
  ).toBe(409);
  expect((await offerRequest(bContext, fixture.b, resale)).status()).toBe(201);
  await go(a, "Price offers");
  const inbox = a.getByRole("region", { name: "Price offers" });
  const receivedAlbum = inbox
    .getByRole("article", { name: "Vault Sessions #3" })
    .filter({ hasText: "Pending" });
  await expect(receivedAlbum.locator(".edition-card-art img")).toBeVisible();
  await expect(
    receivedAlbum.getByText("0.025 tBNB", { exact: true }),
  ).toBeVisible();
  const acceptOffer = inbox.getByRole("button", { name: "Accept offer" });
  await acceptOffer.click();
  await a.evaluate(() => window.fixtureWallet.rejectPriceAuthorization());
  const acceptDialog = a.getByRole("dialog", { name: "Accept price offer" });
  await acceptDialog
    .getByRole("button", { name: "Confirm accept price offer" })
    .click();
  await expect(acceptDialog.getByRole("status")).toContainText(/reject/i);
  await acceptDialog.getByRole("button", { name: "Close dialog" }).click();
  expect((await priceOffers(bContext, fixture.b))[0].status).toBe("pending");
  expect((await access(aContext, fixture.a, 3)).status()).toBe(403);
  await acceptOffer.click();
  await confirm(a, "Confirm accept price offer");
  await expect(inbox.getByText("Buyer price authorized")).toBeVisible();
  const [, , , otherWallet] = await rpc("eth_accounts");
  const otherContext = await wallet(browser, otherWallet);
  const other = await login(otherContext, "Collector", otherWallet);
  await go(other, "Price offers");
  await expect(
    other.getByRole("button", { name: "Sent", exact: true }),
  ).toBeVisible();
  expect(
    (
      await offerRequest(otherContext, otherWallet, {
        ...resale,
        ask: "30000000000000000",
        amount: "0.02",
      })
    ).status(),
  ).toBe(201);
  await go(other, "Marketplace");
  await expect(
    card(other, "Vault Sessions", 3).getByText("0.03", { exact: false }),
  ).toBeVisible();
  await expect(
    card(other, "Vault Sessions", 3).getByText("0.025", { exact: false }),
  ).toHaveCount(0);
  const offerAbi = new Interface([
    "function authorizedOffers(uint256) view returns (address,uint256,uint256,bytes32)",
    "function listingNumber(uint256) view returns (uint256)",
    "function buyAtOfferPrice(uint256,uint256,bytes32) payable",
  ]);
  async function marketCall(method) {
    const result = await rpc("eth_call", [
      { to: fixture.market, data: offerAbi.encodeFunctionData(method, [3]) },
      "latest",
    ]);
    return offerAbi.decodeFunctionResult(method, result);
  }
  const [number] = await marketCall("listingNumber");
  const [reservedBuyer, negotiated, , reference] =
    await marketCall("authorizedOffers");
  expect(reservedBuyer).toBe(fixture.b);
  expect(negotiated).toBe(25000000000000000n);
  await expect(
    rpc("eth_call", [
      {
        from: otherWallet,
        to: fixture.market,
        data: offerAbi.encodeFunctionData("buyAtOfferPrice", [
          3,
          number,
          reference,
        ]),
        value: "0x" + negotiated.toString(16),
      },
      "latest",
    ]),
  ).rejects.toMatchObject({
    message: expect.stringContaining("Only offer buyer"),
  });
  await go(other, "Price offers");
  await other.getByRole("button", { name: "Sent", exact: true }).click();
  await expect(other.getByText("Pending", { exact: true })).toBeVisible();
  await outbox.getByRole("button", { name: "Buy at offer price" }).click();
  await expect(
    b.getByRole("dialog").getByText("0.025 tBNB", { exact: true }),
  ).toBeVisible();
  await confirm(b, "Confirm buy at offer price");
  await expect(outbox.getByText("Purchased", { exact: true })).toBeVisible();
  await expect(other.getByText("Declined · edition sold")).toBeVisible();
  expect((await priceOffers(otherContext, otherWallet))[0]).toMatchObject({
    status: "declined",
    outcome: "sold",
  });
  await otherContext.close();
  expect((await access(bContext, fixture.b, 3)).status()).toBe(200);
  expect((await access(aContext, fixture.a, 3)).status()).toBe(403);

  await a.reload();
  await go(a, "My collection");
  await card(a, "Archive Pressing", 1)
    .getByRole("button", { name: "Offer trade" })
    .click();
  await a
    .getByRole("dialog")
    .getByLabel(/Requested edition/)
    .selectOption("3");
  await confirm(a, "Confirm offer trade");
  await rpc("hardhat_mine", ["0x10"]);
  const publicFeed = await (await guest.request.get("/api/trades")).json();
  expect(publicFeed.offers.map((offer) => [offer.id, offer.mode])).toEqual([
    ["1", "public"],
  ]);
  await go(b, "Trade center");
  await b.getByRole("button", { name: "Accept", exact: true }).click();
  await confirm(b, "Confirm accept");
  expect((await access(aContext, fixture.a, 3)).status()).toBe(200);

  await a.reload();
  await go(a, "My collection");
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Offer trade" })
    .click();
  const offer = a.getByRole("dialog");
  await offer.getByRole("button", { name: "Private", exact: true }).click();
  await offer.getByLabel("Recipient wallet address").fill(fixture.b);
  await offer.getByLabel(/Requested edition/).selectOption("1");
  await confirm(a, "Confirm offer trade");
  await rpc("hardhat_mine", ["0x10"]);
  expect(
    (await (await guest.request.get("/api/trades")).json()).offers.map(
      (trade) => trade.id,
    ),
  ).toEqual(["1"]);
  expect(
    (
      await (
        await aContext.request.get("/api/trades?wallet=" + fixture.a)
      ).json()
    ).offers.map((trade) => trade.id),
  ).toEqual(["2", "1"]);
  expect(
    (
      await (
        await bContext.request.get("/api/trades?wallet=" + fixture.b)
      ).json()
    ).offers.map((trade) => trade.id),
  ).toEqual(["2", "1"]);
  expect(
    (
      await (
        await bContext.request.get("/api/trades?wallet=" + fixture.admin)
      ).json()
    ).offers.map((trade) => trade.id),
  ).toEqual(["1"]);
  await go(a, "Trade center");
  await a.getByRole("button", { name: "Private", exact: true }).click();
  await a.getByRole("button", { name: "Cancel offer", exact: true }).click();
  await confirm(a, "Confirm cancel offer");
  await go(a, "My collection");
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Transfer", exact: true })
    .click();
  await a
    .getByRole("dialog")
    .getByLabel("Recipient wallet address")
    .fill(fixture.b);
  await confirm(a, "Confirm transfer");
  expect((await access(aContext, fixture.a, 3)).status()).toBe(403);
  expect(
    (
      await bContext.request.get("/api/audio/full/3?wallet=" + fixture.b, {
        headers: { Range: "bytes=0-511" },
      })
    ).status(),
  ).toBe(206);
  await b.reload();
  await go(b, "My collection");
  await card(b, "Vault Sessions", 3)
    .getByRole("button", { name: "Play full track" })
    .click();
  await audioAdvances(b);
  await a.evaluate(
    (other) => window.fixtureWallet.switchAccount(other),
    fixture.b,
  );
  await expect
    .poll(
      async () =>
        (await (await aContext.request.get("/api/session")).json()).address,
    )
    .toBe(null);
  await a.getByRole("link", { name: "Go to sign in" }).click();
  await signIn(a, "Collector", fixture.b);
  await go(a, "My collection");
  await card(a, "Vault Sessions", 3)
    .getByRole("button", { name: "Play full track" })
    .click();
  await audioAdvances(a);

  await b.evaluate(() => window.fixtureWallet.switchNetwork("0x1"));
  await expect(
    b.getByRole("button", { name: "Switch to BSC Testnet" }),
  ).toBeVisible();
  await b.getByRole("button", { name: "Switch to BSC Testnet" }).click();
  await expect(
    b.getByRole("button", { name: "Switch to BSC Testnet" }),
  ).toHaveCount(0);
  const archive = admin.getByRole("region", {
    name: "Archive Pressing inventory",
  });
  await archive.getByText("Transfer an edition", { exact: true }).click();
  await archive.getByRole("button", { name: "Transfer", exact: true }).click();
  await admin
    .getByRole("dialog")
    .getByLabel("Recipient wallet address")
    .fill(fixture.a);
  await confirm(admin, "Confirm transfer");
  await counters(archive, 2, 0, 0, 2);

  await rpc("hardhat_mine", ["0x10"]);
  await go(visitor, "Market history");
  const analytics = visitor.getByRole("region", { name: "Market analytics" });
  await expect(analytics.getByText("0.055 tBNB")).toBeVisible();
  await expect(analytics.getByText("0.02 tBNB")).toBeVisible();
  await expect(analytics.getByText("0.025 tBNB")).toBeVisible();
  await expect(
    analytics.getByRole("img", { name: "Sale price in tBNB" }),
  ).toBeVisible();
  for (const period of ["24H", "30D", "All"]) {
    await analytics.getByRole("button", { name: period, exact: true }).click();
    await expect(
      analytics.getByRole("button", { name: period, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  const all = await (await guest.request.get("/api/market?period=All")).json();
  expect(all.metrics.sales).toBe(3);
  expect(all.events.some((event) => event.event === "OfferAuthorized")).toBe(
    false,
  );
  expect(all.metrics.volume).toBe("55000000000000000");
  expect(all.metrics.floor).toBe("20000000000000000");
  expect(
    all.events.some((event) => event.details.includes('"offerId":"2"')),
  ).toBe(false);
});

test("wallet sign-in, mobile navigation, finance chart, and release listing dialog remain operable", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await go(page, "Market history");
  const analytics = page.getByRole("region", { name: "Market analytics" });
  await analytics
    .getByRole("button", { name: "Floor price", exact: true })
    .click();
  await expect(
    analytics.getByRole("button", { name: "Floor price", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );

  const collectorContext = await wallet(browser, fixture.a);
  const collector = await collectorContext.newPage();
  await collector.setViewportSize({ width: 360, height: 800 });
  await collector.goto("/admin");
  await collector.getByRole("link", { name: "Go to sign in" }).click();
  await expect(
    collector.getByRole("radio", { name: "Admin / Artist" }),
  ).toBeChecked();
  const walletInput = collector.getByLabel("MetaMask wallet address");
  const submit = collector.getByRole("button", {
    name: "Sign in with MetaMask",
  });
  const signInError = collector.getByRole("main").getByRole("alert");
  expect(
    await collector.evaluate(() => document.documentElement.scrollWidth),
  ).toBe(360);
  await walletInput.fill("invalid-address");
  await submit.click();
  await expect(signInError).toContainText("public address");
  await walletInput.fill(fixture.admin);
  await submit.click();
  await expect(signInError).toContainText("matches the address");
  await walletInput.fill(fixture.a);
  await submit.click();
  await expect(signInError).toContainText("publisher role");
  await collector.getByRole("radio", { name: "Collector" }).check();
  await collector.evaluate(() => window.fixtureWallet.rejectSignIn());
  await submit.click();
  await expect(signInError).toContainText(/reject/i);
  expect(
    (await (await collectorContext.request.get("/api/session")).json()).address,
  ).toBe(null);
  await collector.goto("/collector");
  await expect(
    collector.getByRole("link", { name: "Go to sign in" }),
  ).toBeVisible();
  await collector.getByRole("link", { name: "Go to sign in" }).click();
  await signIn(collector, "Collector", fixture.a);
  await collectorContext.close();

  const adminContext = await wallet(browser, fixture.admin);
  const admin = await login(adminContext, "Admin", fixture.admin);
  await admin.setViewportSize({ width: 1054, height: 771 });
  await go(admin, "My releases");
  const release = admin
    .getByRole("region", { name: /inventory/ })
    .filter({
      has: admin.locator("button:enabled", { hasText: "List for sale" }),
    })
    .first();
  await release
    .getByRole("button", { name: "List for sale", exact: true })
    .click();
  const dialog = admin.getByRole("dialog", { name: "List for sale" });
  await expect(dialog.getByLabel("Quantity")).toBeVisible();
  await expect(dialog.getByLabel("Price per NFT (tBNB)")).toBeVisible();
  const centered = async (width, height) => {
    const box = await dialog.boundingBox();
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(3);
    expect(Math.abs(box.y + box.height / 2 - height / 2)).toBeLessThan(3);
  };
  await centered(1054, 771);
  const cover = await release.locator(".release-inventory-art").boundingBox();
  const cardBox = await release.boundingBox();
  expect(Math.abs(cover.width - cover.height)).toBeLessThan(2);
  expect(cardBox.width).toBeLessThanOrEqual(360);
  await admin.setViewportSize({ width: 390, height: 844 });
  expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await centered(390, 844);
  await admin.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
