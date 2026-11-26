// Loaded in the isolated E2E Next process. The browser and blockchain are real
// local services. Pinata is replaced with a fixture content-addressed store.
const nativeFetch = globalThis.fetch;
const pin = "http://127.0.0.1:18547/";
globalThis.fetch = (input, init) => {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (url.hostname === "uploads.pinata.cloud")
    return nativeFetch(pin + "pin", init);
  if (
    ["gateway.pinata.cloud", "ipfs.filebase.io", "ipfs.io"].includes(
      url.hostname,
    )
  )
    return nativeFetch(pin + url.pathname.slice(1), init);
  return nativeFetch(input, init);
};
