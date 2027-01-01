import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CloudClient, type Sleep } from "../src/main/cloud/cloud-client.ts";
import { CloudFiles } from "../src/main/cloud/cloud-files.ts";
import { RetouchError } from "../src/main/errors.ts";
import type { ExportRow } from "../src/main/library.ts";
import { ServerClient } from "../src/main/licence/server.ts";
import { premiumPreviewFolder, premiumPreviewOf } from "../src/main/premium-preview.ts";
import { PremiumStart } from "../src/main/premium-start.ts";
import type { Question } from "../src/main/questions.ts";
import { parseRetouch } from "../src/shared/retouch.ts";
import { OPEN_GATE, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";
import { FakeCloud } from "./fake-cloud-server.mjs";
import { cameraJpeg, plainJpeg, PRIVATE } from "./photo-files.ts";

const HEAL = parseRetouch({ v: 2, heal: { on: true, amount: 100, sensitivity: 50, evenTone: 0, hand: [] } });
const CHARGED = "This photo was already being processed, so it is charged. Press Retry to get the result.";
const LOST = "The connection was lost while this photo was sent. Try again.";
const PRICE_CHANGED = "The price changed. Check the export box and start again.";
/** What the panel says instead of those two: it has neither Retry nor an Export box. */
const PANEL_CHARGED = "It was too late to cancel this photo. Press Process Premium to get the result. A paid photo is not charged again.";
const PANEL_PRICE_CHANGED = "The price changed. Press Process Premium to see the new price.";
/** Two accounts by their ids, as a licence names them. The first is signed in at the start. */
const [A, B] = ["11111111-1111-4111-8111-111111111111", "99999999-9999-4999-8999-999999999999"];

type PremiumWorld = QueueWorld & {
  cloud: FakeCloud;
  client: CloudClient;
  /** While `held` a wait never ends by itself, so a job that was asked for is not asked for again. */
  time: { held: boolean; sleeps: number };
  /** The questions that were asked. */
  questions: Question[];
  /** What the customer says to the next ones, and what happens while a question stands. */
  customer: { says: boolean; meanwhile: () => unknown };
  /** Why Premium may not be used now, or null. */
  server: { refuses: RetouchError | null };
  signIn: (accountId: string) => void;
  /** A photo with a tool on. Returns its id. */
  healed: (name: string) => string;
  /** Presses Process Premium for the photo, and waits until nothing runs any more. */
  press: (photoId: string) => Promise<boolean>;
  /** The same without that wait. */
  start: (photoId: string) => Promise<boolean>;
  /** The photo's Premium rows, oldest first. */
  rows: (photoId: string) => ExportRow[];
  view: (photoId: string) => ReturnType<typeof premiumPreviewOf>;
};

/** The button's logic on a real queue and library, with the stand-in server. */
function premiumWorld(run: (w: PremiumWorld) => Promise<void>) {
  return async () => {
    const cloud = await new FakeCloud().start();
    const time = { held: false, sleeps: 0 };
    const sleep: Sleep = async (_ms, signal) => {
      time.sleeps += 1;
      do {
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (signal?.aborted) throw new Error("aborted");
      } while (time.held);
    };
    const account = { sessionKey: "session-1", accountId: A!, licensed: true };
    const client = new CloudClient({ server: new ServerClient({ origin: cloud.origin, appVersion: "1.0.0" }), account, sleep });
    const questions: Question[] = [];
    const customer: PremiumWorld["customer"] = { says: true, meanwhile: () => undefined };
    const server: PremiumWorld["server"] = { refuses: null };
    try {
      await queueWorld(async (w) => {
        await w.exporter.recover(); // as the app starts
        w.library.setSessionEngine(w.sessionId, "retouch4me");
        const cacheDir = join(w.dir, "cache");
        const premium = new PremiumStart({
          library: w.library, exporter: w.exporter, cloud: client, licence: account, cacheDir,
          engineChoice: { requireAllowed: async () => { if (server.refuses) throw server.refuses; } },
          capabilities: { get: async () => ({ plan: "pro", cloud: { allowed: true, reason: null, simulated: false }, pricing: null, fresh: true }) },
          agrees: async (question) => {
            questions.push(question);
            await customer.meanwhile();
            return customer.says;
          },
        });
        const start = (photoId: string) => premium.start(photoId);
        await run({
          ...w, cloud, client, time, questions, customer, server, start,
          signIn: (accountId) => {
            Object.assign(account, { accountId, sessionKey: accountId === A ? "session-1" : "session-2" });
            w.exporter.accountChanged();
          },
          healed: (name) => {
            const id = w.photo(name);
            writeFileSync(w.library.photo(id)!.path, plainJpeg(name));
            w.library.setRetouch(id, HEAL);
            return id;
          },
          press: async (photoId) => {
            const started = await start(photoId);
            await w.exporter.idle();
            return started;
          },
          rows: (photoId) => w.library.exports(w.sessionId).filter((row) => row.photoId === photoId).reverse(),
          view: (photoId) => premiumPreviewOf(w.library, w.library.photo(photoId)!, account.accountId, cacheDir),
        });
      }, 1, { cloud: { client, sleep }, licence: OPEN_GATE })();
    } finally {
      await cloud.stop();
    }
  };
}

const jobs = (w: PremiumWorld) => [...w.cloud.jobs.values()];
/** How often the customer was asked, and how many jobs the server has made: each job that gives a result is charged once. */
const paid = (w: PremiumWorld) => ({ questions: w.questions.length, jobs: w.cloud.jobs.size });
/** How each job stands on the server, oldest first: only a completed one is charged. */
const ends = (w: PremiumWorld) => jobs(w).map((job) => job.view.status);
const keys = (w: PremiumWorld) => w.cloud.requests.filter((r) => r.route === "submit").map((r) => r.key);
const says = (message: string) => (error: unknown) => error instanceof RetouchError && error.message === message;
/** What the panel shows of the photo: its newest row's status, and the message. */
const last = (w: PremiumWorld, id: string) => [w.view(id)?.status, w.view(id)?.message];

/** A photo whose job finished, and whose result could not be fetched. */
async function lostDownload(w: PremiumWorld, name = "A.jpg") {
  const id = w.healed(name);
  w.cloud.script("download", "short", "short", "short");
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), jobs(w).at(-1)!.view.status], [["failed", LOST], "completed"]);
  return id;
}

