// Stands in for the Python image engine: one JSON request per line in, one JSON reply per line out.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";

/** Runs `then` after `sleep` ms, or, with `hold`, once there is a file of that name: a test makes it when it is ready. */
const after = ({ sleep = 0, hold }, then) => {
  if (!hold || existsSync(hold)) return void setTimeout(then, sleep);
  setTimeout(() => after({ hold }, then), 5);
};

/** An export's source may be JSON that says what this export does: `{ "sleep": 50 }`, `{ "hold": path }`, `{ "crash": true }`, `{ "fail": … }`. */
const orders = (source) => {
  const text = readFileSync(source, "utf8");
  return { text, ...(text.startsWith("{") ? JSON.parse(text) : {}) };
};
/** With FAKE_LOG, each export notes its start and end there, one JSON line each. */
const note = (event, source, part, asked = {}) => {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ event, pid: process.pid, source, part, ...asked }) + "\n");
};

/** Writes `out:` plus the source into the part file, as an engine would, and answers with its size and hash. */
function exportPhoto(id, { source, part, template, retouch }) {
  const { text, sleep, hold, crash, fail } = orders(source);
  note("start", source, part, { template, retouch });
  writeFileSync(part, "half");
  after({ sleep, hold }, () => {
    if (crash) process.exit(1);
    if (fail) return out({ id, ok: false, ...fail });
    const bytes = Buffer.from(`out:${text}`);
    writeFileSync(part, bytes);
    note("end", source, part);
    out({ id, ok: true, result: { width: 40, height: 30, bits: 8, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } });
  });
}

/** The shared numbers of the white balance presets, as the engine has them. */
const { presets } = JSON.parse(readFileSync(new URL("./data/raw-recipe-vectors.json", import.meta.url), "utf8"));

/**
 * What the current protocol answers beside `echo` and `pid`. As from the engine, a preset and Custom come back with their own
 * numbers, a version 1 recipe gets its matching exposure too, and Neutral, the only profile here, stands in for the
 * profile of a version 2 recipe that is not there.
 */
const answerOf = (cmd, { recipe = null }) => {
  if (cmd === "neutralPoint") return { temp: 4800, tint: 6, source: "camera" };
  if (cmd !== "develop") return {};
  const { temp, tint } = recipe?.v !== 2 ? { temp: 5122, tint: -3 } : recipe.wb.mode === "custom" ? recipe.wb : presets[recipe.wb.mode] ?? { temp: 5122, tint: -3 };
  return {
    recipe, recipeKey: "0123456789abcdef", wb: { temp, tint, source: "camera" }, asShot: { temp: 5122, tint: -3 },
    ...(recipe?.v === 1 ? { upgrade: { exposure: recipe.exposure } } : {}), profileUsed: "neutral",
    profileFallback: recipe?.v === 2 && recipe.profile !== "neutral",
  };
};

const out = (reply) => process.stdout.write(JSON.stringify(reply) + "\n");

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, cmd, args = {} } = JSON.parse(line);
  if (cmd === "hello") {
    return out({ id, ok: true, result: { protocol: Number(process.env.FAKE_PROTOCOL ?? 13), engine: "0.9.0", maxPixels: 102000000 } });
  }
  if (cmd === "export" && args.part) return exportPhoto(id, args);
  if (cmd === "forgetRaw") return out({ id, ok: true, result: {} });
  if (args.crash) process.exit(1);
  const reply = args.fail
    ? { id, ok: false, code: args.fail.code, message: args.fail.message }
    : { id, ok: true, result: { echo: args.echo ?? null, pid: process.pid, ...answerOf(cmd, args) } };
  const send = () => {
    if (args.noise) {
      process.stdout.write('null\nnot json\n"text"\n');
      out({ id: "stale", ok: true, result: { echo: "wrong" } });
    }
    if (args.split) {
      const text = JSON.stringify(reply) + "\n";
      const half = Math.floor(text.length / 2);
      process.stdout.write(text.slice(0, half));
      setTimeout(() => process.stdout.write(text.slice(half)), 20);
    } else out(reply);
  };
  if (args.sleep || args.hold) after(args, send);
  else send();
});
