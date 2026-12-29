import { createPublicKey, verify, type KeyObject } from "node:crypto";
import type { Plan } from "../../shared/contract.ts";
import type { LicenceKey } from "./licence-keys.ts";

/** The claims of the server's signed offline licence. `exp` and `iat` are unix seconds. */
export type LicenceClaims = {
  v: 1;
  iss: "ultimate-retoucher";
  prod: "ur-desktop";
  sub: string;
  lic: string;
  act: string;
  place: 1 | 2;
  cmp: string;
  dev: string;
  iid: string;
  iat: number;
  exp: number;
  budget: number;
  kind: "FULL" | "TRIAL";
  /** For display only: the server always decides. A licence from before plans has none; that, and a plan this app does not know, is read as free. */
  plan: Plan;
};

export type Verdict =
  | { ok: true; claims: LicenceClaims }
  | { ok: false; reason: "malformed" | "header" | "kid" | "signature" | "claims" | "device" | "expired" };

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function parseJsonPart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function importKey(key: LicenceKey): KeyObject | null {
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.publicKey }, format: "jwk" });
  } catch {
    return null;
  }
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asClaims(raw: Record<string, unknown>): LicenceClaims | null {
  const plan = Object.hasOwn(raw, "plan") ? raw.plan : "free";
  const ok =
    raw.v === 1 &&
    raw.iss === "ultimate-retoucher" &&
    raw.prod === "ur-desktop" &&
    isText(raw.sub) &&
    isText(raw.lic) &&
    isText(raw.act) &&
    (raw.place === 1 || raw.place === 2) &&
    isText(raw.cmp) &&
    isText(raw.dev) &&
    isText(raw.iid) &&
    isNumber(raw.iat) &&
    isNumber(raw.exp) &&
    isNumber(raw.budget) &&
    Number.isInteger(raw.budget) &&
    raw.budget >= 0 &&
    (raw.kind === "FULL" || raw.kind === "TRIAL") &&
    typeof plan === "string";
  return ok ? ({ ...raw, plan: plan === "pro" ? "pro" : "free" } as unknown as LicenceClaims) : null;
}

/**
 * Checks a compact JWS licence token. Order: malformed, header, kid, signature, claims, device, expired,
 * so an expired token that is otherwise good reports `expired` and a forged one never does.
 * `now` is in milliseconds.
 */
export function verifyLicence(
  token: string,
  o: { keys: readonly LicenceKey[]; devicePublicKey: string; now: number },
): Verdict {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => BASE64URL.test(p))) return { ok: false, reason: "malformed" };
  const [header64, claims64, signature64] = parts;
  const header = parseJsonPart(header64);
  const rawClaims = parseJsonPart(claims64);
  if (!header || !rawClaims) return { ok: false, reason: "malformed" };

  if (header.alg !== "EdDSA" || header.typ !== "ur-licence") return { ok: false, reason: "header" };

  const publicKey = typeof header.kid === "string" ? o.keys.filter((k) => k.kid === header.kid).map(importKey).find((k) => k !== null) : null;
  if (!publicKey) return { ok: false, reason: "kid" };

  const signed = Buffer.from(`${header64}.${claims64}`, "ascii");
  let signatureOk = false;
  try {
    signatureOk = verify(null, signed, publicKey, Buffer.from(signature64, "base64url"));
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) return { ok: false, reason: "signature" };

  const claims = asClaims(rawClaims);
  if (!claims) return { ok: false, reason: "claims" };
  if (claims.dev !== o.devicePublicKey) return { ok: false, reason: "device" };
  if (claims.exp * 1000 <= o.now) return { ok: false, reason: "expired" };
  return { ok: true, claims };
}