/** A photo whose submit got no answer. `lose`: the server made the job; `drop`: it did not. */
async function lostSubmit(w: PremiumWorld, answer: "lose" | "drop", name = "A.jpg") {
  const id = w.healed(name);
  w.cloud.script("submit", answer, answer, answer);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), w.rows(id)[0]!.remote!.jobId], [["failed", LOST], null]);
  return id;
}

/** A photo whose job the server says has failed. */
async function failedJob(w: PremiumWorld, name = "A.jpg") {
  const { finish } = w.cloud;
  w.cloud.finish = () => ({ status: "failed", failureMessage: "This photo could not be processed." });
  const id = w.healed(name);
  await w.press(id);
  assert.deepEqual(last(w, id), ["failed", "This photo could not be processed."]);
  w.cloud.finish = finish;
  return id;
}

/** A photo that was cancelled, and whose cancel did not reach the server: its job still stands in the queue there. */
async function lostCancel(w: PremiumWorld, name = "A.jpg") {
  const id = w.healed(name);
  w.cloud.begins = false;
  const polls = w.cloud.count("job");
  await w.start(id);
  await until(() => w.cloud.count("job") > polls);
  w.cloud.script("cancel", "drop", "drop", "drop");
  await w.exporter.cancel(w.rows(id)[0]!.id);
  await w.exporter.idle();
  assert.deepEqual([last(w, id), w.rows(id)[0]!.remote!.cancel, ends(w)], [["stopped", "Cancelled."], "pending", ["queued"]]);
  return id;
}

// ---------------------------------------------------------------- the first try

test("the first press asks with the price, and makes one job", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w)], [["done", null], { questions: 1, jobs: 1 }]);
  assert.match(w.questions[0]!.detail!, /^2 Premium credits will be deducted/);
  // Ready: there is nothing to do.
  assert.equal(await w.press(id), false);
  assert.deepEqual(paid(w), { questions: 1, jobs: 1 });
}));

