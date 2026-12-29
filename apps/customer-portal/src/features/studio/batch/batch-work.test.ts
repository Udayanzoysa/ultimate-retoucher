import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import { guarded } from "../key-store.ts";
import { nextStep } from "./batch-next.ts";
import { atRest, newWork, runBatch } from "./batch-run.ts";
import { chosenCount, closeWork, dropWork, forgetFinished, forgetChosen, handOver, rememberChosen, startWork, workFor, workOf } from "./batch-work.ts";
import { batchProgress, batchState } from "./batch-words.ts";
import { summary } from "./fixtures/summary.ts";

const photo = (name: string) => ({ name, size: 1, lastModified: 1 }) as File;

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}

test("the chosen files wait for the page of their batch", () => {
  handOver("b1", [photo("a.jpg"), photo("b.jpg")]);
  assert.equal(workOf("b1")?.files.size, 2);
  assert.equal(workOf("b2"), undefined);
  handOver("b1", [photo("c.jpg")]);
  assert.equal(workOf("b1")?.files.size, 3, "more photos join what is still to do");
  dropWork("b1");
  assert.equal(workOf("b1"), undefined);
});

test("how many photos were chosen is known after a reload", () => {
  const storage = memory();
  assert.equal(chosenCount(storage, "b1"), 0);
  rememberChosen(storage, "b1", 1_000);
  assert.equal(chosenCount(storage, "b1"), 1_000);
  assert.equal(chosenCount(storage, "b2"), 0);
  rememberChosen(storage, "b1", 400);
  assert.equal(chosenCount(storage, "b1"), 1_000, "picking only the missing files does not make the batch smaller");
  forgetChosen(storage, "b1");
  assert.equal(chosenCount(storage, "b1"), 0);
});

test("a browser that keeps nothing still hands the files over, and the count is known until the tab closes", () => {
  const refuse = () => { throw new DOMException("full", "QuotaExceededError"); };
  const full = guarded(() => ({ getItem: () => null, setItem: refuse, removeItem: refuse }));
  const blocked = guarded(() => { throw new DOMException("blocked", "SecurityError"); });
  for (const [id, storage] of [["full", full], ["blocked", blocked]] as const) {
    assert.equal(chosenCount(storage, id), 0);
    startWork(storage, id, [photo("a.jpg"), photo("b.jpg")]);
    assert.equal(workOf(id)?.files.size, 2);
    assert.equal(chosenCount(storage, id), 2);
    dropWork(id);
    forgetChosen(storage, id);
    assert.equal(chosenCount(storage, id), 0);
  }
});

test("the files are with their batch before anything is stored", () => {
  assert.throws(() => startWork({ ...memory(), setItem: () => { throw new Error("full"); } }, "order", [photo("a.jpg")]));
  assert.equal(workOf("order")?.files.size, 1);
  dropWork("order");
});

test("once nothing more can come, only the list of refused photos is kept", () => {
  const storage = memory();
  const work = startWork(storage, "b3", [photo("a.jpg")]);
  work.files.clear();
  work.refused.set("id-a", { file: photo("a.jpg"), code: "not_original", message: "Not an original." });
  closeWork(storage, "b3", 0);
  assert.equal(chosenCount(storage, "b3"), 0, "a reload asks for no file");
  assert.equal(workOf("b3"), work);
  work.refused.clear();
  closeWork(storage, "b3", 1);
  assert.equal(chosenCount(storage, "b3"), 0);
  assert.equal(workOf("b3"), undefined);
});

test("a refused photo that is picked again is no longer listed as refused", () => {
  const work = handOver("b4", []);
  work.refused.set("id-a", { file: photo("a.jpg"), code: "not_original", message: "Not an original." });
  work.refused.set("id-b", { file: photo("b.jpg"), code: "not_original", message: "Not an original." });
  handOver("b4", [photo("a.jpg")]);
  assert.deepEqual([...work.refused.keys()], ["id-b"]);
  dropWork("b4");
});

test("a cancelled batch has nothing left to upload", () => {
  const storage = memory();
  const work = startWork(storage, "b5", [photo("a.jpg")]);
  assert.equal(workFor(storage, "b5", false), work);
  assert.equal(workFor(storage, "b5", true), undefined);
  assert.equal(workOf("b5"), undefined);
  assert.equal(chosenCount(storage, "b5"), 0);
});

