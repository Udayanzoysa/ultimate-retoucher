const allowed = /^\/(dashboard|workspace|history|credits|buy|orders|billing|licences|profile|downloads|resources|verify-email|app\/sign-in)(?:\/|$)/;

export function safeNext(requested: string | null, origin: string): string {
  const fallback = "/dashboard";
  if (!requested || !requested.startsWith("/") || requested.startsWith("//") || requested.includes("\\")) return fallback;
  let url: URL;
  try {
    url = new URL(requested, origin);
  } catch {
    return fallback;
  }
  return url.origin === new URL(origin).origin && allowed.test(url.pathname) ? url.pathname + url.search : fallback;
}

/** The path of the other account page, with `?next=` when the visitor came with a safe place to go to. */
export function withNext(path: string, requested: string | null, origin: string): string {
  const safe = safeNext(requested, origin);
  return requested && safe !== "/dashboard" ? `${path}?next=${encodeURIComponent(safe)}` : path;
}