test("the photo is sent without the camera's data and the place", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  writeFileSync(w.library.photo(id)!.path, cameraJpeg(6));
  assert.equal(await w.press(id), true);
  assert.deepEqual(last(w, id), ["done", null]);
  const [sent] = w.cloud.images.values();
  assert.equal(sent!.name, "A.jpg");
  for (const text of PRIVATE) assert.equal(sent!.bytes.includes(text), false, text);
}));

test("a No starts nothing", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.customer.says = false;
  assert.equal(await w.press(id), false);
  assert.deepEqual([w.rows(id), paid(w)], [[], { questions: 1, jobs: 0 }]);
}));

test("a photo with no tool on, a refusal and too few credits are said, and nothing is asked", premiumWorld(async (w) => {
  await assert.rejects(w.start(w.photo("plain.jpg")), says("Turn on at least one Premium tool for this photo."));
  const id = w.healed("A.jpg");
  w.server.refuses = new RetouchError("cloud_not_allowed", "Retouch4me Cloud is part of Pro.");
  await assert.rejects(w.start(id), says("Retouch4me Cloud is part of Pro."));
  w.server.refuses = null;
  w.cloud.enough = false;
  await assert.rejects(w.start(id), says("You do not have enough credits for this Premium result."));
  assert.deepEqual([w.rows(id), paid(w)], [[], { questions: 0, jobs: 0 }]);
}));

test("two quick presses ask once and make one job, on the first try and on a later one", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  assert.deepEqual(await Promise.all([w.press(id), w.press(id)]), [true, false]);
  assert.deepEqual(paid(w), { questions: 1, jobs: 1 });

  const other = await failedJob(w, "B.jpg");
  assert.deepEqual(await Promise.all([w.press(other), w.press(other)]), [true, false]);
  assert.deepEqual([last(w, other), paid(w)], [["done", null], { questions: 3, jobs: 3 }]);
}));

test("what waits or works is left alone", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.time.held = true;
  assert.equal(await w.start(id), true);
  await until(() => w.time.sleeps === 1);
  assert.equal(await w.start(id), false);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual([last(w, id), paid(w)], [["done", null], { questions: 1, jobs: 1 }]);
}));

// ---------------------------------------------------------------- the server has a job that may still give the result

test("a photo cancelled too late is not charged again: the same job is taken up, without a question", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.cloud.polls = 1000;
  await w.start(id);
  await until(() => jobs(w)[0]?.view.status === "processing");
  await w.exporter.cancel(w.rows(id)[0]!.id);
  await w.exporter.idle();
  assert.deepEqual([last(w, id), w.rows(id)[0]!.message], [["stopped", PANEL_CHARGED], CHARGED]);
  jobs(w)[0]!.left = 1;
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.rows(id).length], [["done", null], { questions: 1, jobs: 1 }, 1]);
  assert.equal(w.cloud.count("upload"), 1);
}));

test("a finished job whose result could not be fetched is fetched again, without a question", premiumWorld(async (w) => {
  const id = await lostDownload(w);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.cloud.count("upload")], [["done", null], { questions: 1, jobs: 1 }, 1]);
}));

test("a result the full disk could not take is fetched again, also when the preview's folder is gone", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  const { keep } = CloudFiles.prototype;
  CloudFiles.prototype.keep = async () => { throw Object.assign(new Error("no space left"), { code: "ENOSPC" }); };
  try {
    await w.press(id);
  } finally {
    CloudFiles.prototype.keep = keep;
  }
  assert.equal(w.view(id)!.status, "failed");
  const folder = premiumPreviewFolder(join(w.dir, "cache"), id);
  rmSync(folder, { recursive: true });
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), existsSync(folder)], [["done", null], { questions: 1, jobs: 1 }, true]);
}));

test("a photo under review is never sent as new work, and comes when support has settled it", premiumWorld(async (w) => {
  w.cloud.finish = () => ({ status: "needs_review" });
  const id = w.healed("A.jpg");
  await w.press(id);
  for (let press = 0; press < 2; press += 1) {
    assert.equal(await w.press(id), true);
    assert.deepEqual([last(w, id), paid(w)], [["failed", "Retouch4me Cloud did not confirm this photo. Support will check it; it is not charged twice."], { questions: 1, jobs: 1 }]);
  }
  w.cloud.end(jobs(w)[0]!.view.id, { status: "completed" });
  await w.press(id);
  assert.deepEqual([last(w, id), paid(w), w.cloud.count("upload")], [["done", null], { questions: 1, jobs: 1 }, 1]);
}));

