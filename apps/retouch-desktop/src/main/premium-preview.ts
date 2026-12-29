import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import type { PremiumPreview, Template } from "../shared/contract.ts";
import { selectionRequest } from "../shared/selection.ts";
import { selectionOf } from "./exporter.ts";
import { rawOf, type ExportRow, type Library, type PhotoRow } from "./library.ts";
import { rawWorkspaceOf } from "./raw-workspace.ts";
import { READY_MADE } from "./templates.ts";

export const PREMIUM_TEMPLATE_PREFIX = "premium-preview-";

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
  return { status: row.status, message: row.message, url: result ? `retouch://media/premium/${row.id}` : null };
}
