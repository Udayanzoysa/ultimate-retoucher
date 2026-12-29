import { keyFromBase64 } from "./urxm.ts";

/** Set by scripts/build.mjs: the .urxm key as base64. Absent in tests and in a build without a key file. */
declare const __UR_URXM_KEY__: string | undefined;

/** The .urxm key of this build, or null when it has none (then .urxm is off). */
export function urxmKey(): Buffer | null {
  try {
    return typeof __UR_URXM_KEY__ === "string" ? keyFromBase64(__UR_URXM_KEY__) : null;
  } catch {
    return null;
  }
}
