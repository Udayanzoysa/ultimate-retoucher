import { parseRecipe, RECIPE_KEY, sameRecipe, type FrozenRaw, type RawSettings } from "../shared/raw.ts";
import type { PhotoRow } from "./library.ts";

type PhotoSettings = Pick<PhotoRow, "format" | "settings">;
type Workspace = { editing: boolean; applied: FrozenRaw | null };

/** A missing workspace is a legacy RAW photo. Its stored recipe is already in use. */
export function rawWorkspaceOf(photo: PhotoSettings): Workspace | undefined {
  if (photo.format !== "raw") return undefined;
  const value = photo.settings.rawWorkspace as Partial<Workspace> | null | undefined;
  if (!value || typeof value.editing !== "boolean") return undefined;
  const recipe = parseRecipe(value.applied?.recipe);
  const key = value.applied?.recipeKey;
  return {
    editing: value.editing,
    applied: recipe ? { recipe, recipeKey: typeof key === "string" && RECIPE_KEY.test(key) ? key : null } : null,
  };
}

export function freezeRaw(raw: RawSettings | null): FrozenRaw | null {
  return raw && !raw.newer ? { recipe: raw.recipe, recipeKey: raw.state === "ready" ? raw.recipeKey : null } : null;
}

export function appliedRawForExport(photo: PhotoSettings, raw: RawSettings | null): FrozenRaw | null {
  const workspace = rawWorkspaceOf(photo);
  if (!workspace) return freezeRaw(raw);
  if (workspace.editing || !workspace.applied || !raw || !sameRecipe(workspace.applied.recipe, raw.recipe)) return workspace.applied;
  return freezeRaw(raw);
}
