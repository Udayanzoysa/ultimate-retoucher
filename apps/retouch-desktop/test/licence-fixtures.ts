import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import type { LicenceKey } from "../src/main/licence/licence-keys.ts";
import type { LicenceSummary, SpendEntry } from "../src/main/licence/licence-store.ts";
import type { LicenceClaims } from "../src/main/licence/licence-verify.ts";
import type { SecretBox } from "../src/main/licence/secret-box.ts";
import { ServerError, type ServerAnswer, type ServerLike } from "../src/main/licence/server.ts";

/** base64url without padding. */
export function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

function rawPublicKey(publicKey: KeyObject): string {
  const x = publicKey.export({ format: "jwk" }).x;
  if (typeof x !== "string") throw new Error("no public key");
  return x;
}

/** A fresh signing key pair; `publicKey` is the raw 32 bytes, base64url, as `LicenceKey` wants. */
export function testKeyPair(): { kid: string; publicKey: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { kid: "test-key", publicKey: rawPublicKey(publicKey), privateKey };
}

/** A fresh device key pair; `publicKey` is the raw 32 bytes, base64url (43 chars). */
export function deviceKeyPair(): { publicKey: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKey: rawPublicKey(publicKey), privateKey };
}

export function goodClaims(over: Partial<LicenceClaims> = {}): LicenceClaims {
  return {
    v: 1,
    iss: "ultimate-retoucher",
    prod: "ur-desktop",
    sub: "11111111-1111-4111-8111-111111111111",
    lic: "22222222-2222-4222-8222-222222222222",
    act: "33333333-3333-4333-8333-333333333333",
    place: 1,
    cmp: "44444444-4444-4444-8444-444444444444",
    dev: "device-public-key",
    iid: "55555555-5555-4555-8555-555555555555",
    iat: 1_766_448_000,
    exp: 1_766_448_000 + 30 * 86400,
    budget: 100,
    kind: "FULL",
    plan: "free",
    ...over,
  };
}

/** A compact JWS signed like the server's: Ed25519 over `header64 + "." + claims64`. */
export function makeToken(
  claims: object,
  o: { privateKey: KeyObject; kid: string; header?: object },
): string {
  const header = o.header ?? { alg: "EdDSA", kid: o.kid, typ: "ur-licence" };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = sign(null, Buffer.from(signingInput, "ascii"), o.privateKey);
  return `${signingInput}.${b64url(signature)}`;
}

/** A reversible stand-in for `safeStorage`: tagged with an owner, so another owner's data cannot be read. */
export function fakeBox(o: { available?: boolean; owner?: string } = {}): SecretBox {
  const tag = `fake-box:${o.owner ?? "me"}:`;
  return {
    available: () => o.available ?? true,
    encrypt: (text) => Buffer.from(tag + Buffer.from(text, "utf8").toString("base64"), "latin1"),
    decrypt: (data) => {
      const s = data.toString("latin1");
      if (!s.startsWith(tag)) throw new Error("cannot decrypt");
      return Buffer.from(s.slice(tag.length), "base64").toString("utf8");
    },
  };
}

/** What the app sent. GET and challenge calls send `{}`, so their fields are missing at run time. */
export type FakeCallBody = { nonce: string; signature: string; requestKey: string; ledger: SpendEntry[] };
export type FakeCall = { method: "GET" | "POST"; path: string; body: FakeCallBody; sessionKey: string | null };
export type FakeFailure = { code: string; status: number; message?: string; extras?: object } | "offline" | "lost";

const OFFLINE_WORDS = "The server can’t be reached.";
const DAY_S = 86_400;

/**
 * A licence server in memory. It signs tokens like the real one, checks the device signature, replays a known
 * `requestKey` with the same answer, and fails the next call to a path once when told to.
 */
export class FakeLicenceServer implements ServerLike {
  readonly signing = testKeyPair();
  readonly keys: readonly LicenceKey[] = [{ kid: this.signing.kid, publicKey: this.signing.publicKey }];
  budget = 20;
  balance = 30;
  plan: "free" | "pro" = "free";
  paidPhotos: string[] = [];
  calls: FakeCall[] = [];
  issued = 0;
  noSettled = false;
  /** `GET app/licence/` answers `licence: null`. */
  licenceNull = false;
  /** The next token is signed with a key the app does not know. */
  badToken = false;
  /** The next activate or renew answer is this body instead (replayed for its request key, as any answer). */
  malformedNext: { body: unknown } | null = null;
  lastToken = "";
  devicePublicKey: string | null = null;
  /** The account that signs in, and its computer: another account has another one on the same PC. */
  accountId = "11111111-1111-4111-8111-111111111111";
  computerId = "6f1c2a9e-1111-4222-8333-944455556666";
  #date: number | null = null;
  #clock: () => number;
  #fails = new Map<string, FakeFailure>();
  #nonces = new Set<string>();
  #replays = new Map<string, { answer: unknown; holdKeys: string }>();
  /** Replays whose ledger differed from the first request with that key (answered `400 invalid`, as the server does). */
  replayMismatches = 0;

