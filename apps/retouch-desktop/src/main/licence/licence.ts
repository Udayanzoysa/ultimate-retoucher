import { createHash, randomUUID } from "node:crypto";
import type { AccountState, AccountView } from "../../shared/contract.ts";
import { TOOL_ORDER, type RetouchSettings, type ToolId } from "../../shared/retouch.ts";
import { RetouchError } from "../errors.ts";
import type { DeviceKey } from "./device-key.ts";
import type { LicenceKey } from "./licence-keys.ts";
import {
  EMPTY_LICENCE_FILE,
  type LedgerItem,
  type LicenceFile,
  type LicenceStore,
  type LicenceSummary,
  type SpendEntry,
} from "./licence-store.ts";
import { verifyLicence, type LicenceClaims } from "./licence-verify.ts";
import type { SecretBox } from "./secret-box.ts";
import { ServerError, type ServerAnswer, type ServerLike } from "./server.ts";
import type { SignInResult } from "./sign-in.ts";
import {
  CLOCK_BACK,
  COMPUTER_BLOCKED,
  CREDITS_USED,
  EXPIRED,
  KEY_MISMATCH,
  NEEDS_SIGN_IN,
  NO_FREE_PLACE,
  NO_KEY_STORE,
  OFFLINE_SIGN_IN,
  OFFLINE_SIGN_OUT,
  REVOKED,
  STORE_UNREADABLE,
  placeFreeFrom,
} from "./words.ts";

export type ExportKind = "retouch" | "develop";

export type LicenceOptions = {
  store: LicenceStore;
  box: SecretBox;
  deviceKey: { load(): Promise<DeviceKey | null>; create(): Promise<DeviceKey> };
  server: ServerLike;
  keys: readonly LicenceKey[];
  signIn: (devicePublicKey: string) => Promise<SignInResult>;
  onChange: () => void;
  now?: () => number;
  /** The `licence_busy` pause. */
  wait?: (ms: number) => Promise<void>;
  log?: (...a: unknown[]) => void;
};

type Op = "activate" | "renew";
type IssueAnswer = {
  token: string;
  expiresAt: string;
  budget: number;
  licence: LicenceSummary | null;
  balance: number;
  paidPhotos: string[];
  settled?: unknown;
};
type LicenceAnswer = { licence: LicenceSummary | null; balance: number; offlineReserved: number; serverTime: string };
type DeactivateAnswer = { freed: boolean; cooldownUntil: string | null; settled?: unknown };

const CLOCK_SLACK_MS = 5 * 60_000;
const EXPIRING_MS = 7 * 86_400_000;
const BATCH = 500;
const BUSY_WAIT_MS = 3_000;
const SYNC_EVERY_MS = 6 * 3_600_000;
const START_TIMEOUT_MS = 5_000;
/** Local time noted by checks, start and the timer: at most one disk write this often. */
const TOUCH_EVERY_MS = 60_000;
const BAD_TOKEN = "The server sent a licence this app can’t check.";
const KEY_REFUSED = "The server refused this licence request; the next sync starts a new one:";
const REVOKING = new Set(["licence_revoked", "no_free_place", "computer_blocked", "device_key_mismatch"]);
const WITH_MESSAGE = new Set(["no_licence", "cooldown", "app_too_old"]);
/** Refusals that change the state only: a pressed Renew now shows them in the panel, not as an error. */
const SHOWN_IN_STATE = new Set([...REVOKING, ...WITH_MESSAGE, "app_session_invalid", "licence_busy"]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "24 Dec, 09:05" in local time, up to the next whole minute; null when `value` is no time after `now`. */
function timeAfter(now: number, value: unknown): string | null {
  const until = typeof value === "string" ? Date.parse(value) : NaN;
  if (!(until > now)) return null;
  const at = new Date(Math.ceil(until / 60_000) * 60_000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getDate()} ${MONTHS[at.getMonth()]}, ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/**
 * What a refusal in `REVOKING` says; null when the device was removed from the licence (`REVOKED`). `held`: this computer
 * had a licence, so it asked to renew. A renewal never asks for a new place: "no_free_place" then means that this
 * computer's own place was freed, not that every place is in use. The time in that answer is not said: it is the wait of
 * the licence that place was on, and the account may have a free place on another. The next sign-in is told the right one.
 */
function refusedWords(error: ServerError, held: boolean, now: number): string | null {
  if (error.code === "computer_blocked") return COMPUTER_BLOCKED;
  if (error.code === "device_key_mismatch") return KEY_MISMATCH;
  if (error.code !== "no_free_place" || held) return null;
  const when = timeAfter(now, error.extras.cooldownUntil);
  return when === null ? NO_FREE_PLACE : placeFreeFrom(when);
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, sortKeys(record[key])]));
}

