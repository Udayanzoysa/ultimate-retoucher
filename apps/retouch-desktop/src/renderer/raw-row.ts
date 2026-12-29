import { DEFAULT_RECIPE, RAW_WORDS, type PanelModel, type RawProfile, type RawSettings, type WbMode } from "../shared/raw.ts";

/** The lists and notes of the Camera RAW row. */

/** The list of the Colour group, in the order shown. */
export const WB_CHOICES: readonly { value: WbMode; label: string }[] =
  (["asShot", "auto", "daylight", "cloudy", "shade", "tungsten", "fluorescent", "flash", "custom"] as const).map((value) => ({ value, label: RAW_WORDS[value] }));

/**
 * The profile list and the note under it. Neutral is always there. A profile that this camera does not have is still the
 * chosen entry, as "<id> (not available)": it stays in the photo's recipe until the customer chooses another.
 */
export function profileList(settings: RawSettings, model: PanelModel): { options: RawProfile[]; note: string | null } {
  const neutral = DEFAULT_RECIPE.profile;
  const listed = settings.profiles.filter((profile) => profile.id !== neutral);
  const options = [settings.profiles.find((profile) => profile.id === neutral) ?? { id: neutral, name: RAW_WORDS.neutral }, ...listed];
  if (settings.profileFallback && model.profile !== neutral) {
    const found = options.filter((profile) => profile.id !== model.profile);
    return { options: [...found, { id: model.profile, name: `${model.profile} (not available)` }], note: RAW_WORDS.profileMissing };
  }
  // Not known yet whether the engine has it (just chosen by an older app, say): offered under its id.
  if (!options.some((profile) => profile.id === model.profile)) options.push({ id: model.profile, name: model.profile });
  return { options, note: options.length === 1 ? RAW_WORDS.noProfile : null };
}
