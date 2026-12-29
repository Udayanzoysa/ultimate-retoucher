import { SHIPPED_KEYS, type LicenceKey } from "./licence-keys.ts";

/** What the build fixed into the app: where the server and the website are, and whether it is a test build. */
export type BuildSettings = { serverOrigin: string; websiteOrigin: string; testBuild: boolean };

type Where = { packaged: boolean; env: NodeJS.ProcessEnv };

const DEV: BuildSettings = { serverOrigin: "http://127.0.0.1:8011", websiteOrigin: "http://127.0.0.1:5183", testBuild: false };

export const BUILD: BuildSettings =
  typeof __UR_SERVER_ORIGIN__ === "string" && typeof __UR_WEBSITE_ORIGIN__ === "string"
    ? { serverOrigin: __UR_SERVER_ORIGIN__, websiteOrigin: __UR_WEBSITE_ORIGIN__, testBuild: typeof __UR_TEST_BUILD__ === "boolean" ? __UR_TEST_BUILD__ : false }
    : DEV;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The origin of `value`: https, or http on this computer only; no path, query, fragment or user info. Throws otherwise. */
export function checkOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Not an origin.");
  }
  const secure = url.protocol === "https:";
  if (!secure && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))) throw new Error("An origin must be https (http only on this computer).");
  if (url.username || url.password) throw new Error("An origin has no user info.");
  if (url.pathname !== "/" || url.search || url.hash || value.endsWith("?") || value.endsWith("#")) throw new Error("An origin has no path.");
  return url.origin;
}

/** Overrides from the environment count in a dev run and in a test build, never in an installed release build. */
const mayOverride = (build: BuildSettings, o: Where) => !o.packaged || build.testBuild;

/** The origins of this run. Every one is checked here, the baked ones too, so a bad one fails at start-up. */
export function originsFor(build: BuildSettings, o: Where): { server: string; website: string } {
  const over = mayOverride(build, o);
  return {
    server: checkOrigin(over && o.env.UR_SERVER_ORIGIN ? o.env.UR_SERVER_ORIGIN : build.serverOrigin),
    website: checkOrigin(over && o.env.UR_WEBSITE_ORIGIN ? o.env.UR_WEBSITE_ORIGIN : build.websiteOrigin),
  };
}

const isKey = (v: unknown): v is LicenceKey => {
  if (typeof v !== "object" || v === null) return false;
  const { kid, publicKey } = v as Record<string, unknown>;
  return typeof kid === "string" && kid !== "" && typeof publicKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(publicKey);
};

/** The shipped keys, plus those of UR_LICENCE_KEYS when overrides count. A broken value adds nothing. */
export function licenceKeys(build: BuildSettings, o: Where): readonly LicenceKey[] {
  if (!mayOverride(build, o) || !o.env.UR_LICENCE_KEYS) return SHIPPED_KEYS;
  try {
    const extra: unknown = JSON.parse(o.env.UR_LICENCE_KEYS);
    if (!Array.isArray(extra) || !extra.every(isKey)) return SHIPPED_KEYS;
    return [...SHIPPED_KEYS, ...extra.map(({ kid, publicKey }) => ({ kid, publicKey }))];
  } catch {
    return SHIPPED_KEYS;
  }
}
