import {
  appOrigin,
  requireOrigin,
  ServiceError,
} from "../../../lib/server-chain";
import { encryptAudio, saveAudio } from "../../../lib/protected-audio";
import { mp3Preview } from "../../../lib/mp3-preview";
import { isIpfsCid } from "../../../lib/ipfs-uri";
import { loadConfiguration } from "../../../lib/config";
import { randomUUID } from "node:crypto";
import {
  createPublicClient,
  http,
  isAddress,
  isHex,
  keccak256,
  toBytes,
  verifyMessage,
} from "viem";
import type { Address } from "viem";
import { nftAbi } from "../../../lib/abis";
import { bscTestnet } from "viem/chains";
import {
  declaration,
  maxAudio,
  maxCover,
  maxRequest,
  personalUse,
} from "../../../lib/release";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const challenges = new Map<
  string,
  {
    address: Address;
    nft: Address;
    message: string;
    origin: string;
    expires: number;
  }
>();
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
function fail(error: unknown) {
  if (error instanceof UploadError || error instanceof ServiceError)
    return reply({ error: error.message }, error.status);
  return reply(
    {
      error:
        "The upload service could not complete this request. Check the RPC and Pinata configuration and retry.",
    },
    502,
  );
}
async function settings() {
  const {
    settings: { nft },
    pinataJwt: jwt,
  } = await loadConfiguration();
  if (!nft || !isAddress(nft))
    throw new UploadError(
      "Deploy or link the Music NFT contract before publishing.",
      503,
    );
  if (!jwt)
    throw new UploadError(
      "Add a Pinata JWT in Admin setup before uploading.",
      503,
    );
  return { nft, jwt };
}
export async function GET(req: Request) {
  try {
    const { nft } = await settings();
    const url = new URL(req.url);
    const origin = appOrigin(req);
    const address = url.searchParams.get("address") || "";
    if (!isAddress(address))
      throw new UploadError("A publisher address is required.", 400);
    const now = Date.now();
    for (const [id, value] of challenges)
      if (value.expires < now) challenges.delete(id);
    if (challenges.size >= 512)
      throw new UploadError(
        "Upload authorizations are busy. Try again in five minutes.",
        429,
      );
    const nonce = randomUUID();
    const expires = now + 5 * 60_000;
    const message = [
      "Authorize one MusicChain release upload",
      "Origin: " + origin,
      "Publisher: " + address,
      "Chain: 97",
      "MusicNFT: " + nft,
      "Nonce: " + nonce,
      "Expires: " + new Date(expires).toISOString(),
    ].join("\n");
    challenges.set(nonce, { address, nft, message, origin, expires });
    return reply({ nonce, message });
  } catch (error) {
    return fail(error);
  }
}
function field(form: FormData, key: string, max: number, required = true) {
  const raw = form.get(key) ?? "";
  if (typeof raw !== "string" || (required && !raw.trim()) || raw.length > max)
    throw new UploadError("Invalid field: " + key, 400);
  return raw.trim();
}
async function uploadForm(req: Request) {
  const tooLarge = new UploadError(
    "The recording and artwork exceed the upload size limit.",
    413,
  );
  if (Number(req.headers.get("content-length")) > maxRequest) throw tooLarge;
  const contentType = req.headers.get("content-type");
  if (
    !contentType ||
    !/^multipart\/form-data\s*;/i.test(contentType) ||
    !req.body
  ) {
    throw new UploadError(
      "Select the MP3 and artwork in the release form.",
      400,
    );
  }
  let bytes = 0;
  const stream = req.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxRequest) controller.error(tooLarge);
        else controller.enqueue(chunk);
      },
    }),
  );
  try {
    return await new Response(stream, {
      headers: { "content-type": contentType },
    }).formData();
  } catch (error) {
    if (bytes > maxRequest) throw tooLarge;
    if (error instanceof UploadError) throw error;
    throw new UploadError(
      "The files could not be read. Select them again and retry.",
      400,
    );
  }
}