test("a job whose submit got no answer is found by its key and taken up, without a question", premiumWorld(async (w) => {
  const id = await lostSubmit(w, "lose");
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.rows(id).length], [["done", null], { questions: 1, jobs: 1 }, 1]);
  assert.deepEqual([w.cloud.count("find"), new Set(keys(w)).size, w.cloud.count("upload")], [1, 1, 1]);
}));

test("a job that was taken up without a question and then fails is not replaced by a new paid one: the next press asks", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.cloud.polls = 1000;
  await w.start(id);
  await until(() => jobs(w)[0]?.view.status === "processing");
  await w.exporter.cancel(w.rows(id)[0]!.id);
  await w.exporter.idle();
  // Its row waits while the queue is paused, and in that time the job fails.
  w.exporter.pause();
  assert.equal(await w.start(id), true);
  assert.deepEqual([statuses(w.rows(id)), paid(w)], [["waiting"], { questions: 1, jobs: 1 }]);
  w.cloud.end(jobs(w)[0]!.view.id, { status: "failed", failureMessage: "This photo could not be processed." });
  w.cloud.polls = 0;
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([last(w, id), paid(w), ends(w)], [["failed", "This photo could not be processed."], { questions: 1, jobs: 1 }, ["failed"]]);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), ends(w), w.rows(id).length], [["done", null], { questions: 2, jobs: 2 }, ["failed", "completed"], 1]);
}));

test("that also holds for a row on which Retry in the export queue was pressed before", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.cloud.polls = 1000;
  await w.start(id);
  await until(() => jobs(w)[0]?.view.status === "processing");
  const { id: row } = w.rows(id)[0]!;
  await w.exporter.cancel(row);
  await w.exporter.idle();
  w.cloud.script("job", "drop", "drop", "drop");
  await w.exporter.retry(row);
  await w.exporter.idle();
  assert.deepEqual([last(w, id), w.rows(id)[0]!.remote!.retry], [["failed", LOST], true]);
  w.exporter.pause();
  assert.equal(await w.start(id), true);
  w.cloud.end(jobs(w)[0]!.view.id, { status: "failed", failureMessage: "This photo could not be processed." });
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([last(w, id), paid(w)], [["failed", "This photo could not be processed."], { questions: 1, jobs: 1 }]);
}));

test("Retry in the export queue still makes a new job of one that failed", premiumWorld(async (w) => {
  const id = await failedJob(w);
  await w.exporter.retry(w.rows(id)[0]!.id);
  await w.exporter.idle();
  assert.deepEqual([last(w, id), paid(w), ends(w)], [["done", null], { questions: 1, jobs: 2 }, ["failed", "completed"]]);
}));

test("the panel names Process Premium also for a job the server cancelled and for one another account stopped", premiumWorld(async (w) => {
  const { finish } = w.cloud;
  w.cloud.finish = () => ({ status: "cancelled" });
  const id = w.healed("A.jpg");
  await w.press(id);
  assert.deepEqual([last(w, id), w.rows(id)[0]!.message],
    [["failed", "This photo was cancelled in Retouch4me Cloud. Press Process Premium to start over."], "This photo was cancelled in Retouch4me Cloud. Export it again to start over."]);
  w.cloud.finish = finish;

  const other = w.healed("B.jpg");
  w.exporter.pause();
  await w.start(other);
  w.signIn(B!);
  w.exporter.resume();
  await w.exporter.idle();
  w.signIn(A!);
  assert.deepEqual([last(w, other), w.rows(other)[0]!.message],
    [["failed", "This photo was stopped when another account signed in. Press Process Premium to go on."], "This photo was started with another account. Sign in with that account, then press Retry."]);
}));

// ---------------------------------------------------------------- nothing of the last try can be charged

