import type { PhotoView } from "../shared/contract.ts";
import { RAW_WORDS } from "../shared/raw.ts";
import { stateWord } from "./queue-batches.ts";
import { NEW_RAW_HINT, newRaw } from "./raw-left-out.ts";
import { developing } from "./raw-state.ts";

export type Badge = { text: string; tone: "muted" | "accent" | "success" | "danger" };

/** The state chip on a tile: the photo's own problem first, then its latest export, then that a RAW photo still needs its Camera RAW step. */
export function tileBadge(photo: PhotoView): Badge | null {
  if (photo.status === "reading") return { text: "Reading…", tone: "muted" };
  if (photo.status === "missing") return { text: "Missing", tone: "danger" };
  if (photo.status === "refused") return { text: "Can’t open", tone: "danger" };
  if (developing(photo.raw)) return { text: RAW_WORDS.developing, tone: "muted" };
  if (photo.raw?.state === "failed") return { text: RAW_WORDS.developFailed, tone: "danger" };
  switch (photo.exportStatus) {
    case "waiting": return { text: "Waiting", tone: "muted" };
    case "working": return { text: stateWord("working", photo.exportEngine ?? "local"), tone: "accent" };
    case "done": return { text: "Exported", tone: "success" };
    case "failed": return { text: "Export failed", tone: "danger" };
    default: return newRaw(photo) ? { text: RAW_WORDS.section, tone: "muted" } : null;
  }
}

/** The tile's tooltip: the name, then what is wrong or what a new RAW photo needs. */
export function tileTitle(photo: PhotoView): string {
  const more = photo.message || (newRaw(photo) && photo.raw?.state !== "failed" ? NEW_RAW_HINT : null);
  return more ? `${photo.name} — ${more}` : photo.name;
}