async function media(form: FormData, key: "audio" | "cover") {
  const file = form.get(key);
  if (
    !(file instanceof File) ||
    !file.size ||
    file.size > (key === "audio" ? maxAudio : maxCover)
  )
    throw new UploadError("Invalid " + key + " file or size.", 400);
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const begins = (...prefix: number[]) =>
    prefix.every((value, i) => head[i] === value);
  const generic = file.type === "" || file.type === "application/octet-stream";
  if (
    key === "audio" &&
    (generic || file.type === "audio/mpeg" || file.type === "audio/mp3") &&
    (begins(73, 68, 51) || (head[0] === 255 && (head[1] & 224) === 224))
  ) {
    return file.type === "audio/mpeg"
      ? file
      : new File([file], "recording.mp3", { type: "audio/mpeg" });
  }
  if (key === "cover") {
    const format = begins(255, 216, 255)
      ? { ext: "jpg", mime: "image/jpeg" }
      : begins(137, 80, 78, 71, 13, 10, 26, 10)
        ? { ext: "png", mime: "image/png" }
        : begins(82, 73, 70, 70) &&
            String.fromCharCode(...head.slice(8)) === "WEBP"
          ? { ext: "webp", mime: "image/webp" }
          : undefined;
    if (
      format &&
      (generic ||
        format.mime === file.type ||
        (format.ext === "jpg" && file.type === "image/jpg"))
    ) {
      return format.mime === file.type
        ? file
        : new File([file], "artwork." + format.ext, { type: format.mime });
    }
  }
  throw new UploadError(
    "Select a genuine MP3 and a JPEG, PNG or WebP cover.",
    400,
  );
}
async function pin(jwt: string, file: File) {
  const data = new FormData();
  data.set("network", "public");
  data.set("file", file);
  const result = await fetch("https://uploads.pinata.cloud/v3/files", {
    method: "POST",
    headers: { Authorization: "Bearer " + jwt },
    body: data,
    signal: AbortSignal.timeout(90_000),
  });
  if (!result.ok)
    throw new UploadError(
      "Pinata rejected the upload (HTTP " +
        result.status +
        "). Check the server key, public upload permission and quota.",
      502,
    );
  const cid = (await result.json()).data?.cid;
  if (typeof cid !== "string" || !isIpfsCid(cid))
    throw new UploadError("Pinata returned an invalid CID.", 502);
  return "ipfs://" + cid;
}
export async function POST(req: Request) {
  try {
    const { nft, jwt } = await settings();
    const origin = requireOrigin(req);
    const nonce = req.headers.get("x-upload-nonce") || "";
    const signature = req.headers.get("x-wallet-signature") || "";
    const challenge = challenges.get(nonce);
    if (
      !challenge ||
      challenge.origin !== origin ||
      challenge.nft.toLowerCase() !== nft.toLowerCase() ||
      challenge.expires < Date.now() ||
      !isHex(signature) ||
      signature.length !== 132
    )
      throw new UploadError("Request a fresh upload signature.", 401);
    challenges.delete(nonce);
    if (
      !(await verifyMessage({
        address: challenge.address,
        message: challenge.message,
        signature,
      }))
    )
      throw new UploadError("Wallet signature is invalid.", 403);
    const client = createPublicClient({
      chain: bscTestnet,
      transport: http(
        process.env.BSC_TESTNET_RPC_URL ||
          "https://bsc-testnet-dataseed.bnbchain.org",
      ),
    });
    if ((await client.getChainId()) !== 97)
      throw new UploadError("The server RPC must point to BSC Testnet.", 503);
    const role = await client.readContract({
      address: nft,
      abi: nftAbi,
      functionName: "PUBLISHER_ROLE",
    });
    if (
      !(await client.readContract({
        address: nft,
        abi: nftAbi,
        functionName: "hasRole",
        args: [role, challenge.address],
      }))
    )
      throw new UploadError(
        "This wallet lacks the on-chain publisher role.",
        403,
      );
    const form = await uploadForm(req);
    const title = field(form, "title", 100),
      artist = field(form, "artist", 100),
      genre = field(form, "genre", 50);
    const description = field(form, "description", 1000),
      date = field(form, "date", 10),
      note = field(form, "note", 500, false);
    const editions = Number(field(form, "editions", 3)),
      price = field(form, "price", 40);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !Number.isSafeInteger(editions) ||
      editions < 1 ||
      !/^\d+(\.\d{1,18})?$/.test(price) ||
      Number(price) <= 0 ||
      form.get("declaration") !== "yes"
    )
      throw new UploadError(
        "Check the release date, edition count, price and publisher declaration.",
        400,
      );
    const limit = await client.readContract({
      address: nft,
      abi: nftAbi,
      functionName: "maxEditions",
    });
    if (BigInt(editions) > limit)
      throw new UploadError(
        "This contract allows up to " + limit + " editions per release.",
        400,
      );
    const audio = await media(form, "audio"),
      cover = await media(form, "cover");
    const recording = Buffer.from(await audio.arrayBuffer());
    const preview = mp3Preview(recording);
    if (!preview)
      throw new UploadError(
        "Select a valid MPEG Layer III recording with complete audio frames.",
        400,
      );
    const releaseId = randomUUID();
    const { encrypted, wrappedKey } = encryptAudio(recording, nft, releaseId);
    const [audioURI, image, encryptedURI] = await Promise.all([
      pin(
        jwt,
        new File([new Uint8Array(preview)], "preview.mp3", {
          type: "audio/mpeg",
        }),
      ),
      pin(jwt, cover),
      pin(
        jwt,
        new File([new Uint8Array(encrypted)], "protected.bin", {
          type: "application/octet-stream",
        }),
      ),
    ]);
    const terms = [personalUse, declaration, note].filter(Boolean).join("\n");
    const termsHash = keccak256(toBytes(terms));
    const metadata = {
      name: title,
      artist,
      genre,
      description,
      image,
      animation_url: audioURI,
      preview_url: audioURI,
      audio_access: "owner",
      release_id: releaseId,
      release_date: date,
      edition_supply: editions,
      suggested_price_tbnb: price,
      publisher: challenge.address,
      publisher_declaration: declaration,
      publisher_note: note,
      license: personalUse,
      terms,
      terms_hash: termsHash,
      attributes: [
        { trait_type: "Artist", value: artist },
        { trait_type: "Genre", value: genre },
        { trait_type: "Edition supply", value: editions },
      ],
    };
    const uri = await pin(
      jwt,
      new File([JSON.stringify(metadata)], "metadata.json", {
        type: "application/json",
      }),
    );
    saveAudio(
      nft,
      uri,
      challenge.address,
      releaseId,
      encryptedURI.slice(7),
      wrappedKey,
      recording.length,
      preview,
    );
    return reply({ uri, termsHash, releaseId, title, editions, price });
  } catch (error) {
    return fail(error);
  }
}
