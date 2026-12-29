import { NO_PRICE, type Template } from "../shared/contract.ts";
import type { EngineChoice } from "./engine-choice.ts";
import { RetouchError } from "./errors.ts";
import { checkExportFolder } from "./export-folder.ts";
import type { Exporter } from "./exporter.ts";
import { exportArgs } from "./ipc-args.ts";
import type { Licence } from "./licence/licence.ts";

const ENGINE_CHANGED = "The engine changed. Check the export box and start again.";

export type ExportStartOptions = {
  exporter: Pick<Exporter, "engineOf" | "exportPhotos" | "licenceItems">;
  engineChoice: Pick<EngineChoice, "requireAllowed">;
  licence: Pick<Licence, "ensureForQueue">;
  /** Throws for an id that names no template. */
  findTemplate: (id: string) => Template;
};

/**
 * The one way an export of the window gets into the queue. It runs on the session's engine, and only when the Export box
 * showed that engine; for Retouch4me Cloud the licence and the server are asked again, and each row keeps the price that
 * the box showed; without one nothing goes there. A refusal queues nothing.
 */
export class ExportStart {
  readonly #o: ExportStartOptions;

  constructor(o: ExportStartOptions) {
    this.#o = o;
  }

  async start(photos: unknown, template: unknown, shownEngine: unknown, shownPrice: unknown): Promise<void> {
    const { photoIds, templateId, expectedEngine: engine, unitCredits } = exportArgs(photos, template, shownEngine, shownPrice);
    const { exporter, engineChoice, licence } = this.#o;
    const chosen = this.#o.findTemplate(templateId);
    const sameEngine = () => {
      if (exporter.engineOf(photoIds) !== engine) throw new RetouchError("engine_changed", ENGINE_CHANGED);
    };
    sameEngine();
    await engineChoice.requireAllowed(engine);
    await checkExportFolder(chosen.body);
    if (engine === "local") await licence.ensureForQueue(exporter.licenceItems(photoIds));
    sameEngine(); // it may have been changed while the server was asked
    if (engine !== "local" && unitCredits === null) throw new RetouchError("no_price", NO_PRICE);
    exporter.exportPhotos(photoIds, chosen, engine, unitCredits);
  }
}
