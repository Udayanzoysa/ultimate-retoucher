import { CATALOGUE, toolEntry, type CatalogueToolId, type EngineId, type ReasonCode } from "../shared/catalogue.ts";
import { PROCESSING_NAMES } from "./processing-names.ts";
import { NO_PRICE, type AccountView, type EngineFacts, type PhotoView, type TemplateBody } from "../shared/contract.ts";
import { PREMIUM_PROCESSOR } from "../shared/premium-words.ts";
import { resolveSelection, storedValues, toolsSummary } from "../shared/selection.ts";
import { COMPRESSION_NAMES, SPACE_NAMES } from "../shared/template-words.ts";

/** What an export would start with: the session's engine, the photos, what the server said and the account's credits. */
export type ExportStart = {
  engine: EngineId;
  photos: Pick<PhotoView, "retouch" | "cloudTools" | "paid">[];
  /** Null until the main process has answered. */
  facts: EngineFacts | null;
  /** Whether this computer has a network, as the window knows it. The server may be out of reach all the same. */
  online: boolean;
  account: Pick<AccountView, "offlineCredits" | "balance">;
};
type Fact = { label: string; value: string };

/** Whether a tool will run on the photo. With none it is only exported, on this computer, also in a Premium session. */
const runs = ({ retouch, cloudTools }: ExportStart["photos"][number], engine: EngineId): boolean => resolveSelection(retouch, cloudTools, engine).tools.length > 0;

/**
 * What processes the photos, and where: of a Premium export only the photos with tools leave this computer. Until the
 * server says that it only simulates Premium, the other company is named.
 */
function processingLine({ engine, photos, facts }: ExportStart): string {
  const name = PROCESSING_NAMES[engine];
  if (engine === "local") return `${name}, on this computer`;
  const sent = facts?.cloud.simulated ? "sent after you start" : `sent to ${PREMIUM_PROCESSOR} after you start`;
  const withTools = photos.filter((photo) => runs(photo, engine)).length;
  if (withTools === photos.length) return `${name}, ${sent}`;
  return withTools > 0 ? `${name}: only photos with tools are ${sent}` : `${name}: no tools will run, so the export is made on this computer`;
}

/** Why a ticked tool does nothing on a photo, as the end of a line. */
const SKIPPED: Partial<Record<ReasonCode, string>> = { no_marks: "no clothes are marked", amount_zero: "it is set to 0" };
const OFFLINE_PRICE = "The price is shown when you are online.";

const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
const onPhotos = (n: number) => `on ${count(n, "photo")}`;

/**
 * What will run on these photos, line by line: the tools by how many photos have them, the largest group first, then
 * the photos with no tools, the amounts the engine lowers, and the ticked tools that will not run, with the reason.
 */
function toolLines({ engine, photos }: ExportStart): string[] {
  const groups = new Map<string, number>();
  const lowered = new Map<CatalogueToolId, number>();
  const skipped = new Map<string, { id: CatalogueToolId; reason: ReasonCode; photos: number }>();
  const unavailable = new Map<CatalogueToolId, number>();
  const add = <K>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const { retouch, cloudTools } of photos) {
    const resolved = resolveSelection(retouch, cloudTools, engine);
    add(groups, toolsSummary(resolved));
    for (const { id, amount } of resolved.tools) {
      if (storedValues(retouch, cloudTools, id, engine).amount > amount) add(lowered, id);
    }
    for (const { id, reason } of resolved.skipped) {
      const key = `${id} ${reason}`;
      skipped.set(key, { id, reason, photos: (skipped.get(key)?.photos ?? 0) + 1 });
    }
    for (const { id } of resolved.unavailable) add(unavailable, id);
  }
  const none = groups.get("") ?? 0;
  groups.delete("");
  const nameOf = (id: CatalogueToolId) => toolEntry(id).name;
  const mostOf = (id: CatalogueToolId) => toolEntry(id)[engine].controls.find((control) => control.key === "amount")!.max;
  return [
    ...[...groups].sort((a, b) => b[1] - a[1]).map(([tools, n]) => `${tools} ${onPhotos(n)}`),
    ...(none > 0 ? [`No tools ${onPhotos(none)}`] : []),
    ...[...lowered].map(([id, n]) => `${nameOf(id)} at ${mostOf(id)}, the most ${PROCESSING_NAMES[engine]} takes (set higher ${onPhotos(n)})`),
    ...[...skipped.values()].map(({ id, reason, photos: n }) => `${nameOf(id)} skipped ${onPhotos(n)}: ${SKIPPED[reason] ?? CATALOGUE.reasons[reason]}`),
    ...[...unavailable].map(([id, n]) => `${nameOf(id)} is not available with ${PROCESSING_NAMES[engine]} processing yet (ticked ${onPhotos(n)})`),
  ];
}