test("a job that failed or was cancelled costs nothing: the price is asked again and a new one is made, on the same row", premiumWorld(async (w) => {
  const id = await failedJob(w);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), statuses(w.rows(id)), w.cloud.count("upload")], [["done", null], { questions: 2, jobs: 2 }, ["done"], 1]);

  const other = w.healed("B.jpg");
  w.time.held = true;
  const { sleeps } = w.time;
  await w.start(other);
  await until(() => w.time.sleeps > sleeps);
  await w.exporter.cancel(w.rows(other)[0]!.id);
  await w.exporter.idle();
  assert.deepEqual([last(w, other), jobs(w)[2]!.view.status], [["stopped", "Cancelled."], "cancelled"]);
  w.time.held = false;
  assert.equal(await w.press(other), true);
  assert.deepEqual([last(w, other), paid(w), w.rows(other).length], [["done", null], { questions: 4, jobs: 4 }, 1]);
  // A No leaves everything as it is.
  const third = await failedJob(w, "C.jpg");
  w.customer.says = false;
  assert.equal(await w.press(third), false);
  assert.deepEqual([statuses(w.rows(third)), w.cloud.jobs.size], [["failed"], 5]);
}));

test("a photo that fails again and again has one row in the queue, so nothing can be paid beside it", premiumWorld(async (w) => {
  const id = await failedJob(w);
  const { finish } = w.cloud;
  w.cloud.finish = () => ({ status: "failed", failureMessage: "It failed again." });
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), statuses(w.rows(id)), ends(w)], [["failed", "It failed again."], ["failed"], ["failed", "failed"]]);
  w.cloud.finish = finish;
  // What Retry in the queue gives is what the panel shows, and the button has nothing more to do.
  await w.exporter.retry(w.rows(id)[0]!.id);
  await w.exporter.idle();
  assert.equal(await w.press(id), false);
  assert.deepEqual([last(w, id), w.questions.length, ends(w)], [["done", null], 2, ["failed", "failed", "completed"]]);
}));

test("a job that is found by its key and has failed does not come back after a yes: a new one is made, on the same row", premiumWorld(async (w) => {
  const id = await lostSubmit(w, "lose");
  w.cloud.end(jobs(w)[0]!.view.id, { status: "failed", failureMessage: "This photo could not be processed." });
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), w.questions.length, ends(w), w.rows(id).length], [["done", null], 2, ["failed", "completed"], 1]);
}));

test("a job the server does not have any more is not asked for ever: the next press asks with the price", premiumWorld(async (w) => {
  const id = await lostDownload(w);
  w.cloud.jobs.clear();
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), statuses(w.rows(id))], [["done", null], { questions: 2, jobs: 1 }, ["failed", "done"]]);
}));

test("a submit that made no job is tried again on the same row and key after a yes, so there can never be two", premiumWorld(async (w) => {
  const id = await lostSubmit(w, "drop");
  assert.equal(w.cloud.jobs.size, 0);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.rows(id).length], [["done", null], { questions: 2, jobs: 1 }, 1]);
  assert.deepEqual([w.cloud.count("find") > 0, new Set(keys(w)).size, w.cloud.count("upload")], [true, 1, 1]);
}));

test("with another price than the last try had, a yes starts a new export at the price that was asked", premiumWorld(async (w) => {
  const id = await lostSubmit(w, "drop");
  w.cloud.unitCredits = 3;
  assert.equal(await w.press(id), true);
  assert.match(w.questions[1]!.detail!, /^3 Premium credits will be deducted/);
  assert.deepEqual([last(w, id), paid(w), statuses(w.rows(id))], [["done", null], { questions: 2, jobs: 1 }, ["failed", "done"]]);
  assert.equal(w.rows(id)[1]!.remote!.unitCredits, 3);
}));

test("a try that never sent a job starts anew on the same row, and the server is asked for none", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.cloud.script("upload", "drop", "drop", "drop");
  await w.press(id);
  assert.deepEqual([last(w, id), paid(w)], [["failed", LOST], { questions: 1, jobs: 0 }]);
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.cloud.count("find"), w.rows(id).length], [["done", null], { questions: 2, jobs: 1 }, 0, 1]);
}));

test("a price that changed right after the yes does not hold the photo for ever", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.customer.meanwhile = () => { w.cloud.unitCredits = 3; };
  await w.press(id);
  assert.deepEqual([last(w, id), w.rows(id)[0]!.message, paid(w)], [["failed", PANEL_PRICE_CHANGED], PRICE_CHANGED, { questions: 1, jobs: 0 }]);
  await w.press(id);
  assert.match(w.questions[1]!.detail!, /^3 Premium credits will be deducted/);
  assert.deepEqual([last(w, id), paid(w)], [["done", null], { questions: 2, jobs: 1 }]);
}));

