import { reasonText, type EngineId } from "../shared/catalogue.ts";
import type { Capabilities } from "./cloud/capabilities.ts";
import { RetouchError } from "./errors.ts";
import { engineArg, idArg, invalidRequest } from "./ipc-args.ts";
import type { Library } from "./library.ts";
import type { Licence } from "./licence/licence.ts";

export type EngineChoiceOptions = {
  library: Library;
  licence: Pick<Licence, "requireValid">;
  capabilities: Pick<Capabilities, "get">;
};

/**
 * The engine of a session, chosen by the customer. Retouch4me Cloud is checked here, with the licence and the server,
 * each time it is chosen and each time an export starts on it: what the window shows or sends is never trusted.
 */
export class EngineChoice {
  readonly #o: EngineChoiceOptions;
  /** The newest choice of each session: one still being checked gives way to it. */
  readonly #newest = new Map<string, object>();

  constructor(o: EngineChoiceOptions) {
    this.#o = o;
  }

  async choose(sessionId: unknown, engine: unknown): Promise<void> {
    const id = idArg(sessionId);
    const chosen = engineArg(engine);
    const { library } = this.#o;
    if (!library.session(id)) throw invalidRequest();
    const mine = {};
    this.#newest.set(id, mine);
    await this.requireAllowed(chosen);
    if (this.#newest.get(id) === mine) library.setSessionEngine(id, chosen);
  }

  /** Throws the customer's reason when nothing may run on this engine now. Our own engine is always allowed. */
  async requireAllowed(engine: EngineId): Promise<void> {
    if (engine === "local") return;
    this.#o.licence.requireValid();
    const { cloud } = await this.#o.capabilities.get({ recheck: true });
    if (!cloud.allowed) throw new RetouchError("cloud_not_allowed", cloud.reason ?? reasonText("cloud_off"));
  }
}
