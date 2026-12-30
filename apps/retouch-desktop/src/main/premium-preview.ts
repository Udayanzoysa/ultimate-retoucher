import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import type { PremiumPreview, Template } from "../shared/contract.ts";
import { selectionRequest } from "../shared/selection.ts";
import { OTHER_ACCOUNT } from "./cloud/cloud-client.ts";
import { CLOUD_CANCELLED, PRICE_CHANGED } from "./cloud/cloud-export.ts";
import { CHARGED } from "./cloud/cloud-rows.ts";
import { selectionOf } from "./exporter.ts";
import { rawOf, type ExportRow, type Library, type PhotoRow } from "./library.ts";
import { rawWorkspaceOf } from "./raw-workspace.ts";
import { READY_MADE } from "./templates.ts";

export const PREMIUM_TEMPLATE_PREFIX = "premium-preview-";

/** What the panel says instead of a row's words that name Retry or an export: beside them it has only Process Premium. */
const PANEL_WORDS: ReadonlyMap<string | null, string> = new Map([
  // True as well when that job fails later: then its credits go back, and the button asks with the price.
  [CHARGED, "It was too late to cancel this photo. Press Process Premium to get the result. A paid photo is not charged again."],
  [PRICE_CHANGED, "The price changed. Press Process Premium to see the new price."],
  [CLOUD_CANCELLED, "This photo was cancelled in Retouch4me Cloud. Press Process Premium to start over."],
  // Only the photo's own account is shown its row, so it is signed in again.
  [OTHER_ACCOUNT, "This photo was stopped when another account signed in. Press Process Premium to go on."],
]);

export function premiumTemplateId(photo: PhotoRow): string | null {
  const raw = rawOf(photo);
  if (photo.status !== "ready" || !photo.sha256 || rawWorkspaceOf(photo)?.editing || (raw && raw.state !== "ready")) return null;
  const selection = selectionOf(photo, "retouch4me");
  if (selection.tools.length === 0) return null;
  const key = createHash("sha256").update(JSON.stringify([photo.sha256, raw?.recipeKey ?? null, selectionRequest(selection)])).digest("hex");
  return PREMIUM_TEMPLATE_PREFIX + key;
}

export function premiumPreviewFolder(cacheDir: string, photoId: string): string {
  return join(cacheDir, photoId, "premium-preview");
}

export function premiumTemplate(id: string, folder: string): Template {
  const jpeg = READY_MADE.find((template) => template.id === "ready-client-jpeg")!;
  return { ...jpeg, id, name: "Premium preview", body: {
    ...jpeg.body, metadata: "none", removeLocation: true, size: { mode: "long-edge", pixels: 2048 },
    folder: { mode: "chosen", path: folder }, suffix: "_Premium",
  } };
}

export function premiumResultFile(row: ExportRow, cacheDir: string): string | null {
  const file = row.targetPath;
  return row.status === "done" && file && extname(file).toLowerCase() === ".jpg" &&
    dirname(resolve(file)) === resolve(premiumPreviewFolder(cacheDir, row.photoId)) && existsSync(file) ? file : null;
}

export function premiumPreviewOf(library: Library, photo: PhotoRow, accountId: string | null, cacheDir: string): PremiumPreview | undefined {
  const templateId = premiumTemplateId(photo);
  if (!templateId || !accountId) return undefined;
  const row = library.latestPremiumPreview(photo.id, templateId, accountId);
  if (!row) return undefined;
  const result = premiumResultFile(row, cacheDir);
  if (row.status === "done" && !result) return undefined;
  return { status: row.status, message: PANEL_WORDS.get(row.message) ?? row.message, url: result ? `retouch://media/premium/${row.id}` : null };
}
