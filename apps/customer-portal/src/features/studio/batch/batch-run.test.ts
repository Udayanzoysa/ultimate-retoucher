import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { AddedPhoto } from "./batch-api.ts";
import { atRest, newWork, runBatch, type RunState } from "./batch-run.ts";

type Photo = { name: string; size: number; lastModified: number };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const photos = (count: number): Photo[] => Array.from({ length: count }, (_, index) => ({ name: `${index}.jpg`, size: 1, lastModified: 1 }));
const created = (ids: string[]): AddedPhoto[] => ids.map((imageId) => ({ imageId, status: "created", jobId: `job-${imageId}` }));

function setup(overrides: Partial<Parameters<typeof runBatch<Photo>>[1]> = {}) {
  const sent: string[][] = [];
  const states: RunState[] = [];
  const leaving = new AbortController();
  return {
    sent, states, leaving,
    options: {
      upload: async (file: Photo) => { await tick(); return `id-${file.name}`; },
      add: async (ids: string[]) => { sent.push(ids); return created(ids); },
      wait: async () => {},
      onChange: (state: RunState) => { states.push(state); },
      signal: leaving.signal,
      ...overrides,
    },
  };
}

test("the first photo is added at once, then every twenty and the rest at the end", async () => {
  const { sent, states, options } = setup();
  const work = newWork(photos(50));
  await runBatch(work, options);
  assert.deepEqual(sent.map((ids) => ids.length), [1, 20, 20, 9]);
  assert.equal(new Set(sent.flat()).size, 50);
  assert.deepEqual([work.files.size, work.uploaded.size], [0, 0]);
  assert.deepEqual(states.at(-1), { left: 0, toAdd: 0, here: 50, failed: [], refused: [], problem: "", closed: false, limited: false });
});

const refusing = (names: Set<string>, code: string, message: string) => async (ids: string[]) => created(ids).map((row): AddedPhoto =>
  names.has(row.imageId) ? { ...row, status: "refused", jobId: null, code, message } : row);

test("refused photos are listed with the server's reason and the others go on", async () => {
  const { states, options } = setup({ add: refusing(new Set(["id-1.jpg"]), "not_original", "This is not an original photo.") });
  const work = newWork(photos(3));
  await runBatch(work, options);
  assert.deepEqual(states.at(-1)?.refused, [{ name: "1.jpg", message: "This is not an original photo." }]);
  assert.equal(states.at(-1)?.problem, "");
  assert.deepEqual([work.files.size, work.uploaded.size], [0, 0]);
});

test("refused photos are still listed after the page is left", async () => {
  const first = setup({ add: refusing(new Set(["id-1.jpg"]), "not_original", "This is not an original photo.") });
  const work = newWork(photos(3));
  await runBatch(work, first.options);
  first.leaving.abort();
  const second = setup();
  await runBatch(work, second.options);
  const listed = [{ name: "1.jpg", message: "This is not an original photo." }];
  assert.deepEqual(atRest(work).refused, listed, "also when there is nothing left to run");
  assert.deepEqual(second.states[0]?.refused, listed);
  assert.deepEqual(second.states.at(-1)?.refused, listed);
  assert.deepEqual(second.sent, [], "a final refusal is not asked again");
});

test("a photo refused for credits stops the run with the reason", async () => {
  let uploads = 0;
  const { states, options } = setup({
    upload: async (file) => { uploads += 1; await tick(); return `id-${file.name}`; },
    add: refusing(new Set(photos(100).slice(5).map(({ name }) => `id-${name}`)), "insufficient_credits", "The balance is too low."),
  });
  const work = newWork(photos(100));
  await runBatch(work, options);
  assert.match(states.at(-1)?.problem ?? "", /not enough credits/);
  assert.ok(uploads < 40, `the rest is not uploaded for nothing (${uploads} uploads)`);
  assert.ok(work.uploaded.size > 0, "the refused photos stay uploaded");
  assert.equal(work.files.size + work.uploaded.size, 95);
  assert.equal(states.at(-1)?.refused[0]?.message, "The balance is too low.");
});