/** The credits for one photo in the cloud, as the box shows them; null when it shows none, and for our own engine. */
export const shownPrice = (engine: EngineId, facts: EngineFacts | null): number | null =>
  engine === "local" ? null : facts?.pricing?.credits[engine] ?? null;

/** What the files from this engine do not have, or null. A photo with no tool to run gets its file from this computer. */
export const resultNote = (engine: EngineId, photos: ExportStart["photos"]): string | null =>
  engine === "local" || !photos.some((photo) => runs(photo, engine)) ? null : "Premium results are 8-bit sRGB and carry no camera data.";

/** What the export will cost, and what the customer has: offline that is only the credits kept on this computer. */
function creditsLine({ engine, photos, facts, online, account }: ExportStart): string {
  const offline = !online || facts?.fresh === false;
  if (engine === "local") {
    const credits = photos.filter((photo) => !photo.paid && runs(photo, engine)).length;
    // Copies of one photo are paid once, and only the main process can tell them: with 2 or more photos it is the most.
    const cost = `${credits > 1 ? "up to " : ""}${count(credits, "credit")}`;
    // The credits kept on this computer are not part of the balance.
    const have = account.offlineCredits === null ? null : account.offlineCredits.left + (offline ? 0 : account.balance ?? 0);
    return `Uses 1 credit for each retouched photo you have not exported before: ${cost}.${have === null ? "" : ` You have ${have.toLocaleString("en-US")}.`}`;
  }
  const pricing = facts?.pricing;
  const each = shownPrice(engine, facts);
  if (!pricing || each === null) return facts?.cloud.allowed ? NO_PRICE : OFFLINE_PRICE;
  return [
    `Uses ${count(each, "credit")} for each retouched photo: ${count(each * photos.filter((photo) => runs(photo, engine)).length, "credit")}.`,
    ...(account.balance === null || offline ? [] : [`You have ${account.balance.toLocaleString("en-US")}.`]),
    ...(pricing.simulated ? ["Simulated billing."] : []),
  ].join(" ");
}

/** Why the export can't start on this engine, or null. The main process checks again when it starts. */
export function startRefusal(engine: EngineId, facts: EngineFacts | null): string | null {
  if (engine === "local") return null;
  if (!facts) return "Checking Premium…";
  if (!facts.cloud.allowed) return (facts.cloud.reason ?? "Premium is unavailable.")
    .replace("Connect to the internet to use Retouch4me Cloud.", "Premium requires internet.")
    .replaceAll("Retouch4me Cloud", "Premium");
  return shownPrice(engine, facts) === null ? NO_PRICE : null;
}

/** The line under Premium in the panel. `checking`: the choice of it is with the server now. */
export const cloudNote = (facts: EngineFacts | null, checking: boolean): string =>
  startRefusal("retouch4me", checking ? null : facts) ?? (facts?.cloud.simulated
    ? "Confirm the Premium credit cost before your photo is uploaded."
    : `Premium sends your photo to ${PREMIUM_PROCESSOR} after you confirm the credit cost.`);

/** Whether Export can be opened: not while a choice of the engine is being checked. */
export const canOpenExport = (photos: number, checking: boolean): boolean => photos > 0 && !checking;

/**
 * The facts the Export dialog shows before the export starts: the engine first, the tools (a line each) and the
 * credits, then six about the files of the chosen template.
 */
export function exportFacts(body: TemplateBody, start: ExportStart): Fact[] {
  const fileType = body.fileType === "jpeg" ? `JPEG, quality ${body.quality}`
    : body.fileType === "tiff" ? `TIFF, ${COMPRESSION_NAMES[body.compression]}`
    : body.fileType === "urxm" ? `URXM, ${COMPRESSION_NAMES[body.compression]} (opens only in Ultimate Retoucher)` : "PSD";
  const { size } = body;
  const sizeText = size.mode === "full" ? "Full size"
    : size.mode === "long-edge" ? `${size.pixels} px long edge` : `${size.megapixels} megapixels`;
  return [
    { label: "Processing", value: processingLine(start) },
    { label: "Tools", value: toolLines(start).join("\n") },
    { label: "Credits", value: creditsLine(start) },
    { label: "Folder", value: body.folder.mode === "beside" ? "Beside each original" : body.folder.path },
    { label: "File type", value: fileType },
    { label: "Bit depth", value: `${body.bits}-bit` },
    { label: "Colour profile", value: SPACE_NAMES[body.colourSpace] },
    { label: "Size", value: sizeText },
    { label: "Photos", value: count(start.photos.length, "photo") },
  ];
}
