// The parts of raw.mjs that need neither the app nor the engine, so node:test can check them (test/raw-e2e-helpers.test.ts).

/** What a signed-in start needs from the signed-in user-data folder. Copied, never read or printed. */
export const LICENCE_FILES = ["device-key.bin", "licence.bin", "Local State"];
/** No server is reached: the app starts from its licence file. */
export const UNREACHABLE = "http://127.0.0.1:1";

export const missingSettings = (names, env) => names.filter((name) => !env[name]);

/** The app's environment: this one, the run's own values, an unreachable server and website, and nothing the app must not see. */
export function appEnv(env, over) {
  const { NODE_OPTIONS, ELECTRON_RUN_AS_NODE, UR_RAW_SAMPLE, UR_E2E_SIGNED_IN, ...rest } = env;
  return { ...rest, UR_SERVER_ORIGIN: UNREACHABLE, UR_WEBSITE_ORIGIN: UNREACHABLE, ...over };
}

/** Whether the photo is developed and its stored version 2 recipe has these values. */
export function developedWith(raw, { light = {}, wb = {} }) {
  if (raw?.state !== "ready" || raw.recipe?.v !== 2) return false;
  return Object.entries(light).every(([key, value]) => raw.recipe.light[key] === value)
    && Object.entries(wb).every(([key, value]) => raw.recipe.wb[key] === value);
}

/** The mean of each colour of RGBA pixels, and of their brightness (Rec. 709 weights on the coded values). */
export function channelMeans({ width, height, data }) {
  const sums = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) sums[c] += data[i + c];
  const [r, g, b] = sums.map((sum) => sum / (width * height));
  return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
}

/** Two points of the upright camera.dng, as the engine's own tests use them: a step of the grey ramp, and the blown patch. */
export const GREY_POINT = { x: 0.15691, y: 0.50202 };
export const BLOWN_POINT = { x: 0.39628, y: 0.63105 };
/** What neutralPoint answers at GREY_POINT: the light camera.dng was made with, which is also its As shot. */
export const GREY_ANSWER = { temp: 6956, tint: 99 };