test("a refusal that holds for every photo stops the run with the server's message and keeps the photos", async () => {
  for (const [code, message] of [
    ["pro_required", "Retouch4me Cloud is part of Pro."], ["cloud_off", "Retouch4me Cloud is off."],
    ["vendor_unconfigured", "Retouch4me Cloud is not set up."],
  ]) {
    let uploads = 0;
    const { states, options } = setup({
      upload: async (file) => { uploads += 1; await tick(); return `id-${file.name}`; },
      add: refusing(new Set(photos(100).slice(5).map(({ name }) => `id-${name}`)), code, message),
    });
    const work = newWork(photos(100));
    await runBatch(work, options);
    assert.equal(states.at(-1)?.problem, message, code);
    assert.ok(uploads < 40, `the rest is not uploaded for nothing (${uploads} uploads)`);
    assert.equal(work.files.size + work.uploaded.size, 95, "files and uploaded photos are kept");
    assert.equal(states.at(-1)?.closed, false);
    assert.ok((states.at(-1)?.toAdd ?? 0) > 0, "so the page offers “Upload the rest”");

    const again = setup();
    await runBatch(work, again.options);
    assert.deepEqual([work.files.size, work.uploaded.size, work.refused.size], [0, 0, 0]);
  }
});

test("the photos this tab uploaded are counted once, also when they wait or are refused", async () => {
  const work = newWork(photos(3));
  const first = setup({ add: refusing(new Set(["id-1.jpg"]), "insufficient_credits", "The balance is too low.") });
  await runBatch(work, first.options);
  assert.equal(atRest(work).here, 3 - work.files.size);
  const second = setup({ add: refusing(new Set(["id-1.jpg"]), "not_original", "This is not an original photo.") });
  await runBatch(work, second.options);
  assert.equal(atRest(work).here, 3);
});

test("photos refused for credits are added by the next run", async () => {
  const uploads: string[] = [];
  const upload = async (file: Photo) => { uploads.push(file.name); await tick(); return `id-${file.name}`; };
  const work = newWork(photos(3));
  await runBatch(work, setup({ upload, add: refusing(new Set(["id-1.jpg", "id-2.jpg"]), "insufficient_credits", "The balance is too low.") }).options);
  const after = setup({ upload });
  await runBatch(work, after.options);
  assert.deepEqual(after.sent.flat().sort(), ["id-1.jpg", "id-2.jpg"]);
  assert.deepEqual(uploads.sort(), ["0.jpg", "1.jpg", "2.jpg"], "no file is uploaded again");
  assert.deepEqual(after.states.at(-1)?.refused, []);
  assert.equal(after.states.at(-1)?.problem, "");
});

test("still too few credits: photos already uploaded are asked for first, and no file is uploaded", async () => {
  const add = refusing(new Set(photos(50).map(({ name }) => `id-${name}`)), "insufficient_credits", "The balance is too low.");
  const work = newWork(photos(50));
  await runBatch(work, setup({ add }).options);
  let uploads = 0;
  await runBatch(work, setup({ add, upload: async (file) => { uploads += 1; return `id-${file.name}`; } }).options);
  assert.equal(uploads, 0);
});

const limited = (seconds: number | null) => new ApiError(429, "throttled", "Request was throttled.", undefined, seconds);

/** Waits that end when the test says so. */
function clock() {
  const waits: { ms: number; end: () => void }[] = [];
  return { waits, wait: (ms: number) => new Promise<void>((resolve) => { waits.push({ ms, end: resolve }); }) };
}
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await tick(); };

