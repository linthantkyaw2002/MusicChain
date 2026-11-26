export function collectorKey(address: string) {
  return "musicchain:collector:" + address.toLowerCase();
}

export function savedCollectorName(address?: string) {
  if (!address || typeof window === "undefined") return null;
  try {
    return localStorage.getItem(collectorKey(address));
  } catch {
    return null;
  }
}
