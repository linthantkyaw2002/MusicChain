"use client";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  useAccount,
  useConfig,
  useBalance,
  useDisconnect,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useSignMessage,
} from "wagmi";
import { getConnection } from "wagmi/actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  formatEther,
  zeroAddress,
} from "viem";
import {
  AudioLines,
  Compass,
  Store,
  Library,
  ArrowLeftRight,
  Headphones,
  Tag,
  History as HistoryIcon,
  LayoutDashboard,
  Wallet,
  Search,
  Menu,
  X,
  BookOpen,
  Disc3,
  Play,
  ArrowUpRight,
  Radio,
  Upload,
  RefreshCw,
  Settings2,
  UserRound,
} from "lucide-react";
import { snapshot, demos, type Track } from "../lib/catalog";
import { marketAbi, nftAbi, publisherRole } from "../lib/abis";
import type { Settings } from "../lib/config";
import Actions, { type Action, type Operation } from "./Actions";
import Player from "./Player";
import ReleaseCard from "./ReleaseCard";
import EditionCard from "./EditionCard";
import Publish from "./Publish";
import History from "./History";
import TradeCenter, { type TradeFeed } from "./TradeCenter";
import SharedSongs, { type LoanView } from "./SharedSongs";
import PriceOffers, { type PriceOfferFeed } from "./PriceOffers";
import { isResaleSeller } from "../lib/price-offers";
import BulkListing from "./BulkListing";
import ReleaseInventory from "./ReleaseInventory";
import { releaseInventory } from "../lib/release-inventory";
import {
  apiJson,
  resetBrowserWallet,
  verifyBrowserWallet,
} from "../lib/browser-wallet";
import { savedCollectorName } from "../lib/collector";
import SetupPage from "./SetupPage";
import { AdminSetupForm } from "./AdminSetup";
const nav = [
  ["Discover", Compass],
  ["Marketplace", Store],
  ["Overview", LayoutDashboard],
  ["My collection", Library],
  ["Shared songs", Headphones],
  ["Price offers", Tag],
  ["Trade center", ArrowLeftRight],
  ["Market history", HistoryIcon],
  ["Upload music", Upload],
  ["My releases", Disc3],
  ["How it works", BookOpen],
] as const;
type Page = (typeof nav)[number][0];
const short = (a?: string) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
const same = (a?: string, b?: string) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
export type Workspace = "public" | "admin" | "collector";
type WorkspaceProps = {
  workspace: Workspace;
  settings: Settings;
  setupEnabled: boolean;
  uploadsConfigured: boolean;
};
export default function Studio(props: WorkspaceProps) {
  const { address, status } = useAccount();
  const signInRequired = props.workspace !== "public";
  const connected = status === "connected" && !!address;
  const session = useQuery({
    queryKey: ["wallet-sign-in", props.settings.nft, address],
    queryFn: () => apiJson<{ address: string | null }>("/api/session"),
    enabled: signInRequired && connected && !!props.settings.nft,
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
  });
  if (
    signInRequired &&
    (!connected || !same(session.data?.address ?? undefined, address))
  ) {
    const artist = props.workspace === "admin";
    const checking =
      status === "reconnecting" ||
      (connected && props.settings.nft && session.isPending);
    return (
      <SetupPage
        title={artist ? "Admin Studio" : "Collector Dashboard"}
        showWallet={false}
      >
        <section className="box">
          {checking ? (
            <p role="status">Checking your wallet sign-in…</p>
          ) : (
            <>
              {session.error && (
                <p className="setup-error" role="alert">
                  {session.error.message}
                </p>
              )}
              <p>Verify your MetaMask wallet to open your dashboard.</p>
              <Link
                className="setup-link primary"
                href={artist ? "/login?role=admin" : "/login"}
              >
                Go to sign in
              </Link>
            </>
          )}
        </section>
      </SetupPage>
    );
  }
  return (
    <StudioWorkspace key={props.workspace + ":" + (address || "")} {...props} />
  );
}