test("a 429 makes all uploads wait and none fails", async () => {
  const { waits, wait } = clock();
  let full = false;
  let uploads = 0;
  const { states, sent, options } = setup({
    wait,
    upload: async (file) => {
      uploads += 1;
      if (uploads === 5) full = true;
      await tick();
      if (full) throw limited(40);
      return `id-${file.name}`;
    },
  });
  const work = newWork(photos(12));
  const run = runBatch(work, options);
  await settle();
  const before = uploads;
  await settle();
  assert.equal(uploads, before, "no lane sends anything while the server asks to wait");
  assert.deepEqual(waits.map(({ ms }) => ms), [40_000], "one wait for all three");
  assert.equal(states.at(-1)?.limited, true);
  full = false;
  waits[0].end();
  await run;
  assert.equal(new Set(sent.flat()).size, 12);
  assert.deepEqual(states.at(-1)?.failed, []);
  assert.equal(states.at(-1)?.limited, false);
});

test("a 429 does not use up a try", async () => {
  const waits: number[] = [];
  const answers = [limited(null), limited(300), limited(0), new Error("lost"), limited(20), new Error("lost"), limited(20)];
  const { states, sent, options } = setup({
    wait: async (ms) => { waits.push(ms); },
    upload: async (file) => {
      const answer = answers.shift();
      if (answer) throw answer;
      return `id-${file.name}`;
    },
  });
  await runBatch(newWork(photos(1)), options);
  assert.deepEqual(waits, [15_000, 90_000, 1_000, 1_000, 20_000, 3_000, 20_000]);
  assert.deepEqual(sent, [["id-0.jpg"]]);
  assert.deepEqual(states.at(-1)?.failed, []);
});

test("a 429 on adding photos waits and then adds them", async () => {
  const waits: number[] = [];
  let calls = 0;
  const added: string[] = [];
  const { states, options } = setup({
    wait: async (ms) => { waits.push(ms); },
    add: async (ids) => {
      calls += 1;
      if (calls <= 5) throw limited(30);
      added.push(...ids);
      return created(ids);
    },
  });
  const work = newWork(photos(2));
  await runBatch(work, options);
  assert.deepEqual(waits, Array(5).fill(30_000));
  assert.equal(added.length, 2);
  assert.equal(states.at(-1)?.problem, "");
  assert.deepEqual([work.files.size, work.uploaded.size], [0, 0]);
});

test("a page that is left does not wait for the server's limit", async () => {
  const { wait } = clock();
  const { options, leaving } = setup({ wait, upload: async () => { throw limited(60); } });
  const work = newWork(photos(5));
  const run = runBatch(work, options);
  await settle();
  leaving.abort();
  await run;
  assert.equal(work.files.size, 5);
});

test("a lost sign-in stops the run and keeps every file", async () => {
  for (const error of [new ApiError(401, "request_failed", "No."), new ApiError(403, "not_authenticated", "Authentication credentials were not provided.")]) {
    let uploads = 0;
    const { states, options } = setup({
      upload: async (file) => {
        uploads += 1;
        await tick();
        if (uploads > 6) throw error;
        return `id-${file.name}`;
      },
    });
    const work = newWork(photos(40));
    await runBatch(work, options);
    assert.ok(uploads <= 9, `no file is sent again for nothing (${uploads} uploads)`);
    assert.match(states.at(-1)?.problem ?? "", /signed out/);
    assert.deepEqual(states.at(-1)?.failed, []);

    const again = setup();
    await runBatch(work, again.options);
    assert.deepEqual([work.files.size, work.uploaded.size], [0, 0], "after signing in again the rest goes on");
  }
});

test("a sign-in lost while adding stops the run and keeps the uploaded photos", async () => {
  let calls = 0;
  const { states, options } = setup({ add: async () => { calls += 1; throw new ApiError(403, "not_authenticated", "No."); } });
  const work = newWork(photos(30));
  await runBatch(work, options);
  assert.equal(calls, 1);
  assert.match(states.at(-1)?.problem ?? "", /signed out/);
  assert.equal(work.files.size + work.uploaded.size, 30);
});