  constructor(o: { clock?: () => number } = {}) {
    this.#clock = o.clock ?? Date.now;
  }

  /** The HTTP `Date` of every answer: the world clock unless set. */
  get date(): number {
    return this.#date ?? this.#clock();
  }
  set date(value: number) {
    this.#date = value;
  }

  fail(path: string, how: FakeFailure): void {
    this.#fails.set(path, how);
  }

  async request<T>(
    method: "GET" | "POST",
    path: string,
    o: { body?: unknown; sessionKey?: string | null; timeoutMs?: number } = {},
  ): Promise<ServerAnswer<T>> {
    const body = structuredClone(o.body ?? {}) as FakeCallBody;
    this.calls.push({ method, path, body, sessionKey: o.sessionKey ?? null });
    const how = this.#fails.get(path);
    this.#fails.delete(path);
    if (how === "offline") throw new ServerError("offline", OFFLINE_WORDS, 0);
    if (how && how !== "lost") {
      throw new ServerError(how.code, how.message ?? "Refused.", how.status, { ...(how.extras ?? {}) });
    }
    if (!o.sessionKey) throw new ServerError("app_session_invalid", "Sign in again.", 401);
    const data = this.#answer(method, path, body);
    if (how === "lost") throw new ServerError("offline", OFFLINE_WORDS, 0);
    return { data: data as T, date: this.date };
  }

  #answer(method: string, path: string, body: FakeCallBody): unknown {
    if (method === "GET" && path === "app/licence/") {
      return {
        licence: this.licenceNull ? null : this.#summary(),
        balance: this.balance,
        offlineReserved: this.budget,
        serverTime: new Date(this.date).toISOString(),
      };
    }
    if (path === "app/licence/challenge/") {
      const nonce = randomBytes(32).toString("base64url");
      this.#nonces.add(nonce);
      return { nonce, expiresAt: new Date(this.date + 300_000).toISOString() };
    }
    if (path === "app/licence/activate/" || path === "app/licence/renew/") return this.#issue(body);
    if (path === "app/licence/deactivate/") return { freed: true, cooldownUntil: null, ...this.#settle(body.ledger ?? []) };
    throw new ServerError("not_found", "Not found.", 404);
  }

  #issue(body: FakeCallBody): unknown {
    const holdKeys = (body.ledger ?? []).map((e) => e.holdKey).join(",");
    const known = this.#replays.get(body.requestKey);
    if (known) {
      if (known.holdKeys !== holdKeys) {
        this.replayMismatches += 1;
        throw new ServerError("invalid", "This request key was used with other entries.", 400);
      }
      return known.answer;
    }
    if (!this.#nonces.has(body.nonce)) throw new ServerError("challenge_expired", "Try again.", 409);
    const signed = Buffer.from(`ur-licence-v1:${body.nonce}:${this.computerId}`, "utf8");
    const ok =
      this.devicePublicKey !== null &&
      verify(
        null,
        signed,
        createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: this.devicePublicKey }, format: "jwk" }),
        Buffer.from(body.signature, "base64url"),
      );
    if (!ok) throw new ServerError("device_key_mismatch", "Wrong device.", 409);
    if (this.malformedNext) {
      const { body: answer } = this.malformedNext;
      this.malformedNext = null;
      this.#replays.set(body.requestKey, { answer, holdKeys });
      return answer;
    }
    this.issued += 1;
    const iat = Math.floor(this.date / 1000);
    const claims = goodClaims({
      sub: this.accountId,
      cmp: this.computerId,
      dev: this.devicePublicKey!,
      iid: randomUUID(),
      iat,
      exp: iat + 30 * DAY_S,
      budget: this.budget,
      plan: this.plan,
    });
    const key = this.badToken ? testKeyPair() : this.signing;
    this.badToken = false;
    const token = makeToken(claims, { privateKey: key.privateKey, kid: this.signing.kid });
    this.lastToken = token;
    const settled = this.#settle(body.ledger ?? []);
    const answer = {
      token,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      budget: this.budget,
      licence: this.#summary(),
      balance: this.balance,
      paidPhotos: [...this.paidPhotos],
      ...settled,
    };
    this.#replays.set(body.requestKey, { answer, holdKeys });
    return answer;
  }

  #settle(ledger: SpendEntry[]): { settled?: { spent: number; released: number; skipped: number } } {
    let spent = 0;
    for (const e of ledger) {
      if (this.paidPhotos.includes(e.photoKey)) continue;
      this.paidPhotos.push(e.photoKey);
      spent += 1;
    }
    return this.noSettled ? {} : { settled: { spent, released: 0, skipped: ledger.length - spent } };
  }

  #summary(): LicenceSummary {
    const now = new Date(this.date).toISOString();
    return {
      id: "22222222-2222-4222-8222-222222222222",
      kind: "full",
      devicesUsed: 1,
      devicesTotal: 2,
      devices: [
        { id: this.computerId, name: "StudioPC", os: "windows", activatedAt: now, lastSeenAt: now, licenceUntil: null, thisDevice: true },
      ],
    };
  }
}