function StudioWorkspace({
  workspace,
  settings: s,
  setupEnabled,
  uploadsConfigured,
}: WorkspaceProps) {
  const artist = workspace === "admin";
  const collector = workspace === "collector";
  const offerCheckout = useReadContract({
    address: s.market,
    abi: marketAbi,
    functionName: "offerCheckoutVersion",
    chainId: 97,
    query: { enabled: collector && !!s.market, retry: false },
  });
  const checkoutError = offerCheckout.error;
  const upgradeNeeded =
    offerCheckout.data !== undefined ||
    (checkoutError instanceof BaseError &&
      !!checkoutError.walk(
        (error) =>
          error instanceof ContractFunctionZeroDataError ||
          error instanceof ContractFunctionRevertedError,
      ));
  const checkoutNotice =
    offerCheckout.data === 1n
      ? undefined
      : offerCheckout.isFetching
        ? "Checking buyer-only checkout…"
        : upgradeNeeded
          ? "Offers on this marketplace require the buyer-only checkout upgrade. An admin can enable it in Admin setup."
          : "MusicChain could not check buyer-only checkout. Try opening the offer again shortly.";
  const label = artist
    ? "Admin Studio"
    : collector
      ? "Collector Dashboard"
      : "MusicChain";
  const initialPage: Page = artist
    ? "Upload music"
    : collector
      ? "Marketplace"
      : "Discover";
  const { address, chainId } = useAccount();
  const [collectorName] = useState(() => savedCollectorName(address));
  const { disconnectAsync } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const router = useRouter();
  const queries = useQueryClient();
  const config = useConfig();
  const { signMessageAsync } = useSignMessage();
  const c = usePublicClient({ chainId: 97 });
  const balance = useBalance({
    address,
    chainId: 97,
    query: {
      enabled: workspace !== "public" && !!address,
      refetchInterval: artist ? 15000 : false,
    },
  });
  const publisher = useReadContract({
    address: s.nft,
    abi: nftAbi,
    functionName: "hasRole",
    args: [publisherRole, address || zeroAddress],
    chainId: 97,
    query: { enabled: artist && !!(s.nft && address), refetchInterval: 20000 },
  });
  const configuredAdmin = same(address, s.admin);
  const publisherVerified = publisher.data === true && !publisher.isError;
  const canOpenAdmin = s.nft
    ? publisherVerified || (configuredAdmin && publisher.isPending)
    : s.admin
      ? configuredAdmin
      : setupEnabled;
  const live = !!(s.nft && s.market && s.trade);
  const q = useQuery({
    queryKey: ["catalog", s],
    queryFn: () => snapshot(c!, s),
    enabled:
      live &&
      !!c &&
      (workspace === "public" || (!!address && (!artist || canOpenAdmin))),
    refetchInterval: 20000,
  });
  const [page, setPage] = useState<Page>(initialPage),
    [search, setSearch] = useState(""),
    [genre, setGenre] = useState("All genres"),
    [drawer, setDrawer] = useState(false),
    [action, setAction] = useState<Action>(),
    [message, setMessage] = useState(""),
    [selection, setSelection] = useState<{
      track: Track;
      seq: number;
      full?: { source: string; access: string };
    }>(),
    [listingRelease, setListingRelease] = useState<Track>(),
    [openingTrack, setOpeningTrack] = useState<string>();
  const playbackRequest = useRef(0);
  const walletParam =
    workspace !== "public" && chainId === 97 ? address : undefined;
  const trades = useQuery({
    queryKey: ["trade-feed", s.trade, walletParam],
    queryFn: () =>
      apiJson<TradeFeed>(
        "/api/trades" + (walletParam ? "?wallet=" + walletParam : ""),
      ),
    enabled:
      live && collector && (page === "Trade center" || page === "Overview"),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data && query.state.data.indexed < query.state.data.confirmed
        ? 4000
        : 12000,
  });
  const loanFeed = useQuery({
    queryKey: ["playback-loans", s.nft, walletParam],
    queryFn: async () => {
      const session = await apiJson<{ address: string | null }>("/api/session");
      if (!same(session.address ?? undefined, walletParam))
        return { loans: [], verified: false };
      const view = await apiJson<{ loans: LoanView[] }>(
        "/api/loans?wallet=" + walletParam,
      );
      return { ...view, verified: true };
    },
    enabled: live && !!walletParam && collector && page === "Shared songs",
    refetchInterval: (query) => (query.state.data?.loans.length ? 6000 : 20000),
    gcTime: 0,
  });
  const buyerOffers = useQuery({
    queryKey: ["price-offers", s.market, walletParam],
    queryFn: () =>
      apiJson<PriceOfferFeed>("/api/price-offers?wallet=" + walletParam),
    enabled: live && !!walletParam && collector && page === "Price offers",
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.data?.offers.some(
        (offer) => offer.status === "pending" || offer.status === "accepted",
      )
        ? 6000
        : 12000,
  });
  const go = (p: Page) => {
    setPage(p);
    setDrawer(false);
    setSearch("");
    setGenre("All genres");
    if (
      live &&
      c &&
      [
        "Overview",
        "My releases",
        "My collection",
        "Price offers",
        "Shared songs",
      ].includes(p)
    )
      void q.refetch();
  };
  const tracks = q.data?.tracks || [],
    listings = tracks.filter((t) => t.price > 0n),
    owned = tracks.filter((t) => same(t.owner, address)),
    myListed = listings.filter((t) => same(t.seller, address)),
    offers = (trades.data?.offers || []).filter(
      (o) => same(address, o.maker) || same(address, o.taker),
    );
  const inventory =
    artist && address ? releaseInventory(tracks, address) : undefined;
  const listingStock =
    listingRelease === undefined
      ? undefined
      : [
          ...(inventory?.published ?? []),
          ...(inventory?.otherOwned ?? []),
        ].find((stock) => stock.release.release === listingRelease.release);
  const roleName = artist
    ? "Admin / Artist"
    : collectorName ||
      (same(address, s.userA)
        ? "User A"
        : same(address, s.userB)
          ? "User B"
          : "Collector");
  function select(track: Track) {
    playbackRequest.current++;
    setOpeningTrack(undefined);
    setMessage("");
    setSelection((prev) => ({ track, seq: (prev?.seq || 0) + 1 }));
  }
  async function verify() {
    if (!address || workspace === "public")
      throw Error("Connect your wallet to play the full track.");
    function checkWallet() {
      const active = getConnection(config);
      if (!same(active.address, address))
        throw Error("The connected wallet changed. Try again.");
      if (active.chainId !== 97)
        throw Error("Switch MetaMask to BSC Testnet first.");
    }
    await verifyBrowserWallet(
      address,
      (text) => signMessageAsync({ account: address, message: text }),
      checkWallet,
    );
  }
  async function playFull(track: Track, edition: bigint) {
    const request = ++playbackRequest.current;
    const stillSelected = () =>
      request === playbackRequest.current &&
      same(getConnection(config).address, address) &&
      getConnection(config).chainId === 97;
    setSelection(undefined);
    setOpeningTrack(track.title);
    setMessage("");
    try {
      await verify();
      if (!stillSelected()) return;
      const wallet = "?wallet=" + address;
      const access = "/api/audio/access/" + edition + wallet;
      await apiJson(access);
      if (!stillSelected()) return;
      setSelection({
        track,
        seq: request,
        full: { access, source: "/api/audio/full/" + edition + wallet },
      });
    } catch (error) {
      if (
        request === playbackRequest.current &&
        same(getConnection(config).address, address)
      )
        setMessage(
          error instanceof Error ? error.message : "Full playback unavailable.",
        );
    } finally {
      if (request === playbackRequest.current) setOpeningTrack(undefined);
    }
  }
  function playTrack(track: Track) {
    if (collector && page === "My collection" && same(track.owner, address)) {
      void playFull(track, track.id);
    } else {
      select(track);
    }
  }
  async function refresh() {
    await Promise.all([
      q.refetch(),
      queries.invalidateQueries({ queryKey: ["trade-feed"] }),
      queries.invalidateQueries({ queryKey: ["playback-loans"] }),
      queries.invalidateQueries({ queryKey: ["price-offers"] }),
      queries.invalidateQueries({ queryKey: ["market-history"] }),
    ]);
  }
  async function signOut() {
    await resetBrowserWallet().catch(() => {});
    await disconnectAsync();
    router.replace("/login");
  }

  function start(kind: Operation, t: Track) {
    if (!address || workspace === "public") {
      router.push("/login");
      return;
    }
    if (
      kind === "Make price offer" &&
      offerCheckout.isError &&
      !upgradeNeeded &&
      same(t.market, s.market)
    ) {
      void offerCheckout.refetch();
    }
    if (artist && kind === "List for sale") {
      setListingRelease(t);
      return;
    }
    if (artist && kind !== "Transfer" && kind !== "Cancel listing") return;
    setAction({ kind, track: t });
  }
  const group = (title: string, names: Page[]) => (
    <div className="navgroup">
      <small>{title}</small>
      {nav
        .filter(([name]) => names.includes(name))
        .sort(([a], [b]) => names.indexOf(a) - names.indexOf(b))
        .map(([name, Icon]) => (
          <button
            key={name}
            className={page === name ? "active" : ""}
            aria-current={page === name ? "page" : undefined}
            onClick={() => go(name)}
          >
            <Icon size={17} />
            {name}
          </button>
        ))}
    </div>
  );
  const setup = (
    <div className="notice setup-notice">
      <Radio size={18} />
      <div>
        <strong>BSC Testnet deployment pending</strong>
        <p>
          {artist
            ? "Deploy or link the MusicChain contracts before publishing."
            : "Listings will appear after the Admin connects the MusicChain deployment."}
        </p>
      </div>
      {artist && setupEnabled && (
        <Link className="setup-link primary" href="/setup/admin">
          Open Admin setup
        </Link>
      )}
    </div>
  );
  const hasTestnetGas = balance.data?.value !== 0n;
  const publishingSetup = useRef<HTMLDetailsElement>(null);
  const publishBlockers: string[] = [];
  if (!s.nft)
    publishBlockers.push("Deploy the Music NFT contract to enable minting.");
  else if (!publisherVerified)
    publishBlockers.push(
      "Waiting for BSC Testnet to verify your publisher role.",
    );
  if (!uploadsConfigured)
    publishBlockers.push(
      "Add a Pinata JWT to upload your recording and cover.",
    );
  if (chainId !== 97) publishBlockers.push("Switch MetaMask to BSC Testnet.");
  if (!hasTestnetGas)
    publishBlockers.push("Your wallet needs tBNB to pay testnet gas.");
  const releaseShelf = tracks.filter((track) => track.edition === 1n);
  const discoverTracks = live ? releaseShelf : setupEnabled ? demos : [];
  const library =
    page === "Discover"
      ? discoverTracks
      : page === "Marketplace"
        ? listings
        : owned;
  const filtered = library.filter(
    (t) =>
      (genre === "All genres" || t.genre === genre) &&
      (t.title + " " + t.artist).toLowerCase().includes(search.toLowerCase()),
  );
  const catalog = ["Discover", "Marketplace", "My collection"].includes(page);
  const featured = discoverTracks.find((track) => track.image && track.audio);
  const unavailable = library.some((track) => track.metadataUnavailable);
  const queueSource =
    catalog &&
    (page === "My collection" || filtered.some((track) => track.audio))
      ? filtered
      : discoverTracks;
  const queue = [
    ...new Map(
      queueSource
        .filter((track) => track.audio || page === "My collection")
        .map((track) => [track.release || track.title, track]),
    ).values(),
  ];
  if (artist && !canOpenAdmin) {
    const checking = !!s.nft && publisher.isPending;
    return (
      <SetupPage title={label}>
        <section className="box">
          <h2>
            {checking
              ? "Checking publisher access…"
              : publisher.isError
                ? "Publisher check unavailable"
                : "Admin wallet required"}
          </h2>
          {!checking && (
            <p>
              {publisher.isError
                ? "MusicChain couldn’t read the publisher role on BSC Testnet."
                : "Select your authorized publisher account in MetaMask, or continue to your collector dashboard."}
            </p>
          )}
          {publisher.isError && (
            <button type="button" onClick={() => void publisher.refetch()}>
              Retry
            </button>
          )}
          {!checking && (
            <Link className="setup-link" href="/collector">
              Open Collector Dashboard
            </Link>
          )}
        </section>
      </SetupPage>
    );
  }
  return (
    <div className="shell">
      <aside className={drawer ? "open" : ""}>
        <div className="brand">
          <span>
            <AudioLines size={24} />
          </span>
          MusicChain
          <button
            className="mobile icon"
            onClick={() => setDrawer(false)}
            aria-label="Close navigation"
          >
            <X />
          </button>
        </div>
        {workspace === "public" &&
          group("EXPLORE", ["Discover", "Marketplace", "Market history"])}
        {artist &&
          group("ADMIN STUDIO", [
            "Upload music",
            "My releases",
            "Marketplace",
            "Overview",
          ])}
        {collector &&
          group("COLLECTOR DASHBOARD", [
            "Marketplace",
            "My collection",
            "Shared songs",
            "Price offers",
            "Trade center",
            "Overview",
          ])}
        <div className="sidebottom">
          {group("RESOURCES", ["How it works"])}
          <div className="navgroup setup-nav">
            {workspace !== "public" && (
              <Link href="/">
                <Compass size={17} /> Discover
              </Link>
            )}
            {collector && (
              <Link href="/setup/user">
                <UserRound size={17} /> Collector setup
              </Link>
            )}
            {artist && setupEnabled && (
              <Link href="/setup/admin">
                <Settings2 size={17} /> Admin setup
              </Link>
            )}
          </div>
          <div className="network">
            <i /> BSC Testnet <span>97</span>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="mobile icon"
            onClick={() => setDrawer(true)}
            aria-label="Open navigation"
          >
            <Menu />
          </button>
          <span className="crumb">
            {label} <b>/</b> <strong>{page}</strong>
          </span>
          <div className="topright">
            <span className="online">
              <i /> Testnet
            </span>
            {workspace === "public" ? (
              <Link className="wallet setup-link" href="/login">
                <Wallet size={16} /> Sign in
              </Link>
            ) : (
              <button
                className="wallet"
                title={address}
                aria-label="Sign out"
                type="button"
                onClick={() =>
                  signOut().catch(() =>
                    setMessage("Could not sign out. Try again."),
                  )
                }
              >
                <Wallet size={16} /> {short(address)}{" "}
                <span className="signout-label">Sign out</span>
              </button>
            )}
          </div>
        </header>
        <article>
          {message && (
            <div className="notice" role="alert">
              {message}
              <button onClick={() => setMessage("")} aria-label="Dismiss">
                ×
              </button>
            </div>
          )}
          {address && chainId !== 97 && (
            <button
              className="primary"
              onClick={() =>
                switchChainAsync({ chainId: 97 }).catch((e) =>
                  setMessage(e.message),
                )
              }
            >
              Switch to BSC Testnet
            </button>
          )}
          {!live &&
            page !== "Upload music" &&
            (workspace !== "public" ||
              page === "Marketplace" ||
              !setupEnabled) &&
            setup}
          {page === "Discover" ? (
            <>
              <div className="eyebrow">
                <i /> MUSIC MARKETPLACE
              </div>
              <h1>
                Discover music<span>.</span>
              </h1>
              <p className="intro">
                Independent sounds. Limited editions. Yours to collect.
              </p>
              {featured && (
                <section className="hero release-hero">
                  <div className="herocopy">
                    <small>
                      <Radio size={14} />{" "}
                      {featured.id ? "FEATURED RELEASE" : "STUDIO PREVIEW"}
                    </small>
                    <h2>{featured.title}</h2>
                    {featured.artist && (
                      <p>
                        {featured.artist}
                        {featured.genre && (
                          <>
                            {" "}
                            <b>·</b> {featured.genre}
                          </>
                        )}
                      </p>
                    )}
                    <button className="light" onClick={() => select(featured)}>
                      <Play size={14} fill="currentColor" /> Play{" "}
                      {featured.title}
                    </button>
                  </div>
                  <div className="heroart">
                    <div className="vinyl" />
                    <Image
                      width={400}
                      height={400}
                      unoptimized
                      src={featured.image}
                      alt={featured.title + " cover artwork"}
                      priority
                    />
                  </div>
                </section>
              )}
            </>
          ) : (
            <>
              <div className="eyebrow">
                <i /> {collector ? roleName : label}
              </div>
              <h1>
                {page === "Upload music" ? "Upload & mint music" : page}
                <span>.</span>
              </h1>
            </>
          )}
          {q.isError && (
            <div className="notice" role="alert">
              Contract state unavailable. {q.error.message}
              <button onClick={() => q.refetch()}>
                <RefreshCw size={15} /> Retry
              </button>
            </div>
          )}
          {live && q.isLoading && <p>Reading BSC Testnet…</p>}
          {openingTrack && (
            <p role="status">Verifying playback for {openingTrack}…</p>
          )}
          {catalog && (
            <>
              <div className="sectionTitle">
                <div>
                  <small>
                    {page === "Discover" ? "THE CATALOG" : "EDITIONS"}
                  </small>
                  <h2>
                    {page === "Discover"
                      ? "Release shelf"
                      : page === "Marketplace"
                        ? "Listed editions"
                        : "Music editions"}
                  </h2>
                </div>
                {page === "Discover" && (
                  <button className="link" onClick={() => go("Marketplace")}>
                    Marketplace <ArrowUpRight size={15} />
                  </button>
                )}
              </div>
              <div className="toolbar">
                <label className="search">
                  <Search size={16} />
                  <input
                    aria-label="Search music"
                    placeholder="Search tracks or artists"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <select
                  aria-label="Filter genre"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                >
                  {["All genres", ...new Set(library.map((t) => t.genre))].map(
                    (g) => (
                      <option key={g}>{g}</option>
                    ),
                  )}
                </select>
              </div>
              {unavailable && (
                <div className="notice">
                  <div>
                    <strong>
                      Some release details are temporarily unavailable.
                    </strong>
                    <p>You can still view the editions and verify ownership.</p>
                  </div>
                  <button type="button" onClick={() => void q.refetch()}>
                    <RefreshCw size={15} /> Retry metadata
                  </button>
                </div>
              )}
              <div className="cards">
                {filtered.map((track) => (
                  <ReleaseCard
                    key={track.id ? String(track.id) : track.title}
                    track={track}
                    nft={s.nft}
                    wallet={address}
                    workspace={workspace}
                    selected={
                      !!selection && selection.track.release === track.release
                    }
                    fullPlayback={
                      page === "My collection" && same(track.owner, address)
                    }
                    onPlay={() => playTrack(track)}
                    priceOffers={
                      collector &&
                      page === "Marketplace" &&
                      isResaleSeller(track.seller, track.publisher, s.admin)
                    }
                    onAction={(operation) => start(operation, track)}
                  />
                ))}
              </div>
              {!filtered.length && !(live && q.isLoading) && (
                <div className="empty">
                  <Disc3 />
                  <h3>
                    {search || genre !== "All genres"
                      ? "No matching editions"
                      : page === "Marketplace"
                        ? "No active listings"
                        : page === "My collection"
                          ? "Your collection is empty"
                          : "No editions yet"}
                  </h3>
                  {search || genre !== "All genres" ? (
                    <p>Try another search or genre.</p>
                  ) : page === "My collection" ? (
                    <button type="button" onClick={() => go("Marketplace")}>
                      Browse marketplace
                    </button>
                  ) : null}
                </div>
              )}
            </>
          )}
          {page === "My releases" && inventory && (
            <div className="release-inventory-list">
              {inventory.published.map((stock) => (
                <ReleaseInventory
                  key={String(stock.release.release)}
                  stock={stock}
                  onList={() => start("List for sale", stock.release)}
                  onTransfer={(edition) => start("Transfer", edition)}
                />
              ))}
              {q.data && !inventory.published.length && (
                <section className="box product-panel release-inventory-empty">
                  <p>Your published releases will appear here.</p>
                  <button type="button" onClick={() => go("Upload music")}>
                    Upload music
                  </button>
                </section>
              )}
              {!!inventory.otherOwned.length && (
                <>
                  <h2>Other held editions</h2>
                  {inventory.otherOwned.map((stock) => (
                    <ReleaseInventory
                      key={String(stock.release.release)}
                      stock={stock}
                      acquired
                      onList={() => start("List for sale", stock.release)}
                      onTransfer={(edition) => start("Transfer", edition)}
                    />
                  ))}
                </>
              )}
            </div>
          )}
          {["My collection", "My releases"].includes(page) && live && (
            <section
              className="edition-activity"
              aria-label="Active listings on the market"
            >
              <h2>Active listings on the market</h2>
              {myListed.length > 0 ? (
                <div className="cards edition-grid">
                  {myListed.map((track) => (
                    <EditionCard
                      key={String(track.id)}
                      track={track}
                      token={track.id}
                      actions={
                        <button
                          type="button"
                          onClick={() => start("Cancel listing", track)}
                        >
                          Cancel listing
                        </button>
                      }
                    >
                      <dl className="edition-card-metrics">
                        <div>
                          <dt>Asking price</dt>
                          <dd>{formatEther(track.price)} tBNB</dd>
                        </div>
                      </dl>
                    </EditionCard>
                  ))}
                </div>
              ) : (
                <p>
                  {q.data
                    ? "You have no active listings."
                    : "Waiting for current listings."}
                </p>
              )}
            </section>
          )}
          {page === "Overview" && (
            <div className="dashboard-overview">
              <div className="stats">
                {(artist
                  ? [
                      ["My releases", q.data && inventory?.published.length],
                      ["Available stock", q.data && owned.length],
                      ["Active listings", q.data && myListed.length],
                    ]
                  : [
                      ["Collection", q.data && owned.length],
                      ["Active listings", q.data && myListed.length],
                      [
                        "Open trades",
                        trades.data &&
                          offers.filter(
                            (offer) =>
                              offer.status === 1 &&
                              Number(offer.expiresAt) > trades.data.now,
                          ).length,
                      ],
                      [
                        "Balance (tBNB)",
                        balance.data && formatEther(balance.data.value),
                      ],
                    ]
                ).map(([name, value]) => (
                  <div className="box" key={String(name)}>
                    <small>{name}</small>
                    <h2>{value === undefined ? "—" : String(value)}</h2>
                  </div>
                ))}
              </div>
            </div>
          )}
          {page === "Upload music" && artist && (
            <>
              {publishBlockers.length > 0 && (
                <section
                  id="publishing-setup"
                  className="box publish-setup"
                  aria-label="Publishing readiness"
                >
                  <h2>Get ready to publish</h2>
                  <p>
                    You can choose your MP3 and artwork below while you finish
                    setup.
                  </p>
                  <ul className="publish-checks">
                    <li>
                      <span>BSC Testnet wallet</span>
                      <strong>
                        {chainId === 97 ? "Connected" : "Switch network"}
                      </strong>
                    </li>
                    <li>
                      <span>Admin wallet gas</span>
                      <strong>
                        {!balance.data
                          ? "Check MetaMask"
                          : hasTestnetGas
                            ? formatEther(balance.data.value) + " tBNB"
                            : "0 tBNB · funding needed"}
                      </strong>
                    </li>
                    <li>
                      <span>Music NFT contract</span>
                      <strong>
                        {publisherVerified
                          ? "Publisher verified"
                          : s.nft
                            ? "Checking publisher…"
                            : "Deploy or link contract"}
                      </strong>
                    </li>
                    <li>
                      <span>Pinata upload key</span>
                      <strong>{uploadsConfigured ? "Saved" : "Add JWT"}</strong>
                    </li>
                  </ul>
                  {balance.data?.value === 0n && (
                    <div className="setup-actions">
                      <a
                        className="setup-link"
                        href="https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Get testnet BNB ↗
                      </a>
                      <button
                        type="button"
                        onClick={() => void balance.refetch()}
                      >
                        Refresh balance
                      </button>
                    </div>
                  )}
                  {setupEnabled && (!s.nft || !uploadsConfigured) && (
                    <details ref={publishingSetup}>
                      <summary>Configure publishing</summary>
                      <AdminSetupForm
                        settings={s}
                        pinataConfigured={uploadsConfigured}
                        inStudio
                      />
                    </details>
                  )}
                </section>
              )}
              <Publish
                nft={s.nft}
                blockers={publishBlockers}
                onOpenSetup={() => {
                  if (publishingSetup.current)
                    publishingSetup.current.open = true;
                }}
                onConfirmed={() => void q.refetch()}
                onListEditions={() => go("My releases")}
              />
            </>
          )}
          {collector && page === "Trade center" && live && (
            <TradeCenter
              feed={trades.data}
              tracks={tracks}
              address={walletParam}
              verify={verify}
              refresh={trades.refetch}
              pending={trades.isPending}
              error={trades.error?.message}
              act={setAction}
            />
          )}
          {["Market history", "Overview"].includes(page) && live && (
            <History
              deployment={s.nft}
              wallet={walletParam}
              verify={verify}
              showAnalytics
            />
          )}
          {collector && page === "Shared songs" && address && live && (
            <SharedSongs
              address={address}
              loans={loanFeed.data?.loans ?? []}
              verified={loanFeed.data?.verified ?? false}
              loading={!!walletParam && loanFeed.isPending}
              tracks={tracks}
              verify={verify}
              refresh={() => Promise.all([q.refetch(), loanFeed.refetch()])}
              onPlay={(track, edition) => void playFull(track, edition)}
            />
          )}
          {collector && page === "Price offers" && address && live && (
            <PriceOffers
              wallet={address}
              tracks={tracks}
              data={buyerOffers.data}
              checkoutNotice={checkoutNotice}
              pending={!!walletParam && buyerOffers.isPending}
              error={buyerOffers.error?.message}
              verify={verify}
              refresh={() => Promise.all([q.refetch(), buyerOffers.refetch()])}
              browse={() => go("Marketplace")}
              onAction={setAction}
            />
          )}
          {page === "How it works" && (
            <section className="box">
              <h2>From recording to record shelf</h2>
              <p>Create → Mint → Collect → Trade</p>
              <p>
                A publisher declares permission to release a recording and mints
                a fixed edition supply. Collectors can verify ownership, buy,
                resell and swap editions using native tBNB payments and ERC-721
                transfers.
              </p>
              <p>
                Previews are public. Full playback requires an owned edition or
                an active playback loan. Personal-use terms travel with the
                collectible. Copyright stays with the rights holder.
              </p>
              <p>
                Traditional downloads provide access to a file. MusicChain adds
                a transferable collectible with on-chain publisher provenance.
                Older releases were published publicly on IPFS. Copyright stays
                with the rights holder.
              </p>
            </section>
          )}
        </article>
      </main>
      <Player
        selection={selection?.full && chainId !== 97 ? undefined : selection}
        queue={queue}
        onSelect={playTrack}
      />
      {artist && listingRelease && address && s.nft && s.market && (
        <BulkListing
          key={String(listingRelease.release)}
          wallet={address}
          nft={s.nft}
          market={s.market}
          release={listingRelease}
          available={listingStock?.owned ?? []}
          refresh={refresh}
          close={() => setListingRelease(undefined)}
        />
      )}
      {action && (
        <Actions
          action={action}
          settings={s}
          tracks={tracks}
          offerUnavailable={
            same(action.track.market, s.market)
              ? checkoutNotice
              : "This edition is listed on a previous marketplace. The seller can cancel and relist it on the upgraded marketplace to enable offers."
          }
          close={() => setAction(undefined)}
          refresh={refresh}
          verify={verify}
        />
      )}
    </div>
  );
}