test("no other price is taken than the one that was asked, also when the last try had none", premiumWorld(async (w) => {
  const id = w.healed("A.jpg");
  w.cloud.script("upload", "drop", "drop", "drop");
  await w.press(id);
  const [row] = w.rows(id);
  w.library.updateExport(row!.id, { remote: { ...row!.remote, quoteId: null, unitCredits: null } });
  const tried = await failedJob(w, "B.jpg");
  for (const photoId of [id, tried]) {
    w.cloud.unitCredits = 2;
    w.customer.meanwhile = () => { w.cloud.unitCredits = 3; };
    await w.press(photoId);
    assert.match(w.questions.at(-1)!.detail!, /^2 Premium credits will be deducted/);
    assert.deepEqual([last(w, photoId), ends(w)], [["failed", PANEL_PRICE_CHANGED], ["failed"]]);
  }
}));

// ---------------------------------------------------------------- cancelled while the server could not be reached

test("a photo whose cancel was lost is asked for with the price, and a No costs nothing", premiumWorld(async (w) => {
  const id = await lostCancel(w);
  Object.assign(w.customer, { says: false, meanwhile: () => { w.cloud.begins = true; } });
  assert.equal(await w.start(id), false);
  assert.deepEqual([last(w, id), paid(w), ends(w), w.rows(id).length], [["stopped", "Cancelled."], { questions: 2, jobs: 1 }, ["cancelled"], 1]);
}));

test("a photo whose cancel was lost is paid once after a yes: on its own row at the same price, on a new one at another", premiumWorld(async (w) => {
  const id = await lostCancel(w);
  // The credits that job holds are free again before the price is asked: they may be the last ones.
  Object.defineProperty(w.cloud, "enough", { get: () => !ends(w).includes("queued") });
  const begin = () => { w.cloud.begins = true; };
  w.customer.meanwhile = begin;
  assert.deepEqual([await w.start(id), w.questions.length], [true, 2]);
  await w.exporter.idle();
  assert.deepEqual([last(w, id), ends(w), w.rows(id).length], [["done", null], ["cancelled", "completed"], 1]);
  assert.equal(w.cloud.count("upload"), 1);

  w.cloud.jobs.clear();
  w.customer.meanwhile = () => undefined;
  const other = await lostCancel(w, "B.jpg");
  w.customer.meanwhile = begin;
  w.cloud.unitCredits = 3;
  assert.deepEqual([await w.start(other), w.questions.length], [true, 4]);
  await w.exporter.idle();
  assert.match(w.questions[3]!.detail!, /^3 Premium credits will be deducted/);
  assert.deepEqual([last(w, other), ends(w), statuses(w.rows(other))], [["done", null], ["cancelled", "completed"], ["stopped", "done"]]);
}));

test("a job that has begun, also right before the lost cancel is sent again, is taken up without a question", premiumWorld(async (w) => {
  const id = await lostCancel(w);
  w.cloud.begins = true;
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), ends(w), w.rows(id).length], [["done", null], { questions: 1, jobs: 1 }, ["completed"], 1]);

  w.cloud.jobs.clear();
  const other = await lostCancel(w, "B.jpg");
  const asked = w.cloud.count("cancel");
  let looks = 0;
  Object.defineProperty(w.cloud, "begins", { get: () => (looks += 1) > 1 });
  w.cloud.script("cancel", w.cloud.refusal(409, "job_running", "This edit is already being processed."));
  assert.equal(await w.press(other), true);
  assert.equal(w.cloud.count("cancel"), asked + 1);
  assert.deepEqual([last(w, other), w.questions.length, ends(w), w.rows(other).length], [["done", null], 2, ["completed"], 1]);
}));

test("when the lost cancel can't be sent either that is said, and nothing is asked or started", premiumWorld(async (w) => {
  const id = await lostCancel(w);
  w.cloud.script("cancel", "drop");
  await assert.rejects(w.start(id), says("The server can’t be reached."));
  assert.deepEqual([last(w, id), w.rows(id)[0]!.remote!.cancel, paid(w), ends(w)], [["stopped", "Cancelled."], "pending", { questions: 1, jobs: 1 }, ["queued"]]);
}));

// ---------------------------------------------------------------- the server cannot be asked

