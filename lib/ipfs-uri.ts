export type AssetKind = "metadata" | "artwork" | "audio";

export function isIpfsCid(value: string) {
  return /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,110})$/.test(value);
}

export function ipfsCid(uri: unknown) {
  if (typeof uri !== "string") return "";
  const match = uri
    .trim()
    .match(/^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/[^/]+\/ipfs\/)([a-zA-Z0-9]+)$/);
  const cid = match?.[1];
  return cid && isIpfsCid(cid) ? cid : "";
}

export function ipfsAsset(uri: unknown, kind: AssetKind) {
  const cid = ipfsCid(uri);
  return cid ? "/api/ipfs/" + kind + "/" + cid : "";
}
