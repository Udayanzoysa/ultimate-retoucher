import { CATALOGUE_VERSION, reasonText, SELECTION_VERSION } from "../../shared/catalogue.ts";
import type { AccountView, EngineFacts, Plan } from "../../shared/contract.ts";
import { ServerError, type ServerLike } from "../licence/server.ts";
import { NEEDS_SIGN_IN } from "../licence/words.ts";

export type { EngineFacts } from "../../shared/contract.ts";

const KEEP_MS = 10 * 60_000;
const OFFLINE = "Connect to the internet to use Retouch4me Cloud.";
const UPDATE = "Update Ultimate Retoucher to use Retouch4me Cloud.";
const NO_ANSWER = "The server couldn’t answer. Try again later.";

/** What is needed of the signed-in account. `Licence` is one. */
export type CapabilityAccount = { readonly sessionKey: string | null; state(): Pick<AccountView, "plan"> };

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPlan = (value: unknown): value is Plan => value === "free" || value === "pro";

function pricingOf(value: unknown): EngineFacts["pricing"] {
  const pricing = record(value);
  const credits = record(pricing?.credits);
  if (!pricing || !credits || typeof pricing.version !== "string" || !isNumber(credits.local) || !isNumber(credits.retouch4me)) return null;
  // Anything but a clear "no" counts as simulated: a price is never shown as a real one by mistake.
  return { version: pricing.version, simulated: pricing.simulated !== false, credits: { local: credits.local, retouch4me: credits.retouch4me } };
}

/** The server's answer as facts. Throws when it is not in the shape this app knows. */
function factsOf(answer: unknown): EngineFacts {
  const body = record(answer);
  const cloud = Array.isArray(body?.engines) ? body.engines.map(record).find((engine) => engine?.id === "retouch4me") : null;
  if (!body || !cloud || typeof cloud.allowed !== "boolean" || !isPlan(body.plan) || !isNumber(body.catalogueVersion) || !isNumber(body.selectionVersion)) {
    throw new ServerError("server_error", NO_ANSWER, 200);
  }
  const newer = body.catalogueVersion > CATALOGUE_VERSION || body.selectionVersion > SELECTION_VERSION;
  const allowed = cloud.allowed && !newer;
  const said = record(cloud.reason)?.message;
  const reason = allowed ? null : newer ? UPDATE : typeof said === "string" && said !== "" ? said : reasonText("cloud_off");
  return { plan: body.plan, cloud: { allowed, reason, simulated: cloud.simulated === true }, pricing: pricingOf(body.pricing), fresh: true };
}

/**
 * What the server lets the signed-in account use: whether it may choose Retouch4me Cloud, and the prices. An answer is
 * kept for ten minutes, for the account it was given to only and while its licence has the same plan. Without an answer the cloud is not allowed.
 */
export class Capabilities {
  readonly #server: ServerLike;
  readonly #account: CapabilityAccount;
  readonly #now: () => number;
  #kept: { who: string; at: number; facts: EngineFacts } | null = null;
  #flight: { who: string; run: Promise<EngineFacts> } | null = null;

  constructor(server: ServerLike, account: CapabilityAccount, now: () => number = Date.now) {
    this.#server = server;
    this.#account = account;
    this.#now = now;
  }

  /** `recheck` asks the server also when an answer is kept: before the cloud is chosen or an export starts there. */
  async get(o: { recheck?: boolean } = {}): Promise<EngineFacts> {
    const { sessionKey } = this.#account;
    const who = this.#who();
    if (sessionKey === null || who === null) return this.#without(NEEDS_SIGN_IN);
    const kept = o.recheck ? null : this.#fresh();
    if (kept) return kept;
    if (this.#flight?.who !== who) {
      const flight = { who, run: this.#ask(sessionKey, who) };
      this.#flight = flight;
      void flight.run.finally(() => {
        if (this.#flight === flight) this.#flight = null;
      });
    }
    const facts = await this.#flight!.run;
    // Another account signed in, this one signed out, or its plan changed, while the server answered.
    return this.#who() === who ? facts : this.get(o);
  }

  /** Drops the kept answer: the server has just refused what it allowed. */
  forget(): void {
    this.#kept = null;
  }

  /** The kept answer without asking the server; as when it cannot be reached when there is none. */
  cached(): EngineFacts {
    return this.#fresh() ?? this.#without(this.#account.sessionKey === null ? NEEDS_SIGN_IN : OFFLINE);
  }

  /** The account and the plan of its licence, which an answer is for; null when signed out. */
  #who(): string | null {
    const { sessionKey } = this.#account;
    return sessionKey === null ? null : `${this.#account.state().plan} ${sessionKey}`;
  }

  #fresh(): EngineFacts | null {
    if (!this.#kept || this.#kept.who !== this.#who()) return null;
    const age = this.#now() - this.#kept.at;
    return age >= 0 && age < KEEP_MS ? this.#kept.facts : null;
  }

  /** Never rejects. */
  async #ask(sessionKey: string, who: string): Promise<EngineFacts> {
    try {
      const facts = factsOf((await this.#server.request<unknown>("GET", "app/capabilities/", { sessionKey })).data);
      this.#kept = { who, at: this.#now(), facts };
      return facts;
    } catch (error) {
      this.#kept = null;
      return this.#without(!(error instanceof ServerError) ? NO_ANSWER : error.code === "offline" ? OFFLINE : error.message);
    }
  }

  #without(reason: string): EngineFacts {
    return { plan: this.#account.state().plan ?? "free", cloud: { allowed: false, reason, simulated: false }, pricing: null, fresh: false };
  }
}