test("when the last job cannot be looked up that is said, and no new one is made", premiumWorld(async (w) => {
  const byId = await lostDownload(w, "A.jpg");
  const byKey = await lostSubmit(w, "drop", "B.jpg");
  const before = [paid(w), w.rows(byId), w.rows(byKey)];
  for (const [id, route] of [[byId, "job"], [byKey, "find"]] as const) {
    w.cloud.script(route, "drop");
    await assert.rejects(w.press(id), says("The server can’t be reached."));
    w.cloud.script(route, w.cloud.refusal(500, "request_failed", "The request could not be completed."));
    await assert.rejects(w.press(id), says("The request could not be completed."));
    // A 404 that is not our server's own says nothing of the job.
    w.cloud.script(route, { status: 404, body: {}, headers: {} });
    await assert.rejects(w.press(id), says("The server couldn’t answer. Try again later."));
  }
  assert.deepEqual([paid(w), w.rows(byId), w.rows(byKey)], before);
  // The server is back: the next press goes on.
  await w.press(byId);
  assert.deepEqual([last(w, byId), paid(w)], [["done", null], { questions: 2, jobs: 1 }]);
}));

test("a server that goes away while the question stands makes no new job of a photo that had one", premiumWorld(async (w) => {
  const id = await failedJob(w);
  w.customer.meanwhile = () => { w.cloud.down = true; };
  await assert.rejects(w.press(id), says("The server can’t be reached."));
  assert.deepEqual([statuses(w.rows(id)), paid(w)], [["failed"], { questions: 2, jobs: 1 }]);
}));

// ---------------------------------------------------------------- what changes while the question stands

test("Retry in the export queue while the question stands: a yes makes no job beside that one", premiumWorld(async (w) => {
  const id = await failedJob(w);
  w.customer.meanwhile = async () => {
    await w.exporter.retry(w.rows(id)[0]!.id);
    await w.exporter.idle();
  };
  assert.equal(await w.press(id), false);
  assert.deepEqual([last(w, id), w.rows(id).length, paid(w)], [["done", null], 1, { questions: 2, jobs: 2 }]);
}));

test("a submit that reaches the server late is found before anything is paid, also when the price has changed", premiumWorld(async (w) => {
  const id = await lostSubmit(w, "drop");
  const [row] = w.rows(id);
  w.cloud.unitCredits = 3;
  w.customer.meanwhile = async () => {
    const { key, imageId, quoteId } = row!.remote as { key: string; imageId: string; quoteId: string };
    await w.client.forAccount(A!).submit(key, imageId, quoteId, { v: 1, engine: "retouch4me", tools: [{ id: "heal", amount: 100 }] });
  };
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), w.rows(id).length, paid(w)], [["done", null], 1, { questions: 2, jobs: 1 }]);
}));

test("a change of the tools or the account while the question stands starts nothing", premiumWorld(async (w) => {
  const id = await failedJob(w);
  w.customer.meanwhile = () => { w.library.setRetouch(id, parseRetouch({ v: 2, heal: { on: true, amount: 50, sensitivity: 50, evenTone: 0, hand: [] } })); };
  assert.equal(await w.press(id), false);
  w.library.setRetouch(id, HEAL);
  w.customer.meanwhile = () => w.signIn(B!);
  assert.equal(await w.press(id), false);
  assert.deepEqual([statuses(w.rows(id)), w.cloud.jobs.size], [["failed"], 1]);
}));

test("another account's try is not touched: this one is asked with the price, for a job of its own", premiumWorld(async (w) => {
  const id = await lostDownload(w);
  const [before] = w.rows(id);
  w.signIn(B!);
  w.cloud.requests.length = 0;
  assert.equal(await w.press(id), true);
  assert.deepEqual([last(w, id), paid(w), w.cloud.routes()[0]], [["done", null], { questions: 2, jobs: 2 }, "quote"]);
  assert.ok(w.cloud.requests.every((request) => request.auth === "AppSession session-2"));
  assert.deepEqual([w.rows(id)[0], w.rows(id)[1]!.remote!.account], [before, B]);
  // Back with the first account its own finished job is there.
  w.signIn(A!);
  await w.press(id);
  assert.deepEqual([last(w, id), paid(w)], [["done", null], { questions: 2, jobs: 2 }]);
}));
