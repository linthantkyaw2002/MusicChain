import { chmodSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ServiceError } from "./server-chain";

export function dataDirectory() {
  const directory =
    process.env.MUSICCHAIN_DATA_DIR || join(process.cwd(), ".musicchain");
  if (!isAbsolute(directory))
    throw new ServiceError("Set MUSICCHAIN_DATA_DIR to an absolute path.", 503);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

const databases = new Map<string, DatabaseSync>();

export function store() {
  const file = join(dataDirectory(), "musicchain.sqlite");
  const previous = databases.get(file);
  if (previous) return previous;
  const db = new DatabaseSync(file, { timeout: 5000 });
  chmodSync(file, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS wallet_challenges (
      nonce TEXT PRIMARY KEY, address TEXT NOT NULL, scope TEXT NOT NULL,
      message TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wallet_sessions (
      hash TEXT PRIMARY KEY, address TEXT NOT NULL, scope TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audio_assets (
      collection TEXT NOT NULL, uri TEXT NOT NULL, publisher TEXT NOT NULL, binding TEXT NOT NULL,
      encrypted_cid TEXT NOT NULL, wrapped_key TEXT NOT NULL, bytes INTEGER NOT NULL,
      PRIMARY KEY (collection, uri)
    );
    CREATE TABLE IF NOT EXISTS playback_loans (
      collection TEXT NOT NULL, token TEXT NOT NULL, borrower TEXT NOT NULL,
      lender TEXT NOT NULL, block TEXT NOT NULL, block_hash TEXT NOT NULL, expires INTEGER NOT NULL,
      PRIMARY KEY (collection, token, borrower)
    );
    CREATE INDEX IF NOT EXISTS playback_loans_borrower ON playback_loans (collection, borrower, expires);
    CREATE TABLE IF NOT EXISTS preview_cache (
      cid TEXT PRIMARY KEY, preview BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_cursors (
      deployment TEXT PRIMARY KEY, next_block INTEGER NOT NULL, last_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS chain_events (
      deployment TEXT NOT NULL, block INTEGER NOT NULL, position INTEGER NOT NULL,
      timestamp INTEGER NOT NULL, tx TEXT NOT NULL, event TEXT NOT NULL,
      token TEXT, wallet_a TEXT, wallet_b TEXT, value TEXT, details TEXT NOT NULL,
      PRIMARY KEY (deployment, block, position)
    );
    CREATE INDEX IF NOT EXISTS chain_events_token ON chain_events (deployment, token, block, position);
    CREATE TABLE IF NOT EXISTS trade_cutovers (
      contract TEXT PRIMARY KEY, legacy_offer_count TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trade_intents (
      contract TEXT NOT NULL, maker TEXT NOT NULL, taker TEXT NOT NULL,
      offered TEXT NOT NULL, requested TEXT NOT NULL, expiry TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('public', 'private')),
      PRIMARY KEY (contract, maker, taker, offered, requested, expiry)
    );
    CREATE TABLE IF NOT EXISTS price_offers (
      id INTEGER PRIMARY KEY,
      collection TEXT NOT NULL, market TEXT NOT NULL, token TEXT NOT NULL,
      listing TEXT NOT NULL, seller TEXT NOT NULL, buyer TEXT NOT NULL,
      ask TEXT NOT NULL, amount TEXT NOT NULL, expires INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','withdrawn','expired'))
    );
    CREATE INDEX IF NOT EXISTS price_offers_buyer ON price_offers (collection, market, buyer, id);
    CREATE INDEX IF NOT EXISTS price_offers_seller ON price_offers (collection, market, seller, id);
    CREATE UNIQUE INDEX IF NOT EXISTS price_offers_one_per_buyer
      ON price_offers (collection, market, token, listing, buyer) WHERE status IN ('pending','accepted');
    CREATE UNIQUE INDEX IF NOT EXISTS price_offers_one_accepted
      ON price_offers (collection, market, token, listing) WHERE status = 'accepted';
    CREATE TABLE IF NOT EXISTS price_offer_activity (
      offer_id INTEGER PRIMARY KEY,
      cancel_hash TEXT, prepared_until INTEGER,
      outcome TEXT CHECK(outcome IN ('filled','listing_cancelled','sold','listing_changed'))
    );
  `);
  databases.set(file, db);
  return db;
}

export function transaction<T>(run: (db: DatabaseSync) => T) {
  const db = store();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
