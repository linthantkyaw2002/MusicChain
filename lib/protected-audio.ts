import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDirectory, store, transaction } from "./store";
import { ServiceError } from "./server-chain";

function masterKey() {
  const configured = process.env.MUSICCHAIN_AUDIO_KEY;
  if (configured !== undefined) {
    if (/^[a-fA-F0-9]{64}$/.test(configured))
      return Buffer.from(configured, "hex");
    throw new ServiceError("Configure a valid server audio key.", 503);
  }
  if (process.env.MUSICCHAIN_LOCAL_SETUP !== "1")
    throw new ServiceError(
      "Configure the server audio key before publishing.",
      503,
    );
  const path = join(dataDirectory(), "audio-master.key");
  try {
    const key = readFileSync(path);
    if (key.length === 32) return key;
    throw new ServiceError("The local audio key is invalid.", 503);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  // Publish the complete key atomically, including when multiple workers initialize.
  const temp = path + "." + randomUUID();
  writeFileSync(temp, randomBytes(32), { mode: 0o600, flag: "wx" });
  try {
    linkSync(temp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    unlinkSync(temp);
  }
  return masterKey();
}

function seal(data: Buffer, key: Buffer, context: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
}

function unseal(data: Buffer, key: Buffer, context: string) {
  if (data.length <= 28) throw new Error("Invalid encrypted asset.");
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12), {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

export function encryptAudio(
  audio: Buffer,
  collection: string,
  binding: string,
) {
  const context = collection.toLowerCase() + ":" + binding;
  const key = randomBytes(32);
  return {
    encrypted: seal(audio, key, context + ":audio"),
    wrappedKey: seal(key, masterKey(), context + ":key").toString("base64"),
  };
}

export function saveAudio(
  collection: string,
  uri: string,
  publisher: string,
  binding: string,
  cid: string,
  wrappedKey: string,
  bytes: number,
  preview: Buffer,
) {
  transaction((db) => {
    db.prepare("INSERT INTO audio_assets VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      collection.toLowerCase(),
      uri,
      publisher.toLowerCase(),
      binding,
      cid,
      wrappedKey,
      bytes,
    );
    db.prepare("INSERT INTO preview_cache VALUES (?, ?)").run(
      collection.toLowerCase() + ":" + uri,
      preview,
    );
  });
}

export function storedAudio(collection: string, uri: string) {
  return store()
    .prepare(
      "SELECT publisher, binding, encrypted_cid, wrapped_key, bytes FROM audio_assets WHERE collection = ? AND uri = ?",
    )
    .get(collection.toLowerCase(), uri) as
    | {
        publisher: string;
        binding: string;
        encrypted_cid: string;
        wrapped_key: string;
        bytes: number;
      }
    | undefined;
}

export function decryptAudio(
  encrypted: Buffer,
  collection: string,
  asset: NonNullable<ReturnType<typeof storedAudio>>,
) {
  if (encrypted.length !== asset.bytes + 28)
    throw new Error("Encrypted asset length mismatch.");
  const context = collection.toLowerCase() + ":" + asset.binding;
  const key = unseal(
    Buffer.from(asset.wrapped_key, "base64"),
    masterKey(),
    context + ":key",
  );
  return unseal(encrypted, key, context + ":audio");
}