/** A server that knows a picture by the first letter of its name, as the real one knows it by its content. */
function server(refused: string[] = []) {
  const jobs = new Map<string, string>();
  let uploads = 0;
  return {
    total: () => jobs.size,
    async run(work: ReturnType<typeof handOver>) {
      await runBatch(work, {
        upload: async (file) => `${file.name[0]}-${uploads += 1}`,
        add: async (ids) => ids.map((imageId) => {
          const picture = imageId[0];
          if (refused.includes(picture)) return { imageId, status: "refused", jobId: null, code: "not_original", message: "No." };
          const known = jobs.get(picture);
          jobs.set(picture, known ?? `job-${picture}`);
          return { imageId, status: known ? "existing" : "created", jobId: `job-${picture}` };
        }),
        wait: async () => {}, onChange: () => {}, signal: new AbortController().signal,
      });
    },
  };
}

test("two identical pictures and a final refusal leave nothing to pick", async () => {
  const storage = memory();
  const { run, total } = server(["r"]);
  const work = startWork(storage, "b6", [photo("a.jpg"), photo("a copy.jpg"), photo("r.jpg")]);
  await run(work);
  closeWork(storage, "b6", total());
  assert.equal(chosenCount(storage, "b6"), 0, "one photo in the batch, one copy of it and one refused: nothing can still come");
  assert.equal(workOf("b6")?.refused.size, 1, "the refused photo stays listed");

  startWork(storage, "b6", [photo("r.jpg")]);
  await run(work);
  closeWork(storage, "b6", total());
  assert.equal(chosenCount(storage, "b6"), 0, "picking the refused photo again changes nothing");
  assert.equal(workOf("b6")?.refused.size, 1);
  dropWork("b6");
});

test("a finished batch leaves no entry behind", () => {
  const storage = memory();
  // The tab was closed just after the last photo was added, so only the count is left.
  rememberChosen(storage, "done", 3);
  forgetFinished(storage, "done", summary({ completed: 2, queued: 1 }));
  assert.equal(chosenCount(storage, "done"), 3, "photos still run");
  forgetFinished(storage, "done", summary({ completed: 2 }));
  assert.equal(chosenCount(storage, "done"), 3, "one chosen photo is missing");
  forgetFinished(storage, "done", summary({ completed: 2, failed: 1 }));
  assert.equal(chosenCount(storage, "done"), 0);
});

test("after a reload a batch with a refused photo is finished", async () => {
  for (const where of ["at upload", "while it is added"] as const) {
    const storage = memory();
    const id = `reload ${where}`;
    const jobs: string[] = [];
    const work = startWork(storage, id, [photo("a.jpg"), photo("b.jpg"), photo("r.jpg")]);
    await runBatch(work, {
      upload: async (file) => {
        if (where === "at upload" && file.name === "r.jpg") throw new ApiError(413, "too_large", "Too large.");
        return file.name;
      },
      add: async (ids) => ids.map((imageId) => {
        if (imageId === "r.jpg") return { imageId, status: "refused", jobId: null, code: "not_original", message: "No." };
        jobs.push(imageId);
        return { imageId, status: "created", jobId: `job-${imageId}` };
      }),
      wait: async () => {}, onChange: () => {}, signal: new AbortController().signal,
    });
    closeWork(storage, id, jobs.length);
    // The reload: the tab's files and lists are gone, the storage is not.
    dropWork(id);
    const batch = summary({ completed: jobs.length });
    const state = atRest(newWork<File>([]));
    assert.equal(nextStep(batch, { ...state, running: false, chosen: chosenCount(storage, id) }), "none", where);
    assert.equal(batchState(batch, false), "Finished", where);
    assert.deepEqual(batchProgress(batch.counts, chosenCount(storage, id)), { ended: 2, of: 2 }, where);
  }
});

test("two identical pictures alone need nothing more", async () => {
  const storage = memory();
  const { run, total } = server();
  await run(startWork(storage, "b7", [photo("a.jpg"), photo("a copy.jpg")]));
  closeWork(storage, "b7", total());
  assert.equal(chosenCount(storage, "b7"), 0);
  assert.equal(workOf("b7"), undefined);
});

test("picking only some of the missing files keeps the chosen count", async () => {
  const storage = memory();
  const { run, total } = server();
  await run(handOver("before", [photo("a.jpg"), photo("b.jpg")]));
  dropWork("before");
  // The page was reloaded: five photos were chosen, two are in the batch, and only the count is known.
  rememberChosen(storage, "b8", 5);
  await run(startWork(storage, "b8", [photo("b.jpg"), photo("c.jpg")]));
  closeWork(storage, "b8", total());
  assert.equal(chosenCount(storage, "b8"), 5, "two are still missing");

  await run(startWork(storage, "b8", [photo("d.jpg"), photo("e.jpg")]));
  closeWork(storage, "b8", total());
  assert.equal(chosenCount(storage, "b8"), 0);
  assert.equal(workOf("b8"), undefined);
});