/**
 * The keys of one paid export. `settingsKey`: sha256 hex of the settings as JSON, `v` then the tools in `TOOL_ORDER`,
 * each tool's keys sorted. `holdKey`: sha256 hex of `photoKey + settingsKey + exportId`.
 */
export function spendKeys(
  photoKey: string,
  retouch: RetouchSettings,
  exportId: string,
): { settingsKey: string; holdKey: string; tools: ToolId[] } {
  const ordered: Record<string, unknown> = { v: retouch.v };
  for (const tool of TOOL_ORDER) ordered[tool] = sortKeys(retouch[tool]);
  const settingsKey = sha256(JSON.stringify(ordered));
  return {
    settingsKey,
    holdKey: sha256(photoKey + settingsKey + exportId),
    tools: TOOL_ORDER.filter((tool) => retouch[tool].on),
  };
}

/** The entry as the server takes it: without the local `email`, `sub` and `iid`. */
function sent(item: LedgerItem): SpendEntry {
  return {
    holdKey: item.holdKey,
    photoKey: item.photoKey,
    settingsKey: item.settingsKey,
    exportId: item.exportId,
    tools: [...item.tools],
    spentAt: item.spentAt,
  };
}

function isSettled(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** The fields of an activate or renew answer that are used, checked before any of it is used. */
function wellFormed(answer: unknown): boolean {
  if (typeof answer !== "object" || answer === null) return false;
  const { token, paidPhotos, licence } = answer as Record<string, unknown>;
  return (
    typeof token === "string" &&
    token !== "" &&
    Array.isArray(paidPhotos) &&
    paidPhotos.every((key) => typeof key === "string") &&
    typeof licence === "object" &&
    !Array.isArray(licence)
  );
}

function storeUnreadable(): RetouchError {
  return new RetouchError("store_unreadable", STORE_UNREADABLE);
}

/** The code of `LicenceStore.read()`'s "licence store unreadable (CODE)" error, never its other content. */
function storeCodeOf(error: unknown): string {
  const match = error instanceof Error ? /\(([A-Za-z0-9_]+)\)$/.exec(error.message) : null;
  return match?.[1] ?? "unknown";
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : error instanceof Error ? error.name : "unknown";
}

/**
 * This computer's licence: the state the panel shows, the checks before an export, the offline ledger and the
 * talks with the server. The only writer of the licence store; every write goes through one queue.
 */
export class Licence {
  readonly #o: LicenceOptions;
  readonly #now: () => number;
  readonly #wait: (ms: number) => Promise<void>;
  readonly #log: (...a: unknown[]) => void;
  #file: LicenceFile = structuredClone(EMPTY_LICENCE_FILE);
  #device: DeviceKey | null = null;
  #unreadable = false;
  /** Server time minus local time, from the last good answer of this run. */
  #skew = 0;
  /** Local time of the last write made only to note the time. */
  #touchedAt: number | null = null;
  #writes: Promise<void> = Promise.resolve();
  /** The one server conversation at a time: a sync, a sign-in or a sign-out. */
  #flight: Promise<void> | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  /** `paidPhotos` of the file it was made from, to look photos up in. */
  #paid: { of: LicenceFile; photos: ReadonlySet<string> } | null = null;
  #claimsCache: { key: string; claims: LicenceClaims | null } | null = null;

  constructor(o: LicenceOptions) {
    this.#o = o;
    this.#now = o.now ?? Date.now;
    this.#wait = o.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#log = o.log ?? (() => {});
  }

  async load(): Promise<void> {
    try {
      this.#file = await this.#o.store.read();
      this.#unreadable = false;
    } catch (error) {
      this.#unreadable = true;
      this.#log(`licence.bin can’t be read now (${storeCodeOf(error)})`);
      return;
    }
    this.#device = this.#o.box.available() ? await this.#o.deviceKey.load() : null;
    await this.#touch();
  }

  /** The key of the signed-in account's calls to the server, null when signed out. It never leaves the main process. */
  get sessionKey(): string | null {
    return this.#unreadable ? null : this.#file.sessionKey;
  }

  /**
   * The id of the signed-in account: from its licence, or without one from an earlier licence of the session's computer, so
   * that it is known right after a sign-in. Null when signed out, and for an account that never had a licence here. With it
   * the cloud's exports are kept apart by account; unlike the session key it may be stored on them.
   */
  get accountId(): string | null {
    if (this.sessionKey === null) return null;
    const { computerId, accounts } = this.#file;
    return this.#claims()?.sub ?? (computerId !== null && Object.hasOwn(accounts, computerId) ? accounts[computerId]! : null);
  }

  /**
   * Whether this computer has a valid licence now. `accountId` may be known without one: right after a sign-in, or when
   * no place on the licence is free. The server then takes no new work from this computer.
   */
  get licensed(): boolean {
    return this.#refusalFor(this.#state()) === null;
  }

  /** Resolves when the sign-in, sign-out or sync that runs now is over, however it ended. */
  async settled(): Promise<void> {
    await this.#flight?.catch(() => undefined);
  }

  /** Whether this photo was paid already: exporting it again on our engine is free. */
  paid(photoKey: string): boolean {
    if (this.#paid?.of !== this.#file) this.#paid = { of: this.#file, photos: new Set(this.#file.paidPhotos) };
    return this.#paid.photos.has(photoKey);
  }

  state(): AccountView {
    const state = this.#state();
    const f = this.#file;
    const active = state !== "signedOut" && state !== "noKeyStore";
    const claims = active ? this.#claims() : null;
    return {
      state,
      email: f.sessionKey && !this.#unreadable ? f.email : null,
      plan: claims?.plan ?? null,
      licenceUntil: claims ? new Date(claims.exp * 1000).toISOString() : null,
      devicesUsed: active ? (f.summary?.devicesUsed ?? null) : null,
      devicesTotal: active ? (f.summary?.devicesTotal ?? null) : null,
      devices: active && f.summary ? f.summary.devices.map((d) => ({ ...d })) : [],
      offlineCredits: claims ? { left: this.#left(claims), total: claims.budget } : null,
      balance: active ? f.balance : null,
      lastSyncAt: f.lastSyncAt === null ? null : new Date(f.lastSyncAt).toISOString(),
      pending: this.#mine().length,
      message: this.#unreadable ? STORE_UNREADABLE : f.message,
    };
  }

  /** Throws the customer's reason when the licence does not allow the tools or an export now. */
  requireValid(): void {
    void this.#touch();
    const refusal = this.#refusalFor(this.#state());
    if (refusal) throw refusal;
  }

  /** `running`: the photos of the exports that run beside this one. Each that is not paid yet keeps one credit. */
  async ensureForExport(kind: ExportKind, photoKey: string, running: string[] = []): Promise<void> {
    await this.#ensureLicence();
    if (kind === "retouch") await this.#ensureCredits([photoKey], running);
  }

  /** The whole queue at once: the licence for all, credits only when none are left for an unpaid photo. */
  async ensureForQueue(items: { kind: ExportKind; photoKey: string }[]): Promise<void> {
    if (items.length === 0) return;
    await this.#ensureLicence();
    await this.#ensureCredits(items.filter((i) => i.kind === "retouch").map((i) => i.photoKey));
  }

  /** Stores one paid export in the ledger. Nothing happens for a photo that is already paid. A write error propagates. */
  async recordSpend(entry: SpendEntry): Promise<void> {
    if (this.#unreadable) throw storeUnreadable();
    await this.#update((f) => {
      if (f.paidPhotos.includes(entry.photoKey)) return null;
      const claims = this.#claimsOf(f.token);
      if (!claims || !f.email) throw new RetouchError("licence_required", NEEDS_SIGN_IN);
      const item: LedgerItem = { ...entry, tools: [...entry.tools], email: f.email, sub: claims.sub, iid: claims.iid };
      return { ...f, ledger: [...f.ledger, item], paidPhotos: [...f.paidPhotos, entry.photoKey] };
    });
  }

  batchFinished(): void {
    this.#background(this.sync());
  }

  /** Single flight: a call while one runs gets the running one. Only a pressed (`manual`) sync rejects for the network. */
  sync(o: { manual?: boolean; timeoutMs?: number } = {}): Promise<void> {
    if (this.#unreadable) return Promise.reject(storeUnreadable());
    if (this.#flight) return this.#flight;
    const run = this.#syncNow(o);
    this.#flight = run;
    const clear = () => {
      if (this.#flight === run) this.#flight = null;
    };
    run.then(clear, clear);
    return run;
  }

  async signIn(): Promise<void> {
    if (this.#unreadable) throw storeUnreadable();
    if (!this.#o.box.available()) throw new RetouchError("no_key_store", NO_KEY_STORE);
    await this.#exclusive(async () => {
      // Replacing a key that can't be read is how a lost device key is recovered: the sign-in sends the new one.
      const device = (await this.#o.deviceKey.load()) ?? (await this.#o.deviceKey.create());
      this.#device = device;
      const result = await this.#o.signIn(device.publicKey());
      await this.#update((f) => ({
        ...f,
        sessionKey: result.sessionKey,
        email: result.email,
        computerId: result.computerId?.toLowerCase() ?? null,
        token: null,
        summary: null,
        balance: null,
        revoked: false,
        message: null,
        requestKey: null,
      }));
      await this.#syncNow({ manual: true });
    });
  }

  /** Frees this computer's place, sending the ledger first. Offline it refuses and keeps everything. */
  async signOutAndFree(): Promise<void> {
    if (this.#unreadable) throw storeUnreadable();
    await this.#exclusive(async () => {
      if (!this.#file.sessionKey) return;
      if (this.#mine().length > BATCH) {
        try {
          await this.#syncNow({ manual: true });
        } catch (error) {
          if (codeOf(error) === "offline") throw new RetouchError("offline", OFFLINE_SIGN_OUT);
          throw error;
        }
      }
      const items = this.#oldest();
      let answer: DeactivateAnswer;
      try {
        answer = (await this.#call<DeactivateAnswer>("POST", "app/licence/deactivate/", { ledger: items.map(sent) })).data;
      } catch (error) {
        if (!(error instanceof ServerError)) throw error;
        this.#log("licence sign-out refused:", error.code);
        if (isSettled(error.extras.settled)) await this.#clearSent(items);
        if (error.code === "offline") throw new RetouchError("offline", OFFLINE_SIGN_OUT);
        await this.#applyRefusal(error);
        throw new RetouchError(error.code, error.message);
      }
      const settled = isSettled(answer.settled);
      await this.#update((f) => ({
        ...f,
        token: null,
        sessionKey: null,
        summary: null,
        balance: null,
        revoked: false,
        message: null,
        requestKey: null,
        ledger: settled ? this.#without(f, items) : f.ledger,
      }));
    });
  }

  start(): void {
    void this.#touch();
    this.#background(this.sync({ timeoutMs: START_TIMEOUT_MS }));
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      void this.#touch();
      this.#background(this.sync());
    }, SYNC_EVERY_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  // ---- state ----

  #state(): AccountState {
    if (!this.#o.box.available()) return "noKeyStore";
    if (this.#unreadable) return "signedOut";
    const f = this.#file;
    if (!f.sessionKey) return "signedOut";
    if (f.revoked) return "revoked";
    const claims = this.#claims();
    if (!claims) return "signedOut";
    if (this.#clockBack()) return "clockBack";
    const now = this.#trustedNow();
    if (claims.exp * 1000 <= now) return "expired";
    if (claims.exp * 1000 - EXPIRING_MS <= now) return "expiring";
    return "ok";
  }

  #refusalFor(state: AccountState): RetouchError | null {
    switch (state) {
      case "noKeyStore":
        return new RetouchError("licence_required", NO_KEY_STORE);
      case "signedOut":
        return new RetouchError("licence_required", this.#unreadable ? STORE_UNREADABLE : NEEDS_SIGN_IN);
      case "revoked":
        return new RetouchError("licence_required", this.#file.message ?? REVOKED);
      case "clockBack":
        return new RetouchError("clock_back", CLOCK_BACK);
      case "expired":
        return new RetouchError("licence_expired", EXPIRED);
      default:
        return null;
    }
  }

  async #ensureLicence(): Promise<void> {
    await this.#touch();
    const state = this.#state();
    if (state === "clockBack" || state === "expired") await this.#trySync();
    this.requireValid();
  }

  async #ensureCredits(photoKeys: string[], running: string[] = []): Promise<void> {
    const unpaid = (keys: string[]) => keys.filter((key) => !this.#file.paidPhotos.includes(key));
    const short = () => {
      if (unpaid(photoKeys).length === 0) return false;
      const kept = new Set(unpaid(running).filter((key) => !photoKeys.includes(key))).size;
      return this.#leftNow() <= kept;
    };
    if (!short()) return;
    await this.#trySync();
    this.requireValid();
    if (short()) throw new RetouchError("offline_credits_used", CREDITS_USED);
  }

  async #trySync(): Promise<void> {
    try {
      await this.sync();
    } catch (error) {
      this.#log("licence sync failed:", codeOf(error));
    }
  }

  // ---- trusted time ----

  #trustedNow(): number {
    return Math.max(this.#file.lastTrustedAt, this.#now() + this.#skew);
  }

  /**
   * Local time against the latest local time this device has seen: a PC clock that is simply slow is never clock-back,
   * across restarts too. Unknown (a file from before `lastLocalAt`) is not clock-back.
   */
  #clockBack(): boolean {
    const seen = this.#file.lastLocalAt;
    return seen !== null && this.#now() < seen - CLOCK_SLACK_MS;
  }

  /**
   * A good answer from the server: its time sets the skew and, unlike local time, may lower `lastTrustedAt`, and it
   * lowers `lastLocalAt` to local now (a clock that ran fast must not lock the customer out once it is corrected).
   */
  async #trustServer(serverMs: number | null): Promise<void> {
    if (serverMs === null || !Number.isFinite(serverMs)) return;
    const now = this.#now();
    this.#skew = serverMs - now;
    // Only a lowering needs the flags; a later write would otherwise hide a clock moved back since this answer.
    const seen = this.#file.lastLocalAt;
    if (this.#file.lastTrustedAt <= serverMs && (seen === null || seen <= now)) return;
    await this.#update((f) => f, { trustedAt: serverMs, localAt: now });
  }

  /** Notes local time (trusted time and `lastLocalAt` only rise), coalesced to one write a minute. Never throws. */
  #touch(): Promise<void> {
    if (this.#unreadable || !this.#file.sessionKey) return Promise.resolve();
    const now = this.#now();
    const seen = this.#file.lastLocalAt;
    if (now + this.#skew <= this.#file.lastTrustedAt && seen !== null && now <= seen) return Promise.resolve();
    if (this.#touchedAt !== null && Math.abs(now - this.#touchedAt) < TOUCH_EVERY_MS) return Promise.resolve();
    this.#touchedAt = now;
    return this.#update((f) => f).catch((error: unknown) => this.#log("licence time not saved:", codeOf(error)));
  }

  // ---- token and budget ----

  /** The claims of the held token when it is signed by a known key for this device key, expired or not. */
  #claims(): LicenceClaims | null {
    return this.#claimsOf(this.#file.token);
  }

  #claimsOf(token: string | null): LicenceClaims | null {
    if (!token || !this.#device) return null;
    const devicePublicKey = this.#device.publicKey();
    const key = `${devicePublicKey}|${token}`;
    if (this.#claimsCache?.key !== key) {
      // `now: 0` asks for everything but the expiry; the state checks expiry against trusted time itself.
      const verdict = verifyLicence(token, { keys: this.#o.keys, devicePublicKey, now: 0 });
      this.#claimsCache = { key, claims: verdict.ok ? verdict.claims : null };
    }
    return this.#claimsCache.claims;
  }

  /** The file's `accounts` with the one its licence names. A licence that can't be checked names none. */
  #accountsOf(f: LicenceFile): Record<string, string> {
    const claims = this.#claimsOf(f.token);
    return claims ? { ...f.accounts, [claims.cmp.toLowerCase()]: claims.sub } : f.accounts;
  }

  #left(claims: LicenceClaims): number {
    const used = this.#file.ledger.filter((item) => item.iid === claims.iid).length;
    return Math.max(0, claims.budget - used);
  }

  #leftNow(): number {
    const claims = this.#claims();
    return claims ? this.#left(claims) : 0;
  }

  // ---- ledger ----

  /** The ledger items of the signed-in account (all of them while no account is known). */
  #mine(f: LicenceFile = this.#file): LedgerItem[] {
    return f.email === null ? f.ledger : f.ledger.filter((item) => item.email === f.email);
  }

  #oldest(): LedgerItem[] {
    return [...this.#mine()].sort((a, b) => Date.parse(a.spentAt) - Date.parse(b.spentAt)).slice(0, BATCH);
  }

  #without(f: LicenceFile, items: LedgerItem[]): LedgerItem[] {
    const keys = new Set(items.map((item) => item.holdKey));
    const email = items[0]?.email;
    return f.ledger.filter((item) => !(keys.has(item.holdKey) && item.email === email));
  }

  async #clearSent(items: LedgerItem[]): Promise<void> {
    if (items.length > 0) await this.#update((f) => ({ ...f, ledger: this.#without(f, items) }));
  }

  // ---- persistence ----

  /**
   * Serialised read-modify-write. `change` gets a private copy; returning null writes nothing. `lastTrustedAt` and
   * `lastLocalAt` only rise, except that `trustedAt` and `localAt` (captured at a server's answer) are stored as they
   * are for this one write. The skew is never stored. Every write also keeps whose computer the licence is for
   * (`accounts`): of the licence that is there before, which the change may take away, and of the one after it.
   */
  #update(change: (f: LicenceFile) => LicenceFile | null, o: { trustedAt?: number; localAt?: number } = {}): Promise<void> {
    const run = this.#writes.then(async () => {
      const next = change({ ...structuredClone(this.#file), accounts: this.#accountsOf(this.#file) });
      if (!next) return;
      next.accounts = this.#accountsOf(next);
      const now = this.#now();
      next.lastTrustedAt = o.trustedAt ?? Math.max(this.#file.lastTrustedAt, now + this.#skew);
      next.lastLocalAt = o.localAt ?? Math.max(this.#file.lastLocalAt ?? now, now);
      await this.#o.store.write(next);
      this.#file = next;
      this.#o.onChange();
    });
    this.#writes = run.catch(() => {});
    return run;
  }

  // ---- server ----

  #background(run: Promise<void>): void {
    run.catch((error: unknown) => this.#log("licence sync failed:", codeOf(error)));
  }

  /** Runs `job` as the one conversation with the server, after the one that runs now. */
  async #exclusive(job: () => Promise<void>): Promise<void> {
    while (this.#flight) await this.#flight.catch(() => {});
    const run = job();
    this.#flight = run;
    try {
      await run;
    } finally {
      if (this.#flight === run) this.#flight = null;
    }
  }

  async #call<T>(method: "GET" | "POST", path: string, body: unknown, timeoutMs?: number): Promise<ServerAnswer<T>> {
    const answer = await this.#o.server.request<T>(method, path, {
      body,
      sessionKey: this.#file.sessionKey,
      timeoutMs,
    });
    await this.#trustServer(answer.date);
    return answer;
  }

  async #syncNow(o: { manual?: boolean; timeoutMs?: number }): Promise<void> {
    const manual = o.manual ?? false;
    const f = this.#file;
    if (!f.sessionKey) return;
    if (f.revoked && !manual) return;
    try {
      const op = this.#planned(manual);
      if (op === "check") await this.#check(o.timeoutMs);
      else await this.#issueAll(op, o.timeoutMs);
    } catch (error) {
      if (!(error instanceof ServerError)) {
        this.#log("licence sync failed:", codeOf(error));
        if (manual) throw error;
        return;
      }
      this.#log("licence sync refused:", error.code);
      await this.#applyRefusal(error);
      if (!manual || SHOWN_IN_STATE.has(error.code)) return;
      if (error.code === "offline") throw new RetouchError("offline", OFFLINE_SIGN_IN);
      throw new RetouchError(error.code, error.message);
    }
  }

  /** Activate without a token; renew when pressed, when spends wait, at half the budget or half the time; else a check. */
  #planned(manual: boolean): Op | "check" {
    if (!this.#file.token) return "activate";
    const claims = this.#claims();
    if (!claims || manual || this.#mine().length > 0) return "renew";
    if (this.#left(claims) < claims.budget / 2) return "renew";
    if (this.#trustedNow() > (claims.iat + (claims.exp - claims.iat) / 2) * 1000) return "renew";
    return "check";
  }

  async #check(timeoutMs?: number): Promise<void> {
    const { data } = await this.#call<LicenceAnswer>("GET", "app/licence/", undefined, timeoutMs);
    await this.#trustServer(Date.parse(data.serverTime));
    if (data.licence === null) {
      await this.#applyRefusal(new ServerError("licence_revoked", REVOKED, 200));
      return;
    }
    const summary = data.licence;
    await this.#update((f) => ({ ...f, summary, balance: data.balance, lastSyncAt: this.#now() + this.#skew }));
  }

  /** Activate or renew with the oldest 500 ledger items; renew again while more remain after a settled answer. */
  async #issueAll(op: Op, timeoutMs?: number): Promise<void> {
    let current = op;
    for (;;) {
      const settled = await this.#issueOnce(current, timeoutMs);
      if (!settled || this.#mine().length === 0) return;
      current = "renew";
    }
  }

  /** One issuance. True when the answer was applied and settled the sent items. */
  async #issueOnce(op: Op, timeoutMs?: number): Promise<boolean> {
    const device = this.#device;
    if (!device) throw new RetouchError("licence_required", NEEDS_SIGN_IN);
    const { requestKey, items } = await this.#requestFor(op);
    const path = `app/licence/${op}/`;
    let challengeRepeated = false;
    let waited = false;
    let answer: IssueAnswer;
    for (;;) {
      try {
        const challenge = await this.#call<{ nonce: string }>("POST", "app/licence/challenge/", {}, timeoutMs);
        const nonce = challenge.data.nonce;
        const signature = device.sign(`ur-licence-v1:${nonce}:${this.#file.computerId ?? ""}`);
        const body = { nonce, signature, requestKey, ledger: items.map(sent) };
        answer = (await this.#call<IssueAnswer>("POST", path, body, timeoutMs)).data;
        break;
      } catch (error) {
        if (error instanceof ServerError) {
          if (error.code === "challenge_expired" && !challengeRepeated) {
            challengeRepeated = true;
            continue;
          }
          if (error.code === "licence_busy" && !waited) {
            waited = true;
            await this.#wait(BUSY_WAIT_MS);
            continue;
          }
          if (isSettled(error.extras.settled)) await this.#clearSent(items);
          if (error.code === "invalid") {
            // The same key would be refused forever: keep the entries, forget the key.
            this.#log(KEY_REFUSED, error.code);
            await this.#update((f) => ({ ...f, requestKey: null }));
          }
        }
        throw error;
      }
    }

    if (!wellFormed(answer)) {
      // Like a token that does not verify: keep the old licence and the entries, and a new request key next time.
      this.#log(BAD_TOKEN, "malformed_answer");
      await this.#update((f) => ({ ...f, requestKey: null }));
      return false;
    }
    // Checked against the server's time: a stored time that ran ahead must not refuse a good new licence.
    const fresh = verifyLicence(answer.token, {
      keys: this.#o.keys,
      devicePublicKey: device.publicKey(),
      now: this.#now() + this.#skew,
    });
    if (!fresh.ok) {
      this.#log(BAD_TOKEN);
      // Keep the old licence; a new request key so the next try is not answered with the same token.
      await this.#update((f) => ({ ...f, requestKey: null }));
      return false;
    }
    const settled = isSettled(answer.settled);
    await this.#update((f) => {
      const paid = new Set(f.paidPhotos);
      return {
        ...f,
        token: answer.token,
        summary: answer.licence,
        balance: answer.balance,
        paidPhotos: [...f.paidPhotos, ...answer.paidPhotos.filter((key) => !paid.has(key))],
        ledger: settled ? this.#without(f, items) : f.ledger,
        requestKey: null,
        revoked: false,
        message: null,
        lastSyncAt: this.#now() + this.#skew,
      };
    });
    return settled;
  }

  /**
   * A retry of the same operation sends the same key with exactly the entries first sent under it; spends recorded
   * since wait for the next batch. Otherwise a new key and the oldest 500, stored before the call.
   */
  async #requestFor(op: Op): Promise<{ requestKey: string; items: LedgerItem[] }> {
    const held = this.#file.requestKey;
    if (held && held.op === op && held.holdKeys) {
      const byKey = new Map(this.#mine().map((item) => [item.holdKey, item]));
      const items = held.holdKeys.map((key) => byKey.get(key)).filter((item) => item !== undefined);
      // An entry that is gone cannot be sent again; a new key is safe because the server skips a known holdKey.
      if (items.length === held.holdKeys.length) return { requestKey: held.key, items };
    }
    const items = this.#oldest();
    const key = randomUUID();
    const holdKeys = items.map((item) => item.holdKey);
    await this.#update((f) => ({ ...f, requestKey: { op, key, holdKeys } }));
    return { requestKey: key, items };
  }

  async #applyRefusal(error: ServerError): Promise<void> {
    if (error.code === "app_session_invalid") {
      await this.#update((f) => ({ ...f, sessionKey: null }));
    } else if (REVOKING.has(error.code)) {
      const now = this.#now() + this.#skew;
      await this.#update((f) => ({ ...f, token: null, revoked: true, requestKey: null, message: refusedWords(error, f.token !== null, now) }));
    } else if (WITH_MESSAGE.has(error.code)) {
      await this.#update((f) => ({ ...f, message: error.message, requestKey: null }));
    }
    // offline, signing_failed, a second licence_busy and anything else: everything is kept for the next sync.
  }
}