test("an upload that failed stays to be done and is listed", async () => {
  const { states, options } = setup({ upload: async (file) => { if (file.name === "1.jpg") throw new Error("x"); return file.name; } });
  const work = newWork(photos(3));
  await runBatch(work, options);
  assert.deepEqual([...work.files].map((file) => file.name), ["1.jpg"]);
  assert.deepEqual(states.at(-1), {
    left: 1, toAdd: 0, here: 2, failed: [{ name: "1.jpg", message: "The photo couldn’t be uploaded." }], refused: [], problem: "", closed: false, limited: false,
  });
});

test("adding is tried three times, then the run stops and loses nothing", async () => {
  let calls = 0;
  const { states, options } = setup({ add: async () => { calls += 1; throw new ApiError(502, "request_failed", "Try later."); } });
  const work = newWork(photos(30));
  await runBatch(work, options);
  assert.equal(calls, 3);
  assert.equal(states.at(-1)?.problem, "Try later.");
  assert.equal(work.files.size + work.uploaded.size, 30);
  assert.ok(work.files.size > 0, "no more photos are uploaded for nothing");

  const again = setup();
  await runBatch(work, again.options);
  assert.equal(new Set(again.sent.flat()).size, 30, "the next run adds the uploaded photos and uploads the rest");
  assert.deepEqual([work.files.size, work.uploaded.size], [0, 0]);
});

test("a refusal of the whole batch is not tried again", async () => {
  let calls = 0;
  const { states, options } = setup({ add: async () => { calls += 1; throw new ApiError(409, "batch_cancelled", "This batch was cancelled."); } });
  await runBatch(newWork(photos(5)), options);
  assert.equal(calls, 1);
  assert.equal(states.at(-1)?.problem, "This batch was cancelled.");
});

test("a price that is no longer held says what to do", async () => {
  const { states, options } = setup({ add: async () => { throw new ApiError(409, "quote_changed", "The quote no longer fits."); } });
  await runBatch(newWork(photos(2)), options);
  assert.equal(states.at(-1)?.problem, "The price of this batch is no longer held. Start a new batch with these photos.");
  assert.equal(states.at(-1)?.closed, true);
});

test("a page that is left says nothing more, and the same work goes on when it is opened again", async () => {
  const { states, sent, options, leaving } = setup();
  const work = newWork(photos(30));
  const first = runBatch(work, options);
  await tick();
  await tick();
  leaving.abort();
  const told = states.length;
  const second = setup();
  await Promise.all([first, runBatch(work, second.options)]);
  assert.equal(states.length, told);
  assert.deepEqual([work.files.size, work.uploaded.size], [0, 0]);
  assert.equal(new Set([...sent, ...second.sent].flat()).size, 30);
});

test("a photo the server refuses at upload is not asked for again", async () => {
  for (const status of [400, 413]) {
    const uploads: string[] = [];
    const upload = async (file: Photo) => {
      uploads.push(file.name);
      await tick();
      if (file.name === "1.jpg") throw new ApiError(status, "validation_error", "This file is not a picture.");
      return `id-${file.name}`;
    };
    const { states, options } = setup({ upload });
    const work = newWork(photos(5));
    await runBatch(work, options);
    const listed = [{ name: "1.jpg", message: "This file is not a picture." }];
    assert.deepEqual(states.at(-1), { left: 0, toAdd: 0, here: 4, failed: [], refused: listed, problem: "", closed: false, limited: false });
    assert.equal(work.files.size, 0);
    const again = setup({ upload });
    await runBatch(work, again.options);
    assert.equal(uploads.length, 5, "one try for the refused photo, and no more in the next run");
    assert.deepEqual(atRest(work).refused, listed);
  }
});

test("an upload that fails for another reason stays to be done", async () => {
  const { states, options } = setup({ upload: async () => { throw new ApiError(500, "server_error", "Try later."); } });
  const work = newWork(photos(1));
  await runBatch(work, options);
  assert.deepEqual(states.at(-1)?.failed, [{ name: "0.jpg", message: "Try later." }]);
  assert.deepEqual([states.at(-1)?.left, work.files.size, work.refused.size], [1, 1, 0]);
});
