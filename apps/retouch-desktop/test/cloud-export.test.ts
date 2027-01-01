import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { CloudClient, type CloudClientOptions, type Sleep } from "../src/main/cloud/cloud-client.ts";
import { CloudFiles } from "../src/main/cloud/cloud-files.ts";
import type { Exporter, ExporterOptions } from "../src/main/exporter.ts";
import { exportState } from "../src/main/export-view.ts";
import { DeviceKey } from "../src/main/licence/device-key.ts";
import { LicenceStore } from "../src/main/licence/licence-store.ts";
import { Licence } from "../src/main/licence/licence.ts";
import { ServerClient, type ServerLike } from "../src/main/licence/server.ts";
import { NEEDS_SIGN_IN } from "../src/main/licence/words.ts";
import type { ExportRow } from "../src/main/library.ts";
import type { TemplateBody } from "../src/shared/contract.ts";
import { parseRetouch } from "../src/shared/retouch.ts";
import { OPEN_GATE, clock, jpeg, parts, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";
import { FakeCloud, type CloudRoute } from "./fake-cloud-server.mjs";
import { FakeLicenceServer, fakeBox } from "./licence-fixtures.ts";
import { cameraExif, cameraJpeg, chunk, exifSegment, onlyTurned, plainJpeg, png, PRIVATE, START } from "./photo-files.ts";

const HEAL = parseRetouch({ v: 2, heal: { on: true, amount: 100, sensitivity: 50, evenTone: 0, hand: [] } });
const HOLD = "No connection to the server. Retouch4me Cloud photos wait and go on by themselves.";
const CANCEL_WAITS = "No connection to the server. Your cancel is sent when it is back.";
const LOST = "The connection was lost while this photo was sent. Try again.";
const CHARGED = "This photo was already being processed, so it is charged. Press Retry to get the result.";
const NOT_ENOUGH = "There are not enough credits for this photo. Buy credits, then try again.";
const PRICE_CHANGED = "The price changed. Check the export box and start again.";
const OTHER_ACCOUNT = "This photo was started with another account. Sign in with that account, then press Retry.";
/** Two accounts by their ids, as a licence names them. The first is signed in at the start. */
const [A, B] = ["11111111-1111-4111-8111-111111111111", "99999999-9999-4999-8999-999999999999"];
const ONE_PHOTO: CloudRoute[] = ["quote", "upload", "submit", "job", "job", "download"];

type Time = {
  /** Every wait that was asked for, in ms. */
  sleeps: number[];
  /** While set a wait never ends by itself; else it ends at once and the clock moves on by it. */
  held: boolean;
};
type CloudWorld = QueueWorld & {
  cloud: FakeCloud; time: Time;
  /** The clock of the queue's own timers: the light question's, and the one that moves the queue on. */
  clock: ReturnType<typeof clock>;
  /** The notices that were shown, and the one that shows now. */
  notices: [string, string[]][]; shown: () => string | null;
  /** Another notice takes the place of the one that shows, or none does (it was dismissed). */
  show: (title: string | null) => void;
  /** This account signs in, or the one that is signs out (null); the queue that runs now is told. */
  signIn: (accountId: string | null) => void;
  /** The queue that runs now is told that the licence changed. */
  accountChanged: () => void;
  /** The photos the licence was asked for, and what was spent. */
  asked: string[]; spent: unknown[];
  /** Sets this photo's tools: Heal on. Returns its id. */
  healed(name: string, orders?: object): string;
  /** `price`: the credits for one photo that the Export box showed. */
  send(ids: string[], change?: Partial<TemplateBody>, price?: number): string;
  rows(batchId: string): ExportRow[];
};

/** A queue whose cloud rows go to the fake server. No wait is on a real clock. `account`: whose rows they are, instead of `signIn`. */
function cloudWorld(run: (w: CloudWorld) => Promise<void>, o: { workers?: number; most?: number; account?: CloudClientOptions["account"] } = {}) {
  return async () => {
    const cloud = await new FakeCloud().start();
    const time: Time = { sleeps: [], held: false };
    let t = 0;
    const sleep: Sleep = async (ms, signal) => {
      time.sleeps.push(ms);
      do {
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (signal?.aborted) throw new Error("aborted");
      } while (time.held);
      t += ms;
    };
    const account = { sessionKey: "session-1" as string | null, accountId: A as string | null, get licensed() { return this.accountId !== null; } };
    const client = new CloudClient({ server: new ServerClient({ origin: cloud.origin, appVersion: "0.8.0" }), account: o.account ?? account, now: () => t, sleep });
    const notices: [string, string[]][] = [];
    let shown: string | null = null;
    const timers = clock();
    const asked: string[] = [];
    const spent: unknown[] = [];
    const options: Partial<ExporterOptions> = {
      cloud: { client, most: o.most, sleep, now: timers.now }, later: timers.later,
      notify: (title, lines) => { notices.push([title, lines]); shown = title; }, unnotify: (title) => { if (shown === title) shown = null; },
      noticeShown: () => shown,
      licence: { ...OPEN_GATE, ensureForExport: async (kind) => { asked.push(kind); }, recordSpend: async (entry) => { spent.push(entry); } },
    };
    try {
      await queueWorld(async (w) => {
        let queue: Exporter = w.exporter;
        await queue.recover(); // as the app starts
        await run({
          ...w, cloud, time, clock: timers, notices, shown: () => shown, show: (title) => { shown = title; }, asked, spent,
          healed: (name, orders) => {
            const id = w.photo(name, orders);
            if (name.endsWith(".jpg")) writeFileSync(w.library.photo(id)!.path, plainJpeg(name));
            w.library.setRetouch(id, HEAL);
            return id;
          },
          send: (ids, change, price) => w.exporter.exportPhotos(ids, jpeg(change), "retouch4me", price),
          rows: (batchId) => w.library.batchExports(batchId),
          restart: () => (queue = w.restart()),
          accountChanged: () => queue.accountChanged(),
          signIn: (accountId) => {
            Object.assign(account, { accountId, sessionKey: accountId === null ? null : accountId === A ? "session-1" : "session-2" });
            queue.accountChanged();
          },
        });
      }, o.workers ?? 1, options)();
    } finally {
      await cloud.stop();
    }
  };
}

type LicensedWorld = CloudWorld & {
  licence: Licence; server: FakeLicenceServer;
  /** This account signs in, through the browser as it were; a refused activation is no error here. */
  signInAs: (accountId: string) => Promise<void>;
  /** While set, the server has done a sign-out and its answer is on its way until this resolves. */
  slowSignOut: Promise<void> | null;
  /** While set, an activation is on its way to the server until this resolves. */
  slowActivation: Promise<void> | null;
};

/** The cloud's queue with a real `Licence` that A has signed in with. Each account has a computer of its own on the server. */
function licensedWorld(run: (w: LicensedWorld) => Promise<void>, o: { most?: number } = {}) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-cloud-licence-"));
    const box = fakeBox();
    const server = new FakeLicenceServer();
    let world: LicensedWorld | null = null;
    const slow: ServerLike = {
      request: async (method, path, options) => {
        if (path === "app/licence/activate/") await world?.slowActivation;
        const answer = await server.request<never>(method, path, options);
        // The cloud's server is the same one: it knows at once whether the computer has a place.
        if (world && /activate|renew/.test(path)) world.cloud.place = path !== "app/licence/deactivate/";
        if (path === "app/licence/deactivate/") await world?.slowSignOut;
        return answer;
      },
    };
    const licence = new Licence({
      store: new LicenceStore(dir, box), box, server: slow, keys: server.keys,
      deviceKey: { load: () => DeviceKey.load(dir, box), create: () => DeviceKey.create(dir, box) },
      signIn: async (devicePublicKey) => {
        server.devicePublicKey = devicePublicKey;
        return { sessionKey: server.accountId === A ? "session-1" : "session-2", email: "a@b.test", computerId: server.computerId, computerName: "StudioPC" };
      },
      onChange: () => world?.accountChanged(),
    });
    const signInAs = async (accountId: string) => {
      Object.assign(server, { accountId, computerId: `computer-of-${accountId}` });
      await licence.signIn().catch(() => undefined);
    };
    try {
      await licence.load();
      await signInAs(A);
      await cloudWorld((w) => run(world = { ...w, licence, server, signInAs, slowSignOut: null, slowActivation: null }), { ...o, account: licence })();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  };
}

const cloudFiles = (w: CloudWorld, photoId: string) => {
  const folder = join(w.dir, "cache", photoId);
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.startsWith("cloud-")) : [];
};
const messages = (rows: ExportRow[]) => rows.map((row) => row.message);

// ---------------------------------------------------------------- one row

test("a cloud row uploads, submits once, polls, downloads and places the file", cloudWorld(async (w) => {
  const id = w.healed("A.jpg");
  const batchId = w.send([id]);
  await w.exporter.idle();
  const [row] = w.rows(batchId);
  assert.deepEqual([row!.status, row!.message, row!.engine, row!.attempts], ["done", null, "retouch4me", 1]);
  assert.equal(row!.targetPath, join(w.folder, "A_Final.jpg"));
  // The file is made by our engine from the cloud's picture, with the row's template and no tools.
  assert.ok(readFileSync(row!.targetPath!, "utf8").includes(`cloud:${readFileSync(w.library.photo(id)!.path, "utf8")}`));
  const [made, ...others] = w.noted().filter((n) => n.event === "start");
  assert.deepEqual([others.length, made!.template!.suffix, made!.retouch], [0, "_Final", undefined]);
  assert.match(basename(made!.source), /\.jpg$/); // the engine reads a photo by its extension

  assert.deepEqual(w.cloud.routes(), ONE_PHOTO);
  const quote = w.cloud.requests[0]!;
  assert.deepEqual(quote.body, { selection: { v: 1, engine: "retouch4me", tools: [{ id: "heal", amount: 100 }] }, photoCount: 1 });
  const submit = w.cloud.requests[2]!;
  assert.equal(submit.key, `export:${row!.id}`);
  assert.deepEqual(submit.body.params, { selection: quote.body.selection });
  assert.equal(w.cloud.images.get(submit.body.imageId)!.name, "A.jpg");
  assert.deepEqual([cloudFiles(w, id), parts(w.folder)], [[], []]);
}));

test("polling waits 2 seconds, then half as long again each time, 20 at most", cloudWorld(async (w) => {
  w.cloud.polls = 8;
  w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(w.time.sleeps, [2000, 3000, 4500, 6750, 10125, 15187.5, 20000, 20000, 20000]);
}));

test("a TIFF is sent as a full-size sRGB JPEG that our engine made", cloudWorld(async (w) => {
  const id = w.healed("A.tif");
  w.library.updatePhoto(id, { format: "tiff" });
  const batchId = w.send([id], { size: { mode: "long-edge", pixels: 2048 } });
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  const [sent, made] = w.noted().filter((n) => n.event === "start");
  assert.equal(sent!.source, w.library.photo(id)!.path);
  assert.ok(sent!.part.startsWith(join(w.dir, "cache", id)));
  const { fileType, quality, colourSpace, size, sharpen } = sent!.template!;
  assert.deepEqual([fileType, quality, colourSpace, size, sharpen, sent!.retouch], ["jpeg", 95, "srgb", { mode: "full" }, "none", undefined]);
  assert.deepEqual(made!.template!.size, { mode: "long-edge", pixels: 2048 });
  assert.deepEqual([...w.cloud.images.values()].map((image) => image.name), ["A.jpg", "result.jpg"]);
  assert.deepEqual(cloudFiles(w, id), []);
}));

test("no local credit is spent for a cloud row", cloudWorld(async (w) => {
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  assert.deepEqual([w.spent, w.asked], [[], []]);
}));

/** A photo with Heal on whose file has these bytes. */
function healedFile(w: CloudWorld, name: string, bytes: Buffer): string {
  const id = w.healed(name);
  writeFileSync(w.library.photo(id)!.path, bytes);
  if (name.endsWith(".png")) w.library.updatePhoto(id, { format: "png" });
  return id;
}
/** What the server was sent, without the results. */
const sentTo = (w: CloudWorld) => [...w.cloud.images.values()].filter((image) => image.type !== undefined);

test("a JPEG is sent without the camera's data and the place, and its picture is the same bytes", cloudWorld(async (w) => {
  const file = cameraJpeg(6, "picture of A");
  const id = healedFile(w, "A.JPG", file);
  const batchId = w.send([id]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  const [sent, ...others] = sentTo(w);
  assert.deepEqual([others.length, sent!.name, sent!.type], [0, "A.JPG", "image/jpeg"]);
  for (const text of PRIVATE) assert.equal(sent!.bytes.includes(text), false, text);
  assert.deepEqual(sent!.bytes, Buffer.concat([START, exifSegment(onlyTurned(6)), plainJpeg("picture of A").subarray(2)]));
  // Our engine makes only the final file, and the photo itself is as it was.
  assert.equal(w.started().length, 1);
  assert.deepEqual(readFileSync(w.library.photo(id)!.path), file);
  assert.deepEqual(cloudFiles(w, id), []);
}));

test("a PNG is sent without them too, as a PNG", cloudWorld(async (w) => {
  const data = chunk("IDAT", "picture of A");
  const id = healedFile(w, "A.png", png(chunk("eXIf", cameraExif(8)), chunk("tEXt", `Author\0${PRIVATE[2]}`), data));
  const batchId = w.send([id]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  const [sent, ...others] = sentTo(w);
  assert.deepEqual([others.length, sent!.name, sent!.type], [0, "A.png", "image/png"]);
  assert.deepEqual(sent!.bytes, png(chunk("eXIf", onlyTurned(8)), data));
  assert.deepEqual([w.started().length, cloudFiles(w, id)], [1, []]);
}));

test("a JPEG or PNG that is not understood is never sent as it is: our engine makes a JPEG of it", cloudWorld(async (w) => {
  const cut = cameraJpeg().subarray(0, cameraJpeg().indexOf("picture"));
  const ids = [healedFile(w, "A.jpeg", cut), healedFile(w, "B.png", png(chunk("SECR", PRIVATE[3])))];
  const batchId = w.send(ids);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done"]);
  assert.deepEqual(sentTo(w).map(({ name, type }) => [name, type]).sort(), [["A.jpg", "image/jpeg"], ["B.jpg", "image/jpeg"]]);
  // The stand-in engine's file starts with "out:".
  for (const { bytes } of sentTo(w)) assert.equal(bytes.subarray(0, 4).toString(), "out:");
  const made = w.noted().filter((n) => n.event === "start" && n.template!.metadata === "none");
  assert.deepEqual(made.map((n) => basename(n.source)).sort(), ["A.jpeg", "B.png"]);
  assert.deepEqual(ids.map((id) => cloudFiles(w, id)), [[], []]);
}));

test("a JPEG or PNG that is saved anew while its upload is cut off is sent as it is after the restart", cloudWorld(async (w) => {
  // The third is not understood: our engine makes a JPEG of it.
  const files = (say: string) => [
    cameraJpeg(3, `${say} picture of A`), png(chunk("tEXt", `Author\0${PRIVATE[2]}`), chunk("IDAT", `${say} picture of B`)), png(chunk("SECR", `${say} picture of C`)),
  ];
  const ids = files("old").map((bytes, i) => healedFile(w, ["A.jpg", "B.png", "C.png"][i]!, bytes));
  w.cloud.script("upload", "silent", "silent", "silent");
  const batchId = w.send(ids);
  await until(() => w.cloud.count("upload") === 3);
  const copies = w.rows(batchId).map((row, i) => [`cloud-${row.id}-sent${i === 1 ? ".png" : ".jpg"}`]);
  assert.deepEqual(ids.map((id) => cloudFiles(w, id)), copies);
  const next = await restarted(w);
  assert.deepEqual(ids.map((id) => cloudFiles(w, id)), copies); // they are still there, and are not sent
  files("new").forEach((bytes, i) => writeFileSync(w.library.photo(ids[i]!)!.path, bytes));
  next.resume();
  await next.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done", "done"]);
  const sent = Object.fromEntries(sentTo(w).map(({ name, bytes }) => [name, bytes]));
  assert.deepEqual(sent["A.jpg"], Buffer.concat([START, exifSegment(onlyTurned(3)), plainJpeg("new picture of A").subarray(2)]));
  assert.deepEqual(sent["B.png"], png(chunk("IDAT", "new picture of B")));
  assert.match(sent["C.jpg"]!.toString("latin1"), /^out:.*new picture of C/s);
  assert.deepEqual(ids.map((id) => cloudFiles(w, id)), [[], [], []]);
}, { most: 3 }));

test("a JPEG or PNG that is saved anew between two tries of its upload goes out as it is at the second", cloudWorld(async (w) => {
  // The second is not understood: our engine makes a JPEG of it.
  const files = (say: string) => [plainJpeg(`${say} picture of A`), png(chunk("SECR", `${say} picture of B`))];
  const ids = files("old").map((bytes, i) => healedFile(w, ["A.jpg", "B.png"][i]!, bytes));
  w.cloud.script("upload", "drop", "drop");
  w.time.held = true;
  const batchId = w.send(ids);
  await until(() => w.time.sleeps.length === 2);
  files("new").forEach((bytes, i) => writeFileSync(w.library.photo(ids[i]!)!.path, bytes));
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done"]);
  const last = Object.fromEntries(sentTo(w).map(({ name, bytes }) => [name, bytes.toString("latin1")]));
  assert.match(last["A.jpg"]!, /new picture of A/);
  assert.match(last["B.jpg"]!, /new picture of B/);
}, { most: 2 }));

test("the JPEG of a TIFF is made once, also when its upload is tried three times", cloudWorld(async (w) => {
  const id = healedFile(w, "A.tif", Buffer.from(JSON.stringify({ name: "A" })));
  w.library.updatePhoto(id, { format: "tiff" });
  w.cloud.script("upload", "drop", "drop");
  const batchId = w.send([id]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  assert.equal(w.noted().filter((n) => n.event === "start" && n.template!.metadata === "none").length, 1);
}));

test("while the connection is gone, a photo that our engine was still making for the cloud is not sent", cloudWorld(async (w) => {
  const go = join(w.dir, "go");
  const tiff = healedFile(w, "A.tif", Buffer.from(JSON.stringify({ name: "A", hold: go })));
  w.library.updatePhoto(tiff, { format: "tiff" });
  w.cloud.script("upload", "drop", "drop", "drop");
  const first = w.send([tiff]);
  await until(() => w.noted().some((n) => n.event === "start"));
  w.send([w.healed("B.jpg")]);
  await until(() => w.cloud.count("upload") >= 1);
  w.cloud.down = true;
  await until(() => w.notices.some(([title]) => title === HOLD));
  const before = w.cloud.count("upload");
  writeFileSync(go, "");
  await until(() => statuses(w.rows(first))[0] === "waiting");
  assert.equal(w.cloud.count("upload"), before);
}, { most: 2, workers: 2 }));

test("the server hears of a cancel that comes while the copy of a failed photo is deleted", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "failed", failureMessage: "No." });
  const { rm } = fs;
  let open = () => {};
  const gate = new Promise<void>((resolve) => { open = resolve; });
  let deletes = 0; // the first is after the upload, the second when the row has failed
  fs.rm = async (path, options) => {
    if (String(path).endsWith("-sent.jpg") && (deletes += 1) === 2) await gate;
    return rm(path, options);
  };
  try {
    const batchId = w.send([w.healed("A.jpg")]);
    const cancel = () => (w.rows(batchId)[0]!.remote as { cancel?: string }).cancel;
    await until(() => deletes === 2);
    const cancelled = w.exporter.cancelBatch(batchId);
    await until(() => cancel() === "pending");
    open();
    await cancelled;
    await w.exporter.idle();
    await until(() => cancel() === undefined);
    assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("cancel")], [["stopped"], 1]);
  } finally {
    fs.rm = rm;
  }
}));

test("a file that our engine has only half made when the app ends is never sent, also not after a Retry", cloudWorld(async (w) => {
  const go = join(w.dir, "go");
  const names = ["A.tif", "B.png"]; // the PNG is not understood
  const ids = names.map((name) => healedFile(w, name, Buffer.from(JSON.stringify({ name }))));
  w.library.updatePhoto(ids[0]!, { format: "tiff" });
  w.cloud.script("upload", ...Array(2).fill(w.cloud.invalid({ file: ["The image exceeds the allowed dimensions."] })));
  const batchId = w.send(ids);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["failed", "failed"]);

  names.forEach((name, i) => writeFileSync(w.library.photo(ids[i]!)!.path, JSON.stringify({ name, hold: go })));
  await w.exporter.retryBatch(batchId);
  const made = () => ids.map((id) => cloudFiles(w, id).map((name) => readFileSync(join(w.dir, "cache", id, name), "utf8")));
  await until(() => JSON.stringify(made()) === JSON.stringify([["half"], ["half"]]));
  const next = await restarted(w);
  assert.deepEqual(made(), [["half"], ["half"]]);
  writeFileSync(go, "");
  next.resume();
  await next.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done"]);
  const sent = Object.fromEntries(sentTo(w).map(({ name, bytes }) => [name, bytes.toString()]));
  assert.deepEqual(sent, { "A.jpg": `out:${JSON.stringify({ name: "A.tif", hold: go })}`, "B.jpg": `out:${JSON.stringify({ name: "B.png", hold: go })}` });
}, { most: 2, workers: 2 }));

test("the copy that is sent is deleted when the photo fails or is cancelled", cloudWorld(async (w) => {
  const tiff = w.healed("C.tif");
  w.library.updatePhoto(tiff, { format: "tiff" });
  const ids = [healedFile(w, "A.jpg", cameraJpeg()), healedFile(w, "B.png", png(chunk("IDAT", "picture"))), tiff];
  w.cloud.script("upload", ...Array(3).fill(w.cloud.invalid({ file: ["The image exceeds the allowed dimensions."] })));
  const failed = w.send(ids);
  await w.exporter.idle();
  assert.deepEqual(messages(w.rows(failed)), Array(3).fill("The image exceeds the allowed dimensions."));
  assert.deepEqual(ids.map((id) => cloudFiles(w, id)), [[], [], []]);
  // Retry makes them again.
  await w.exporter.retryBatch(failed);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(failed)), sentTo(w).map(({ name }) => name).sort()], [Array(3).fill("done"), ["A.jpg", "B.png", "C.jpg"]]);

  w.cloud.script("upload", "silent", "silent", "silent");
  const cancelled = w.send(ids);
  await until(() => w.cloud.count("upload") === 9);
  assert.deepEqual(ids.map((id) => cloudFiles(w, id).length), [1, 1, 1]);
  await w.exporter.cancelBatch(cancelled);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(cancelled)), ids.map((id) => cloudFiles(w, id))], [Array(3).fill("stopped"), [[], [], []]]);
}));

test("a full disk while the copy is made says so and sends nothing", cloudWorld(async (w) => {
  const id = healedFile(w, "A.jpg", cameraJpeg());
  const open = fs.open;
  fs.open = async (...args) => {
    const file = await open(...args);
    if (String(args[0]).endsWith("-sent.jpg")) file.appendFile = async () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); };
    return file;
  };
  try {
    const batchId = w.send([id]);
    await w.exporter.idle();
    assert.deepEqual(messages(w.rows(batchId)), ["The disk is full. Free some space, then try again."]);
    assert.deepEqual([w.cloud.count("upload"), cloudFiles(w, id)], [0, []]);
  } finally {
    fs.open = open;
  }
}));

test("a photo with no tool to run is exported without being sent or charged", cloudWorld(async (w) => {
  const batchId = w.send([w.photo("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  assert.deepEqual([w.cloud.requests.length, w.asked, w.spent], [0, ["develop"], []]);
}));

test("a .urxm export without a key and a folder that is gone fail before anything is sent", cloudWorld(async (w) => {
  const batchId = w.send([w.healed("A.jpg")], { fileType: "urxm", bits: 16 });
  const other = w.send([w.healed("B.jpg")], { folder: { mode: "chosen", path: join(w.dir, "gone") } });
  await w.exporter.idle();
  assert.deepEqual(statuses([...w.rows(batchId), ...w.rows(other)]), ["failed", "failed"]);
  assert.equal(w.cloud.requests.length, 0);
}));

// ---------------------------------------------------------------- how a job ends

test("a failed job fails the row and nothing runs on the local engine", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "failed", failureCode: "vendor_failed", failureMessage: "Retouch4me Cloud could not process this photo." });
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["failed", "failed"]);
  assert.deepEqual(messages(w.rows(batchId)), Array(2).fill("Retouch4me Cloud could not process this photo."));
  assert.deepEqual([w.started(), w.cloud.count("download")], [[], 0]);
}));

const keys = (w: CloudWorld) => w.cloud.requests.filter((r) => r.route === "submit").map((r) => r.key);

test("Retry after a failed job makes a new job with a new key and a new quote", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "failed" });
  const batchId = w.send([w.healed("A.jpg")], {}, 2);
  await w.exporter.idle();
  const { id } = w.rows(batchId)[0]!;
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["failed"]);
  w.cloud.finish = () => ({ status: "completed" });
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  assert.deepEqual(keys(w), [`export:${id}`, `export:${id}:r2`, `export:${id}:r3`]);
  // The photo is not sent again.
  assert.deepEqual([w.cloud.count("quote"), w.cloud.count("upload"), w.cloud.jobs.size], [3, 1, 3]);

  // A new try is held to the price too.
  w.cloud.finish = () => ({ status: "failed" });
  const other = w.send([w.healed("B.jpg")], {}, 2);
  await w.exporter.idle();
  w.cloud.unitCredits = 3;
  await w.exporter.retryBatch(other);
  await w.exporter.idle();
  assert.deepEqual([messages(w.rows(other)), w.cloud.jobs.size], [[PRICE_CHANGED], 4]);
}));

test("Retry after a cancelled job makes a new job", cloudWorld(async (w) => {
  w.time.held = true;
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.time.sleeps.length === 1);
  await w.exporter.cancelBatch(batchId);
  await w.exporter.idle();
  const [row] = w.rows(batchId);
  assert.deepEqual([row!.status, row!.message, row!.remote!.cancel, [...w.cloud.jobs.values()][0]!.view.status], ["stopped", "Cancelled.", undefined, "cancelled"]);
  w.time.held = false;
  await w.exporter.retry(row!.id);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), keys(w), w.cloud.count("upload")], [["done"], [`export:${row!.id}`, `export:${row!.id}:r2`], 1]);
}));

test("Retry makes no new job while the first is in review, running or unknown", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "needs_review" });
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  const row = () => w.rows(batchId)[0]!;
  const [job] = w.cloud.jobs.values();
  const retried = async () => {
    await w.exporter.retry(row().id);
    await w.exporter.idle();
    return [row().status, row().message];
  };
  assert.deepEqual(await retried(), ["failed", "Support will check this photo."]);
  job!.view.failureMessage = "Support is looking at it.";
  assert.deepEqual(await retried(), ["failed", "Support is looking at it."]);
  // Unknown: the server says nothing that can be used.
  w.cloud.script("job", ...Array(3).fill("drop"));
  assert.deepEqual(await retried(), ["failed", LOST]);
  w.cloud.script("job", w.cloud.refusal(500, "request_failed", "The request could not be completed."));
  assert.deepEqual(await retried(), ["failed", "The request could not be completed."]);
  // Running again: it is only asked for.
  job!.view.status = "processing";
  w.cloud.finish = () => ({ status: "completed" });
  assert.deepEqual(await retried(), ["done", null]);
  assert.deepEqual([w.cloud.count("quote"), w.cloud.count("submit"), w.cloud.jobs.size], [1, 1, 1]);
}));

test("a restart never changes the key", cloudWorld(async (w) => {
  w.cloud.script("submit", "silent");
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.cloud.count("submit") === 1);
  let next = await restarted(w);
  const { id } = w.rows(batchId)[0]!;
  // The job was made and has failed, but nobody pressed Retry: the row takes what the server says.
  w.time.held = true;
  next.resume();
  await until(() => w.cloud.jobs.size === 1 && w.time.sleeps.length === 1);
  await next.close();
  w.time.held = false;
  w.cloud.end([...w.cloud.jobs.keys()][0]!, { status: "failed" });
  next = w.restart();
  await next.recover();
  next.resume();
  await next.idle();
  assert.deepEqual([statuses(w.rows(batchId)), keys(w)], [["failed"], Array(2).fill(`export:${id}`)]);

  // Retry, and the app ends before the row runs: it is still a Retry after the restart, and only one.
  next.pause();
  await next.retry(id);
  await next.close();
  w.cloud.script("submit", "silent");
  next = w.restart();
  await next.recover();
  next.resume();
  await until(() => w.cloud.count("submit") === 3);
  await next.close();
  next = w.restart();
  await next.recover();
  next.resume();
  await next.idle();
  assert.deepEqual([statuses(w.rows(batchId)), keys(w).slice(2), w.cloud.jobs.size], [["done"], Array(2).fill(`export:${id}:r2`), 2]);
}));

test("needs_review is shown as failed with the support message", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "needs_review", failureMessage: "x" });
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  const [row] = w.rows(batchId);
  assert.deepEqual([row!.status, row!.message],
    ["failed", "Retouch4me Cloud did not confirm this photo. Support will check it; it is not charged twice."]);
  // Once support has settled it, Retry brings the result.
  w.cloud.end([...w.cloud.jobs.keys()][0]!, { status: "completed" });
  await w.exporter.retry(row!.id);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [["done"], 1]);
}));

test("a job that ended without words still says why the row failed", cloudWorld(async (w) => {
  w.cloud.finish = () => ({ status: "failed" });
  const first = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  w.cloud.finish = () => ({ status: "cancelled" });
  const second = w.send([w.healed("B.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(messages([...w.rows(first), ...w.rows(second)]),
    ["Retouch4me Cloud couldn’t finish this photo.", "This photo was cancelled in Retouch4me Cloud. Export it again to start over."]);
}));

// ---------------------------------------------------------------- restart and network

/** Ends the app in the middle and starts it again: the queue comes back paused, and Resume continues. */
async function restarted(w: CloudWorld) {
  await w.exporter.close(w.pool.close());
  w.time.held = false;
  const next = w.restart();
  await next.recover();
  return next;
}

test("a restart after the upload does not upload again", cloudWorld(async (w) => {
  w.cloud.script("submit", "silent");
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.cloud.count("submit") === 1);
  const next = await restarted(w);
  const [row] = w.rows(batchId);
  assert.deepEqual([row!.status, next.paused, typeof row!.remote!.imageId], ["waiting", true, "string"]);
  const before = w.cloud.requests.length;
  await next.idle();
  assert.equal(w.cloud.requests.length, before); // nothing starts by itself
  next.resume();
  await next.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
  assert.deepEqual([w.cloud.count("quote"), w.cloud.count("upload"), w.cloud.count("submit")], [1, 1, 2]);
}));

test("a restart after the submit asks for the same job with the same key", cloudWorld(async (w) => {
  // The server took the job, but the app ended before it heard of it.
  w.cloud.script("submit", "lose");
  w.time.held = true;
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.cloud.jobs.size === 1 && w.time.sleeps.length === 1);
  const next = await restarted(w);
  next.resume();
  await next.idle();
  const [row] = w.rows(batchId);
  assert.equal(row!.status, "done");
  assert.deepEqual(w.cloud.requests.filter((r) => r.route === "submit").map((r) => r.key), Array(2).fill(`export:${row!.id}`));
  assert.deepEqual([w.cloud.jobs.size, w.cloud.count("upload")], [1, 1]);
}));

test("a restart while the job runs only asks for the job, and one after the download asks for nothing", cloudWorld(async (w) => {
  w.time.held = true;
  const id = w.healed("A.jpg");
  const batchId = w.send([id]);
  await until(() => w.time.sleeps.length === 1);
  const next = await restarted(w);
  w.cloud.requests.length = 0;
  const row = w.rows(batchId)[0]!;
  next.resume();
  await next.idle();
  assert.deepEqual(w.cloud.routes(), ["job", "job", "download"]);
  assert.deepEqual(statuses(w.rows(batchId)), ["done"]);

  // As a crash between the download and the final file leaves it.
  const picture = join(w.dir, "cache", id, `cloud-${row.id}-result.jpg`);
  writeFileSync(picture, "kept");
  w.library.updateExport(row.id, { status: "working", targetPath: null, sha256: null, remote: { ...w.rows(batchId)[0]!.remote!, step: "place" } });
  w.cloud.requests.length = 0;
  const last = w.restart();
  await last.recover();
  last.resume();
  await last.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.requests.length], [["done"], 0]);
  assert.equal(readFileSync(w.rows(batchId)[0]!.targetPath!, "utf8"), "out:kept");
}));

/** Two cloud rows whose jobs run, and one that waits, when the connection goes. Returns their batch, once the hold is on. */
async function cutOff(w: CloudWorld) {
  w.time.held = true;
  const batchId = w.send(["A.jpg", "B.jpg", "C.jpg"].map((name) => w.healed(name)));
  await until(() => w.time.sleeps.length === 2);
  w.cloud.down = true;
  w.time.held = false;
  await w.exporter.idle();
  return batchId;
}

test("a lost connection holds only cloud rows and rows on our own engine go on", cloudWorld(async (w) => {
  const go = join(w.dir, "go");
  const local = w.exporter.exportPhotos([w.photo("a.jpg", { hold: go }), w.photo("b.jpg")], jpeg(), "local");
  await until(() => w.started().length === 1);
  setTimeout(() => writeFileSync(go, ""), 100);
  const batchId = await cutOff(w);
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(3).fill("waiting"), Array(3).fill(null)]);
  assert.ok(w.rows(batchId).slice(0, 2).every((row) => typeof row.remote!.jobId === "string"));
  assert.deepEqual(statuses(w.rows(local)), ["done", "done"]);
  assert.deepEqual([w.exporter.paused, w.library.setting("exportPaused")], [false, null]);
  // One notice, and one light question for both rows.
  assert.deepEqual([w.notices, w.shown(), w.cloud.count("question")], [[[HOLD, []]], HOLD, 1]);

  // While it lasts no cloud row sends anything, and our engine takes new work.
  const before = w.cloud.requests.length;
  w.send([w.healed("D.jpg")]);
  const more = w.exporter.exportPhotos([w.photo("c.jpg")], jpeg(), "local");
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(more)), w.cloud.requests.length], [["done"], before]);
}, { most: 2 }));

test("during the hold a photo with a held cloud row still exports on our own engine", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const photoId = w.rows(batchId)[0]!.photoId;
  // Queued twice: the photo's own rows on our engine still go one after another.
  const local = [1, 2].map(() => w.exporter.exportPhotos([photoId], jpeg(), "local"));
  await w.exporter.idle();
  assert.deepEqual([statuses(local.flatMap(w.rows)), statuses(w.rows(batchId))], [["done", "done"], Array(3).fill("waiting")]);
  assert.deepEqual(w.started(), ["A.jpg", "A.jpg"]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  // No two files have one name.
  const files = [...w.rows(batchId), ...local.flatMap(w.rows)].map((row) => row.targetPath);
  assert.deepEqual([statuses(w.rows(batchId)), new Set(files).size], [Array(3).fill("done"), 5]);
}, { most: 2 }));

test("during the hold a whole batch of the held photos exports on our own engine", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const local = w.exporter.exportPhotos(w.rows(batchId).map((row) => row.photoId), jpeg(), "local");
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(local)), statuses(w.rows(batchId)), w.shown()], [Array(3).fill("done"), Array(3).fill("waiting"), HOLD]);
}, { most: 2, workers: 2 }));

test("a photo our engine works on when the hold ends goes to the cloud after it", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const [row] = w.rows(batchId);
  const go = join(w.dir, "go");
  writeFileSync(w.library.photo(row!.photoId)!.path, JSON.stringify({ name: "A.jpg", hold: go }));
  const local = w.exporter.exportPhotos([row!.photoId], jpeg(), "local");
  await until(() => w.started().length === 1);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await until(() => w.cloud.jobs.size === 3 && w.time.sleeps.length > 0);
  assert.deepEqual([w.rows(local)[0]!.status, w.library.export(row!.id)!.status], ["working", "waiting"]);
  writeFileSync(go, "");
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(local)), statuses(w.rows(batchId))], [["done"], Array(3).fill("done")]);
}, { most: 2 }));

test("cloud rows go on by themselves when the server is back", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const before = w.cloud.requests.length;
  let asked = 1;
  for (const seconds of [15, 30, 60, 120, 300, 300]) {
    w.clock.pass(seconds * 1000 - 1);
    await w.exporter.idle();
    assert.equal(w.cloud.count("question"), asked, `before ${seconds} s`);
    w.clock.pass(1);
    await w.exporter.idle();
    asked += 1;
    assert.equal(w.cloud.count("question"), asked, `after ${seconds} s`);
  }
  assert.equal(w.cloud.requests.length, before + 6);
  assert.deepEqual([w.shown(), w.notices.length], [HOLD, 1]);
  w.cloud.down = false;
  // Any answer will do, also a refusal.
  w.cloud.script("question", w.cloud.refusal(401, "app_session_invalid", "Sign in again."));
  w.clock.pass(300_000);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.shown(), w.cloud.jobs.size, w.cloud.count("upload")], [Array(3).fill("done"), null, 3, 3]);
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  assert.equal(w.cloud.count("question"), asked + 1);
}, { most: 2 }));

for (const [what, lost] of [["no answer", "drop"], ["502, 503 and 504", null]] as const) {
  test(`a row whose own request keeps failing fails alone while the server answers: ${what}`, cloudWorld(async (w) => {
    const gate = (status: number) => ({ status, body: {}, headers: {} });
    w.cloud.script("job", ...(lost ? [lost, lost, lost] : [gate(502), gate(503), gate(504)]));
    const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg"), w.healed("C.jpg")]);
    await w.exporter.idle();
    assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [["failed", "done", "done"], [LOST, null, null]]);
    assert.deepEqual([w.exporter.paused, w.notices, w.cloud.count("question")], [false, [], 1]);
    // Retry goes on where it stopped.
    await w.exporter.retryBatch(batchId);
    await w.exporter.idle();
    assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("upload"), w.cloud.count("submit")], [Array(3).fill("done"), 3, 3]);
  }, { most: 1 }));
}

test("Resume ends the hold at once", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  w.cloud.down = false;
  w.exporter.resume();
  assert.equal(w.shown(), null);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("question")], [Array(3).fill("done"), 1]);
}, { most: 2 }));

test("Retry of a cloud row ends the hold at once", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const [, , third] = w.rows(batchId);
  await w.exporter.cancel(third!.id);
  assert.equal(w.shown(), HOLD);
  w.cloud.down = false;
  await w.exporter.retry(third!.id);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.shown(), w.cloud.count("question")], [Array(3).fill("done"), null, 1]);
}, { most: 2 }));

test("a pause stops the light questions, and Resume tries now", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  w.exporter.pause();
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  assert.deepEqual([w.cloud.count("question"), statuses(w.rows(batchId))], [1, Array(3).fill("waiting")]);
  w.exporter.resume();
  await w.exporter.idle();
  // Still no connection: the hold begins again, with its first wait.
  assert.deepEqual([w.cloud.count("question"), w.shown(), w.exporter.paused], [2, HOLD, false]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), Array(3).fill("done"));
}, { most: 2 }));

test("the notice of the hold is shown again with each light question while no other shows", cloudWorld(async (w) => {
  await cutOff(w);
  const ask = async (seconds: number) => {
    w.clock.pass(seconds * 1000);
    await w.exporter.idle();
    return [w.shown(), w.notices.length];
  };
  w.show(null); // dismissed
  assert.deepEqual(await ask(15), [HOLD, 2]);
  assert.deepEqual(await ask(30), [HOLD, 2]);
  w.show("Export finished");
  assert.deepEqual(await ask(60), ["Export finished", 2]);
  w.show(null);
  assert.deepEqual(await ask(120), [HOLD, 3]);
  w.show("Export finished");
  w.cloud.down = false;
  assert.equal((await ask(300))[0], "Export finished");
}, { most: 2 }));

test("the notice of the hold says what waits", cloudWorld(async (w) => {
  const ask = async () => {
    w.clock.pass(300_000);
    await w.exporter.idle();
    return w.shown();
  };
  const batchId = await cutOff(w);
  assert.equal(w.shown(), HOLD);
  const [first, second, third] = w.rows(batchId);
  await w.exporter.cancel(first!.id);
  assert.equal(w.shown(), HOLD);
  await w.exporter.cancelBatch(batchId);
  assert.equal(w.shown(), CANCEL_WAITS);
  w.show(null);
  assert.equal(await ask(), CANCEL_WAITS);
  // A photo that is queued now waits too, and then does not.
  const other = w.send([w.healed("D.jpg")]);
  assert.equal(w.shown(), HOLD);
  await w.exporter.cancelBatch(other);
  assert.equal(w.shown(), CANCEL_WAITS);
  for (const row of [first, second]) assert.equal(w.library.export(row!.id)!.remote!.cancel, "pending");
  assert.deepEqual(w.library.export(third!.id)!.remote, { account: A });
  w.cloud.down = false;
  assert.equal(await ask(), null);
  assert.deepEqual([...w.cloud.jobs.values()].map((job) => job.view.status), ["cancelled", "cancelled"]);
}, { most: 2 }));

test("a hold that a cancel begins says so, and one with nothing to wait for says nothing", cloudWorld(async (w) => {
  const { id, go } = await onServer(w);
  w.cloud.down = true;
  await w.exporter.cancel(id);
  go();
  await w.exporter.idle();
  assert.deepEqual(w.notices, [[CANCEL_WAITS, []]]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.equal(w.shown(), null);

  // A photo that sent nothing the server keeps is cancelled: nothing waits any more.
  w.cloud.down = true;
  const batchId = w.send([w.healed("B.jpg")]);
  await w.exporter.idle();
  assert.equal(w.shown(), HOLD);
  await w.exporter.cancelBatch(batchId);
  assert.equal(w.shown(), null);
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.equal(w.shown(), null);
  w.send([w.healed("C.jpg")]);
  assert.equal(w.shown(), HOLD);
}));

test("the hold does not survive a restart, after which the queue waits for Resume", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  const before = w.cloud.requests.length;
  await w.exporter.close(w.pool.close());
  w.clock.pass(3_600_000); // the app that ended asks nothing more
  assert.equal(w.cloud.requests.length, before);
  assert.equal(w.library.setting("exportPaused"), null);
  w.cloud.down = false;
  const next = w.restart();
  await next.recover();
  // As after every restart that finds rows waiting: nothing starts by itself, and a new export waits too.
  const other = next.exportPhotos([w.healed("N.jpg")], jpeg(), "retouch4me");
  await next.idle();
  assert.deepEqual([next.paused, w.cloud.requests.length, statuses(w.rows(batchId))], [true, before, Array(3).fill("waiting")]);
  next.resume();
  await next.idle();
  assert.deepEqual([statuses(w.rows(other)), statuses(w.rows(batchId))], [["done"], Array(3).fill("done")]);
  assert.deepEqual([w.cloud.count("question"), w.notices.length, w.cloud.jobs.size], [1, 1, 4]);
}, { most: 2 }));

test("one lost connection is tried again by itself", cloudWorld(async (w) => {
  for (const route of ["quote", "upload", "submit", "job", "download"] as const) w.cloud.script(route, "drop");
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.exporter.paused, w.cloud.jobs.size], [["done"], false, 1]);
}));

test("a server that fails with an answer of its own fails the row with its words, and is not asked whether it is there", cloudWorld(async (w) => {
  const broken = { status: 500, body: {}, headers: {} };
  w.cloud.script("job", broken, broken, broken);
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [["failed"], ["The server couldn’t answer. Try again later."]]);
  assert.equal(w.cloud.count("question"), 0);
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("submit")], [["done"], 1]);
}));

// ---------------------------------------------------------------- limits of the server

test("a 429 with Retry-After makes the rows wait and then continue", cloudWorld(async (w) => {
  w.time.held = true;
  w.cloud.script("upload", w.cloud.refusal(429, "throttled", "Too many requests.", { "Retry-After": "7" }));
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg"), w.healed("C.jpg")], {});
  await until(() => w.time.sleeps.includes(7000));
  await new Promise((resolve) => setTimeout(resolve, 100));
  const before = w.cloud.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(w.cloud.requests.length, before); // every row waits, not only the one that was refused
  assert.deepEqual(statuses(w.rows(batchId)), ["working", "working", "working"]);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done", "done"]);
}));

test("a 429 never fails a row", cloudWorld(async (w) => {
  const slow = w.cloud.refusal(429, "throttled", "Too many requests.");
  for (const route of ["quote", "upload", "submit", "job", "download"] as const) w.cloud.script(route, slow, slow, slow, slow, slow);
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  const [row] = w.rows(batchId);
  assert.deepEqual([row!.status, row!.attempts, w.exporter.paused], ["done", 1, false]);
  assert.equal(w.time.sleeps.filter((ms) => ms === 15_000).length, 25);
}));

// ---------------------------------------------------------------- refusals

test("a free account's row is refused by the server and fails with the server's reason", cloudWorld(async (w) => {
  w.cloud.plan = "free";
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [["failed"], ["Retouch4me Cloud is part of Pro."]]);
  assert.deepEqual([w.cloud.routes(), w.started()], [["quote"], []]);
}));

test("a batch-wide refusal fails the waiting rows without uploading them", cloudWorld(async (w) => {
  w.cloud.plan = "free";
  w.exporter.pause();
  const batchId = w.send(Array.from({ length: 12 }, (_, i) => w.healed(`${i}.jpg`)));
  const other = w.exporter.exportPhotos([w.photo("local.jpg")], jpeg(), "local");
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), statuses(w.rows(other))], [Array(12).fill("failed"), ["done"]]);
  assert.deepEqual(messages(w.rows(batchId)), Array(12).fill("Retouch4me Cloud is part of Pro."));
  assert.ok(w.rows(batchId).every((row) => row.finishedAt !== null));
  assert.ok(w.cloud.requests.length <= 4 && w.cloud.count("upload") === 0, w.cloud.routes().join());
  w.cloud.plan = "pro";
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [Array(12).fill("done"), 12]);
}));

test("a quote without enough credits fails the batch before any upload, and Retry failed asks for a new quote", cloudWorld(async (w) => {
  w.cloud.enough = false;
  const batchId = w.send(Array.from({ length: 6 }, (_, i) => w.healed(`${i}.jpg`)));
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(6).fill("failed"), Array(6).fill(NOT_ENOUGH)]);
  assert.equal(w.cloud.count("upload"), 0);
  w.cloud.enough = true;
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), Array(6).fill("done"));
}));

for (const [name, status, code] of [
  ["a signed-out app fails the batch with one request", 401, "app_session_invalid"],
  ["a blocked computer fails the batch with one request", 403, "computer_blocked"],
  ["an app that is too old fails the batch with one request", 403, "app_too_old"],
  ["no free place fails the batch with one request", 409, "no_place"],
] as const) {
  test(name, cloudWorld(async (w) => {
    w.cloud.script("quote", w.cloud.refusal(status, code, "The server’s words."));
    // Four of them are already working when the first is refused.
    const batchId = w.send(Array.from({ length: 12 }, (_, i) => w.healed(`${i}.jpg`)), {}, 2);
    await w.exporter.idle();
    assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(12).fill("failed"), Array(12).fill("The server’s words.")]);
    assert.equal(w.cloud.requests.length, 1);
    await w.exporter.retryBatch(batchId);
    await w.exporter.idle();
    assert.deepEqual(statuses(w.rows(batchId)), Array(12).fill("done"));
  }));
}

test("a first quote with another price than the box showed fails the row and the unsent rows of the batch", cloudWorld(async (w) => {
  w.cloud.unitCredits = 9;
  const batchId = w.send(Array.from({ length: 8 }, (_, i) => w.healed(`${i}.jpg`)), {}, 2);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(8).fill("failed"), Array(8).fill(PRICE_CHANGED)]);
  assert.deepEqual(w.cloud.routes(), ["quote"]);
  // Rows of an older version of the app know no price: the first quote is theirs.
  const older = w.send([w.healed("old.jpg")]);
  assert.equal(w.rows(older)[0]!.remote?.unitCredits, undefined);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(older)), w.rows(older)[0]!.remote!.unitCredits], [["done"], 9]);
}));

test("the box price is kept on the row through a restart", cloudWorld(async (w) => {
  w.exporter.pause();
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg")], {}, 2);
  const next = await restarted(w);
  assert.deepEqual(w.rows(batchId).map((row) => row.remote), Array(2).fill({ unitCredits: 2, account: A }));
  w.cloud.unitCredits = 3;
  next.resume();
  await next.idle();
  assert.deepEqual([messages(w.rows(batchId)), w.cloud.routes()], [Array(2).fill(PRICE_CHANGED), ["quote"]]);
}));

test("a refused photo shows the server's reason", cloudWorld(async (w) => {
  w.cloud.script("upload", w.cloud.invalid({ file: ["The image exceeds the allowed dimensions."] }));
  const batchId = w.send([w.healed("A.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(messages(w.rows(batchId)), ["The image exceeds the allowed dimensions."]);
  // The server nests its reasons as deep as the fields are, and may give a list alone or none.
  for (const [fieldErrors, words] of [
    [{ params: { selection: { tools: [{}, { id: ["Unknown tool."] }] } } }, "Unknown tool."],
    [["Not now."], "Not now."], [{}, "Check the submitted fields."],
  ] as [unknown, string][]) {
    w.cloud.script("submit", w.cloud.invalid(fieldErrors));
    await w.exporter.retryBatch(batchId);
    await w.exporter.idle();
    assert.deepEqual(messages(w.rows(batchId)), [words]);
  }
}));

test("a photo over the upload limit says it is too large", cloudWorld(async (w) => {
  const words = "This photo is too large for Retouch4me Cloud.";
  w.cloud.script("upload", w.cloud.refusal(413, "request_too_large", "Request too large."), { status: 413, body: {}, headers: {} });
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg"), w.healed("C.jpg")]);
  await w.exporter.idle();
  assert.deepEqual(messages(w.rows(batchId)), [words, words, null]);
}, { most: 1 }));

test("a photo the server no longer has is sent once more, under the same key", cloudWorld(async (w) => {
  w.cloud.script("submit", "silent");
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.cloud.count("submit") === 1);
  const next = await restarted(w);
  w.cloud.images.clear();
  next.resume();
  await next.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("upload"), w.cloud.count("quote"), new Set(keys(w)).size], [["done"], 2, 1, 1]);

  // Refused again, it fails: it is not sent for ever.
  const refused = w.cloud.invalid({ imageId: ["Select one of your uploaded images."] });
  w.cloud.script("submit", refused, refused);
  const other = next.exportPhotos([w.healed("B.jpg")], jpeg(), "retouch4me");
  await next.idle();
  assert.deepEqual([messages(w.rows(other)), w.cloud.count("upload")], [["Select one of your uploaded images."], 4]);
}));

test("a kept result that cannot be read is deleted, so Retry downloads again", cloudWorld(async (w) => {
  const id = w.healed("A.jpg");
  const path = w.library.photo(id)!.path;
  const batchId = w.send([id]);
  await w.exporter.idle();
  const row = w.rows(batchId)[0]!;
  // A result our engine refuses, as a crash after the download left it.
  mkdirSync(join(w.dir, "cache", id), { recursive: true });
  writeFileSync(join(w.dir, "cache", id, `cloud-${row.id}-result.jpg`), JSON.stringify({ fail: { code: "refused", message: "This photo can’t be opened." } }));
  w.library.updateExport(row.id, { status: "failed", remote: { ...row.remote!, step: "place" } });
  await w.exporter.retry(row.id);
  await w.exporter.idle();
  assert.deepEqual([messages(w.rows(batchId)), cloudFiles(w, id)], [["This photo can’t be opened."], []]);
  await w.exporter.retry(row.id);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("download"), w.cloud.count("submit")], [["done"], 2, 1]);
  assert.ok(readFileSync(w.rows(batchId)[0]!.targetPath!, "utf8").includes(readFileSync(path, "utf8")));
}));

test("a sent JPEG that cannot be deleted is logged and the row goes on", cloudWorld(async (w) => {
  const id = w.healed("A.tif");
  w.library.updatePhoto(id, { format: "tiff" });
  const real = CloudFiles.prototype.removeSent;
  CloudFiles.prototype.removeSent = async () => { throw new Error("EBUSY"); };
  try {
    const batchId = w.send([id]);
    await w.exporter.idle();
    assert.deepEqual(statuses(w.rows(batchId)), ["done"]);
    assert.ok(w.logs.some((line) => line.some((part) => part instanceof Error && part.message === "EBUSY")));
  } finally {
    CloudFiles.prototype.removeSent = real;
  }
}));

test("a quote that ran out is renewed at the same price and the same key is used", cloudWorld(async (w) => {
  w.cloud.script("submit", "silent");
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.cloud.count("submit") === 1);
  const next = await restarted(w);
  w.cloud.endQuotes();
  next.resume();
  await next.idle();
  const [row] = w.rows(batchId);
  assert.equal(row!.status, "done");
  const submits = w.cloud.requests.filter((r) => r.route === "submit");
  assert.deepEqual(submits.map((r) => r.key), Array(3).fill(`export:${row!.id}`));
  assert.notEqual(submits[2]!.body.quoteId, submits[1]!.body.quoteId);
  assert.deepEqual([w.cloud.count("quote"), w.cloud.count("upload"), w.cloud.jobs.size], [2, 1, 1]);
}));

test("a changed price fails the row and submits nothing", cloudWorld(async (w) => {
  w.cloud.script("submit", w.cloud.refusal(409, "quote_changed", "The price changed."));
  const id = w.healed("A.jpg");
  // The price goes up after the first quote.
  Object.defineProperty(w.cloud, "unitCredits", { get: () => (w.cloud.count("quote") === 1 ? 2 : 3) });
  const batchId = w.send([id]);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [["failed"], [PRICE_CHANGED]]);
  assert.deepEqual([w.cloud.count("submit"), w.cloud.jobs.size], [1, 0]);
  // Retry never takes the new price by itself.
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([messages(w.rows(batchId)), w.cloud.jobs.size], [[PRICE_CHANGED], 0]);
}));

// ---------------------------------------------------------------- pause, cancel, limits

test("a pause starts nothing new, and a cloud row that has begun runs to its end", cloudWorld(async (w) => {
  w.time.held = true;
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg"), w.healed("C.jpg")]);
  await until(() => w.time.sleeps.length === 2);
  w.exporter.pause();
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["done", "done", "waiting"]);
  assert.equal(w.cloud.count("upload"), 2);
}, { most: 2 }));

test("cancelling a batch cancels the jobs on the server, of waiting rows too", cloudWorld(async (w) => {
  w.time.held = true;
  const batchId = w.send(["A.jpg", "B.jpg", "C.jpg"].map((name) => w.healed(name)));
  await until(() => w.time.sleeps.length === 2);
  await w.exporter.cancelBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(3).fill("stopped"), Array(3).fill("Cancelled.")]);
  assert.deepEqual([...w.cloud.jobs.values()].map((job) => job.view.status), ["cancelled", "cancelled"]);

  const second = w.send([w.healed("D.jpg")]);
  await until(() => w.cloud.jobs.size === 3 && w.time.sleeps.length === 3);
  const next = await restarted(w);
  assert.deepEqual(statuses(w.rows(second)), ["waiting"]);
  await next.cancelBatch(second);
  await next.idle();
  assert.deepEqual([statuses(w.rows(second)), [...w.cloud.jobs.values()][2]!.view.status], [["stopped"], "cancelled"]);
}, { most: 2 }));

test("a row cancelled too late for the server is cancelled here, and Retry brings what was paid for", cloudWorld(async (w) => {
  w.time.held = true;
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.time.sleeps.length === 1);
  const [job] = w.cloud.jobs.values();
  w.cloud.end(job!.view.id, { status: "completed" });
  await w.exporter.cancel(w.rows(batchId)[0]!.id);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId)), w.cloud.count("cancel")], [["stopped"], [CHARGED], 1]);
  w.time.held = false;
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [["done"], 1]);
}));

/** A row whose job is on the server and still queued there. */
async function onServer(w: CloudWorld, name = "A.jpg") {
  const { held } = w.time;
  w.time.held = true;
  const sleeps = w.time.sleeps.length;
  const [row] = w.rows(w.send([w.healed(name)]));
  await until(() => w.time.sleeps.length > sleeps);
  return { id: row!.id, now: () => w.library.export(row!.id)!, job: [...w.cloud.jobs.values()].at(-1)!, go: () => { w.time.held = held; } };
}

test("a cancel that gets no answer is sent again and reaches the server", cloudWorld(async (w) => {
  const { id, now, job, go } = await onServer(w);
  w.cloud.script("cancel", "drop", "drop");
  await w.exporter.cancel(id);
  await until(() => now().status === "stopped");
  // It is on the row from the first moment, so that closing the app cannot lose it.
  assert.deepEqual([now().message, now().remote!.cancel], ["Cancelled.", "pending"]);
  go();
  await w.exporter.idle();
  assert.deepEqual([job.view.status, w.cloud.count("cancel"), w.time.sleeps.slice(-2)], ["cancelled", 3, [5000, 15_000]]);
  assert.deepEqual([now().status, now().message, now().remote!.cancel, w.exporter.paused], ["stopped", "Cancelled.", undefined, false]);
}));

test("a cancel that could not be sent is kept on the row and sent at the next start", cloudWorld(async (w) => {
  const { id, now, job } = await onServer(w);
  w.cloud.script("cancel", "drop");
  await w.exporter.cancel(id);
  await until(() => w.cloud.count("cancel") === 1);
  // The app ends while it waits to send the cancel again.
  await w.exporter.close(w.pool.close());
  w.time.held = false;
  assert.deepEqual([now().status, now().remote!.cancel, job.view.status], ["stopped", "pending", "queued"]);
  const next = w.restart();
  await next.recover();
  await next.idle();
  assert.deepEqual([now().status, now().remote!.cancel, job.view.status, next.paused], ["stopped", undefined, "cancelled", false]);
  const { length } = w.cloud.requests;
  await w.restart().recover();
  await w.exporter.idle();
  assert.equal(w.cloud.requests.length, length);
}));

test("without a connection a cancel waits for the end of the hold", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  await w.exporter.cancelBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.count("cancel")], [Array(3).fill("stopped"), 0]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([[...w.cloud.jobs.values()].map((job) => job.view.status), w.cloud.count("cancel")], [["cancelled", "cancelled"], 2]);

  // A cancel that finds the connection gone begins a hold itself.
  const { id, now, job, go } = await onServer(w, "D.jpg");
  w.cloud.down = true;
  await w.exporter.cancel(id);
  go();
  await w.exporter.idle();
  assert.deepEqual([w.shown(), now().remote!.cancel, w.cloud.count("cancel")], [CANCEL_WAITS, "pending", 5]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([w.shown(), now().remote!.cancel, job.view.status], [null, undefined, "cancelled"]);
}, { most: 2 }));

test("a cancel that came too late says the photo is charged", cloudWorld(async (w) => {
  const SUPPORT = "Support will check this photo.";
  for (const [i, [status, words]] of ([
    ["processing", CHARGED], ["completed", CHARGED], ["failed", "Cancelled."], ["cancelled", "Cancelled."], ["needs_review", SUPPORT], [null, "Cancelled."],
  ] as const).entries()) {
    const { id, now, job, go } = await onServer(w, `${i}.jpg`);
    if (status === null) w.cloud.jobs.delete(job.view.id); // 404
    else w.cloud.end(job.view.id, { status });
    await w.exporter.cancel(id);
    await w.exporter.idle();
    assert.deepEqual([now().status, now().message, now().remote!.cancel], ["stopped", words, undefined], String(status));
    go();
  }
}));

/** A row whose submit got no answer, and that waits to send it again. `lose`: the server made the job; `drop`: it did not. */
async function lostSubmit(w: CloudWorld, answer: "lose" | "drop" = "lose", name = "A.jpg") {
  w.time.held = true;
  const sleeps = w.time.sleeps.length;
  w.cloud.script("submit", answer);
  const [row] = w.rows(w.send([w.healed(name)]));
  await until(() => w.time.sleeps.length > sleeps);
  assert.equal(w.library.export(row!.id)!.remote!.jobId, null);
  return { id: row!.id, now: () => w.library.export(row!.id)!, job: [...w.cloud.jobs.values()].at(-1) };
}
const stands = (row: ExportRow) => [row.status, row.message, row.remote!.cancel];

test("a row cancelled after a lost submit finds its job by key and cancels it", cloudWorld(async (w) => {
  const { id, now, job } = await lostSubmit(w);
  await w.exporter.cancel(id);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), now().remote!.jobId, job!.view.status], ["stopped", "Cancelled.", undefined, job!.view.id, "cancelled"]);
  assert.deepEqual([w.cloud.requests.filter((r) => r.route === "find").map((r) => r.key), w.cloud.count("submit")], [[`export:${id}`], 1]);
  // Retry knows the job by its id: it was cancelled, so there is a new one.
  w.time.held = false;
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual([now().status, keys(w)], ["done", [`export:${id}`, `export:${id}:r2`]]);
}));

test("a waiting row whose submit was lost is cancelled by its key when the hold ends", cloudWorld(async (w) => {
  w.time.held = true;
  w.cloud.script("submit", "lose");
  const batchId = w.send([w.healed("A.jpg")]);
  await until(() => w.time.sleeps.length === 1);
  w.cloud.down = true;
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.shown() !== null], [["waiting"], true]);
  await w.exporter.cancelBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([stands(w.rows(batchId)[0]!), w.cloud.count("find")], [["stopped", "Cancelled.", "pending"], 0]);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([stands(w.rows(batchId)[0]!), [...w.cloud.jobs.values()].map((job) => job.view.status)], [["stopped", "Cancelled.", undefined], ["cancelled"]]);
}));

test("a cancel with no job on the server is dropped only when the quote's time is over", cloudWorld(async (w) => {
  w.cloud.quoteMs = 100_000;
  const { id, now } = await lostSubmit(w, "drop");
  await w.exporter.cancel(id);
  await w.exporter.idle();
  // Asked at once, and after 15, 30 and 60 s: the last time the quote is over.
  for (const [seconds, asked, cancel] of [[0, 1, "pending"], [15, 2, "pending"], [30, 3, "pending"], [59, 3, "pending"], [1, 4, undefined]] as const) {
    w.clock.pass(seconds * 1000);
    await w.exporter.idle();
    assert.deepEqual([w.cloud.count("find"), ...stands(now())], [asked, "stopped", "Cancelled.", cancel], `${seconds} s`);
  }
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  assert.deepEqual([w.cloud.count("find"), w.cloud.count("submit"), w.cloud.count("cancel")], [4, 1, 0]);
}));

test("a 404 that is not our server's own answer keeps the cancel, long after the quote, by key and by id", cloudWorld(async (w) => {
  w.cloud.quoteMs = 1000;
  const page = { status: 404, body: {}, headers: {} };
  const { id, now, job } = await lostSubmit(w);
  w.clock.pass(60_000);
  w.cloud.script("find", page);
  w.cloud.script("cancel", page);
  await w.exporter.cancel(id);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), now().remote!.jobId], ["stopped", "Cancelled.", "pending", null]);
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), now().remote!.jobId], ["stopped", "Cancelled.", "pending", job!.view.id]);
  w.clock.pass(30_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), job!.view.status], ["stopped", "Cancelled.", undefined, "cancelled"]);
}));

test("without the quote's end time a cancel with no job is dropped 30 minutes after it", cloudWorld(async (w) => {
  const { id, now } = await lostSubmit(w, "drop");
  w.exporter.pause(); // so that the row waits, as one that an older build left
  w.time.held = false;
  w.cloud.script("submit", "drop", "drop");
  await w.exporter.idle();
  assert.equal(now().status, "waiting");
  w.library.updateExport(id, { remote: { ...now().remote, quoteEnds: undefined } });
  await w.exporter.cancel(id);
  await w.exporter.idle();
  // Asked at once and after 15, 45, 105, 225, 525, 825, 1125, 1425, 1725 and 2025 s.
  for (let s = 0; s < 1795; s += 5) {
    w.clock.pass(5000);
    await w.exporter.idle();
  }
  assert.deepEqual([now().remote!.cancel, w.cloud.count("find")], ["pending", 10]);
  w.clock.pass(300_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), w.cloud.count("find")], ["stopped", "Cancelled.", undefined, 11]);
}));

test("a pending cancel by key survives a restart", cloudWorld(async (w) => {
  const { id, now, job } = await lostSubmit(w);
  w.cloud.script("find", "drop");
  await w.exporter.cancel(id);
  await until(() => w.cloud.count("find") === 1);
  await w.exporter.close(w.pool.close());
  w.time.held = false;
  assert.deepEqual([...stands(now()), typeof now().remote!.quoteEnds, job!.view.status], ["stopped", "Cancelled.", "pending", "string", "queued"]);
  const next = w.restart();
  await next.recover();
  await next.idle();
  assert.deepEqual([...stands(now()), job!.view.status, w.cloud.count("submit")], ["stopped", "Cancelled.", undefined, "cancelled", 1]);
}));

test("a cancel pressed while the submit is on its way survives an app that ends at once", cloudWorld(async (w) => {
  w.cloud.script("submit", "silent");
  const [row] = w.rows(w.send([w.healed("A.jpg")]));
  await until(() => w.cloud.count("submit") === 1);
  await w.exporter.cancel(row!.id);
  // The app was ended here: what the library has now is all that the next one knows.
  const now = () => w.library.export(row!.id)!;
  assert.deepEqual([now().status, now().remote!.cancel], ["working", "pending"]);
  await w.exporter.close(w.pool.close());
  w.library.updateExport(row!.id, { status: "working", message: null, finishedAt: null });
  const next = w.restart();
  await next.recover();
  next.resume();
  await next.idle();
  assert.deepEqual([now().status, now().message, w.cloud.count("submit"), w.cloud.count("find")], ["stopped", "Cancelled.", 1, 1]);
}));

test("a look-up that gets no answer keeps the cancel pending", cloudWorld(async (w) => {
  const { id, now, job } = await lostSubmit(w);
  const broken = { status: 500, body: {}, headers: {} };
  w.cloud.script("find", "drop", broken, broken);
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), w.cloud.count("find")], ["stopped", "Cancelled.", "pending", 3]);
  // Lost for good while the server is there otherwise, then a server that asks to slow down.
  w.cloud.script("find", "drop", "drop", "drop", w.cloud.refusal(429, "throttled", "Too many requests."));
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), w.cloud.count("find"), w.shown()], ["stopped", "Cancelled.", "pending", 6, null]);
  w.clock.pass(30_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), w.cloud.count("find"), job!.view.status], ["stopped", "Cancelled.", undefined, 8, "cancelled"]);
}));

test("no submit is sent again for a cancelled row", cloudWorld(async (w) => {
  const { id, now } = await lostSubmit(w, "drop");
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  w.exporter.pause();
  w.exporter.resume();
  await w.exporter.idle();
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  const next = await restarted(w);
  next.resume();
  await next.idle();
  assert.deepEqual([keys(w), w.cloud.jobs.size, now().status], [[`export:${id}`], 0, "stopped"]);
}));

test("a job found by key that already finished says the photo is charged", cloudWorld(async (w) => {
  const { id, now, job } = await lostSubmit(w);
  w.cloud.end(job!.view.id, { status: "completed" });
  await w.exporter.cancel(id);
  await w.exporter.idle();
  assert.deepEqual(stands(now()), ["stopped", CHARGED, undefined]);
  w.time.held = false;
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual([now().status, w.cloud.jobs.size, w.cloud.count("submit")], ["done", 1, 1]);
}));

test("Retry of a row whose cancel by key waits takes the cancel back", cloudWorld(async (w) => {
  const { id, now } = await lostSubmit(w, "drop");
  await w.exporter.cancel(id);
  await w.exporter.idle();
  assert.equal(now().remote!.cancel, "pending");
  w.time.held = false;
  await w.exporter.retry(id);
  await w.exporter.idle();
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  assert.deepEqual([now().status, now().remote!.cancel, keys(w), w.cloud.count("cancel"), w.cloud.count("find")],
    ["done", undefined, Array(2).fill(`export:${id}`), 0, 1]);
}));

test("a cancel that failed its tries is sent again by itself after 15, 30, 60, 120 and 300 s", cloudWorld(async (w) => {
  const { id, now, job, go } = await onServer(w);
  const broken = { status: 500, body: {}, headers: {} };
  w.cloud.script("cancel", ...Array(3 * 7).fill(broken));
  await w.exporter.cancel(id);
  go();
  await w.exporter.idle();
  let sent = 3;
  for (const seconds of [15, 30, 60, 120, 300, 300]) {
    w.clock.pass(seconds * 1000 - 1);
    await w.exporter.idle();
    assert.equal(w.cloud.count("cancel"), sent, `before ${seconds} s`);
    w.clock.pass(1);
    await w.exporter.idle();
    sent += 3;
    assert.equal(w.cloud.count("cancel"), sent, `after ${seconds} s`);
  }
  assert.equal(now().remote!.cancel, "pending");
  w.clock.pass(300_000);
  await w.exporter.idle();
  assert.deepEqual([...stands(now()), job.view.status], ["stopped", "Cancelled.", undefined, "cancelled"]);
}));

test("a pause during the hold does not stop the cancels", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  await w.exporter.cancelBatch(batchId);
  w.exporter.pause();
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([[...w.cloud.jobs.values()].map((job) => job.view.status), w.exporter.paused, w.cloud.count("question")], [["cancelled", "cancelled"], true, 1]);
}, { most: 2 }));

test("a pending cancel outlives its session, also through a restart", cloudWorld(async (w) => {
  const known = await onServer(w, "A.jpg");
  const byKey = await lostSubmit(w, "lose", "B.jpg");
  w.cloud.down = true;
  await w.exporter.cancel(known.id);
  await w.exporter.cancel(byKey.id);
  w.time.held = false;
  await w.exporter.idle();
  assert.equal(await w.exporter.clearSession(w.sessionId), true);
  w.library.removeSession(w.sessionId);
  assert.deepEqual([known.now(), w.library.pendingCancels().map(({ id }) => id)], [null, [known.id, byKey.id]]);
  await w.exporter.close(w.pool.close());
  w.cloud.down = false;
  w.cloud.requests.length = 0;
  let next = w.restart();
  w.cloud.script("cancel", "drop", "drop", "drop", "drop", "drop", "drop");
  await next.recover();
  await next.idle();
  // The job that was found is remembered: it is not looked for again.
  assert.deepEqual([w.library.pendingCancels().length, w.cloud.count("find")], [2, 1]);
  await next.close();
  next = w.restart();
  await next.recover();
  await next.idle();
  assert.deepEqual([known.job.view.status, byKey.job!.view.status, w.cloud.count("find"), w.library.pendingCancels()], ["cancelled", "cancelled", 1, []]);
  assert.equal(w.library.setting("cloudCancels"), null);
}, { most: 2 }));

test("a cancel answered after its session was removed is forgotten", cloudWorld(async (w) => {
  const { id, job } = await onServer(w);
  w.cloud.down = true;
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  await w.exporter.clearSession(w.sessionId);
  w.library.removeSession(w.sessionId);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([job.view.status, w.library.pendingCancels(), w.logs], ["cancelled", [], []]);
}));

test("Retry drops a cancel that was not sent yet, and waits for one on its way", cloudWorld(async (w) => {
  const first = await onServer(w);
  w.cloud.script("cancel", "drop");
  await w.exporter.cancel(first.id);
  await until(() => w.cloud.count("cancel") === 1 && first.now().status === "stopped");
  await new Promise((resolve) => setTimeout(resolve, 20)); // it waits to be sent again
  first.go();
  w.time.held = false;
  await w.exporter.retry(first.id);
  await w.exporter.idle();
  assert.deepEqual([first.now().status, first.job.view.status, w.cloud.count("cancel"), w.cloud.jobs.size], ["done", "completed", 1, 1]);

  const second = await onServer(w, "B.jpg");
  w.cloud.script("cancel", "slow");
  await w.exporter.cancel(second.id);
  await until(() => w.cloud.count("cancel") === 2 && second.now().status === "stopped");
  second.go();
  await w.exporter.retry(second.id);
  await w.exporter.idle();
  // The first job was cancelled, so Retry made another.
  assert.deepEqual([second.now().status, second.job.view.status, w.cloud.jobs.size], ["done", "cancelled", 3]);
}));

test("a row cancelled while its job is being made cancels that job", cloudWorld(async (w) => {
  w.cloud.script("submit", "slow");
  const batchId = w.send([w.healed("A.jpg")]);
  // The cancel comes while the submit is on its way: only its answer has the job's id.
  await until(() => w.cloud.count("submit") === 1);
  await w.exporter.cancelBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(batchId)), ["stopped"]);
  assert.deepEqual([...w.cloud.jobs.values()].map((job) => job.view.status), ["cancelled"]);
}));

// ---------------------------------------------------------------- the account that queued it

/** What was sent with the session of the second account, the light question left out. */
const asB = (w: CloudWorld) => w.cloud.requests.filter((r) => r.auth === "AppSession session-2" && r.route !== "question").map((r) => r.route);

test("a cloud row keeps the id of the account that queued it, and never its key or address", cloudWorld(async (w) => {
  const { id, now } = await onServer(w);
  assert.equal(now().remote!.account, A);
  w.cloud.down = true;
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual([now().remote!.cancel, now().remote!.account], ["pending", A]);
  // Everything that is stored of it, by name: nothing else has a place there.
  assert.deepEqual(Object.keys(now().remote!).sort(), ["account", "cancel", "imageId", "jobId", "key", "quoteEnds", "quoteId", "step", "unitCredits"]);
  assert.doesNotMatch(JSON.stringify(now()), /session-1|AppSession|@/);
  await w.exporter.clearSession(w.sessionId);
  w.library.removeSession(w.sessionId);
  assert.deepEqual(w.library.pendingCancels().map(({ remote }) => remote.account), [A]);
}));

test("under another account a waiting batch sends nothing and fails, and goes on under its own", cloudWorld(async (w) => {
  w.exporter.pause();
  const batchId = w.send(Array.from({ length: 6 }, (_, i) => w.healed(`${i}.jpg`)), {}, 2);
  w.signIn(null);
  w.signIn(B);
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(6).fill("failed"), Array(6).fill(OTHER_ACCOUNT)]);
  assert.equal(w.cloud.requests.length, 0);
  w.signIn(A);
  await w.exporter.retryBatch(batchId);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size, asB(w)], [Array(6).fill("done"), 6, []]);
}));

test("a submit that may have been sent is not sent again under another account, and has the same key under its own", cloudWorld(async (w) => {
  const { id, now } = await lostSubmit(w);
  w.signIn(B);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual([now().status, now().message, asB(w), w.cloud.jobs.size], ["failed", OTHER_ACCOUNT, [], 1]);
  w.signIn(A);
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual([now().status, keys(w), w.cloud.jobs.size], ["done", Array(2).fill(`export:${id}`), 1]);
}));

test("a photo whose job runs is not asked for, or downloaded, under another account", cloudWorld(async (w) => {
  const { id, now, go } = await onServer(w);
  w.signIn(B);
  go();
  await w.exporter.idle();
  assert.deepEqual([now().status, now().message, asB(w)], ["failed", OTHER_ACCOUNT, []]);
  w.signIn(A);
  await w.exporter.retry(id);
  await w.exporter.idle();
  assert.deepEqual([now().status, w.cloud.jobs.size, w.cloud.count("submit")], ["done", 1, 1]);
}));

test("rows that a lost connection held fail under another account when it is back", cloudWorld(async (w) => {
  const batchId = await cutOff(w);
  w.signIn(B);
  w.cloud.down = false;
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId)), asB(w)], [Array(3).fill("failed"), Array(3).fill(OTHER_ACCOUNT), []]);
}, { most: 2 }));

test("while no one is signed in cloud rows wait, and go on when their account is back", cloudWorld(async (w) => {
  const { now, go } = await onServer(w);
  w.signIn(null);
  const other = w.library.addExports(randomUUID(), [{
    photoId: w.healed("B.jpg"), kind: "export", templateId: null, template: jpeg().body, retouch: null, raw: null, engine: "retouch4me", selection: now().selection,
    remote: { unitCredits: 2, account: A },
  }])[0]!;
  // Its photo is not held up for our own engine meanwhile.
  const local = w.exporter.exportPhotos([other.photoId], jpeg(), "local");
  const { length } = w.cloud.requests;
  go();
  await w.exporter.idle();
  w.clock.pass(3_600_000);
  await w.exporter.idle();
  assert.deepEqual([now().status, now().message, w.library.export(other.id)!.status, statuses(w.rows(local))], ["waiting", null, "waiting", ["done"]]);
  assert.equal(w.cloud.requests.length, length);
  w.signIn(A);
  await w.exporter.idle();
  assert.deepEqual([now().status, w.library.export(other.id)!.status, w.cloud.jobs.size], ["done", "done", 2]);
}));

test("a cancel is not sent under another account, not dropped, and sent when its own is back", cloudWorld(async (w) => {
  const byId = await onServer(w, "A.jpg");
  const byKey = await lostSubmit(w, "lose", "B.jpg");
  w.signIn(B);
  await w.exporter.cancel(byId.id);
  await w.exporter.cancel(byKey.id);
  w.time.held = false;
  await w.exporter.idle();
  // Long after the quote has ended, and after a restart.
  w.clock.pass(24 * 3_600_000);
  await w.exporter.idle();
  const next = await restarted(w);
  await next.idle();
  for (const { now } of [byId, byKey]) assert.deepEqual(stands(now()), ["stopped", "Cancelled.", "pending"]);
  assert.deepEqual([asB(w), w.logs], [[], []]);
  w.signIn(null);
  w.signIn(A);
  await next.idle();
  for (const { now } of [byId, byKey]) assert.deepEqual(stands(now()), ["stopped", "Cancelled.", undefined]);
  assert.deepEqual([byId.job.view.status, byKey.job!.view.status, asB(w)], ["cancelled", "cancelled", []]);
}));

test("a cancel of a removed session waits for its account too, and is sent at a start under it", cloudWorld(async (w) => {
  const { id, job } = await onServer(w);
  w.signIn(B);
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  await w.exporter.clearSession(w.sessionId);
  w.library.removeSession(w.sessionId);
  let next = await restarted(w);
  await next.idle();
  assert.deepEqual([w.library.pendingCancels().map((cancel) => cancel.id), asB(w)], [[id], []]);
  await next.close();
  w.signIn(A);
  next = w.restart();
  await next.recover();
  await next.idle();
  assert.deepEqual([w.library.pendingCancels(), job.view.status], [[], "cancelled"]);
}));

/** A signs out with one job finished on the server and a cancel of another that was not sent. */
async function signedOutWithWork(w: LicensedWorld) {
  const finished = await onServer(w, "A.jpg");
  const cancelled = await onServer(w, "B.jpg");
  await w.licence.signOutAndFree();
  w.cloud.end(finished.job.view.id, { status: "completed" });
  w.time.held = false;
  await w.exporter.idle();
  await w.exporter.cancel(cancelled.id);
  await w.exporter.idle();
  assert.deepEqual([finished.now().status, stands(cancelled.now())], ["waiting", ["stopped", "Cancelled.", "pending"]]);
  return { finished, cancelled };
}

for (const [why, path, how] of [
  ["has no free place", "app/licence/activate/", { code: "no_free_place", status: 409 }],
  ["loses the connection", "app/licence/challenge/", "offline"],
] as const) {
  test(`an account that signs in again gets its photo and sends its cancel although its activation ${why}`, licensedWorld(async (w) => {
    const { finished, cancelled } = await signedOutWithWork(w);
    w.server.fail(path, how);
    await w.signInAs(A);
    await w.exporter.idle();
    assert.deepEqual([w.licence.state().plan, w.licence.accountId], [null, A]);
    assert.deepEqual([stands(cancelled.now()), cancelled.job.view.status], [["stopped", "Cancelled.", undefined], "cancelled"]);
    assert.deepEqual([finished.now().status, w.cloud.jobs.size, w.cloud.count("submit")], ["done", 2, 2]);
  }));
}

/** What was sent that starts new work. */
const newWork = (w: CloudWorld) => w.cloud.routes().filter((route) => ["quote", "upload", "submit"].includes(route));

/** A signs out with three photos that were not sent; nothing of them has been asked. */
async function signedOutUnsent(w: LicensedWorld) {
  w.exporter.pause();
  const batchId = w.send(["1.jpg", "2.jpg", "3.jpg"].map((name) => w.healed(name)), {}, 2);
  await w.licence.signOutAndFree();
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.place, w.cloud.requests.length], [Array(3).fill("waiting"), false, 0]);
  return batchId;
}

/** Neither a while nor the queue's own timers start them. */
async function longAfter(w: CloudWorld) {
  await w.exporter.idle();
  w.clock.pass(3_600_000);
  await w.exporter.idle();
}

test("photos that were not sent wait for the end of a slow activation, and then go on by themselves", licensedWorld(async (w) => {
  const batchId = await signedOutUnsent(w);
  let arrive = () => {};
  w.slowActivation = new Promise((resolve) => { arrive = resolve; });
  const signingIn = w.signInAs(A);
  await until(() => w.licence.accountId === A);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await longAfter(w);
  assert.deepEqual([statuses(w.rows(batchId)), newWork(w), w.rows(batchId).map((row) => row.attempts)], [Array(3).fill("waiting"), [], [0, 0, 0]]);
  arrive();
  await signingIn;
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size, w.rows(batchId).map((row) => row.attempts)], [Array(3).fill("done"), 3, [1, 1, 1]]);
}));

test("photos that were not sent wait while there is no free place, hold up nothing else, and go on after an activation that works", licensedWorld(async (w) => {
  const { finished, cancelled } = await signedOutWithWork(w);
  const batchId = w.library.addExports(randomUUID(), ["1.jpg", "2.jpg"].map((name) => ({
    photoId: w.healed(name), kind: "export" as const, templateId: null, template: jpeg().body, retouch: null, raw: null, engine: "retouch4me" as const,
    selection: finished.now().selection, remote: { unitCredits: 2, account: A },
  })))[0]!.batchId;
  // Another row of the first photo, on our own engine, is behind it.
  const local = w.exporter.exportPhotos([w.rows(batchId)[0]!.photoId], jpeg(), "local");
  const before = newWork(w).length;
  w.server.fail("app/licence/activate/", { code: "no_free_place", status: 409 });
  await w.signInAs(A);
  await longAfter(w);
  assert.deepEqual([w.licence.licensed, w.licence.accountId], [false, A]);
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId)), newWork(w).length], [["waiting", "waiting"], [null, null], before]);
  assert.deepEqual([finished.now().status, stands(cancelled.now()), statuses(w.rows(local))], ["done", ["stopped", "Cancelled.", undefined], ["done"]]);
  await w.licence.sync({ manual: true }); // Renew now
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [["done", "done"], 4]);
}));

test("a photo whose job was made goes on without a licence, also one whose submit got no answer; one without a job waits", licensedWorld(async (w) => {
  const running = await onServer(w, "A.jpg");
  const lost = await lostSubmit(w, "lose", "B.jpg");
  const unsent = await lostSubmit(w, "drop", "C.jpg");
  await w.licence.signOutAndFree();
  w.time.held = false;
  await w.exporter.idle();
  w.server.fail("app/licence/activate/", { code: "cooldown", status: 409 });
  await w.signInAs(A);
  await longAfter(w);
  assert.deepEqual([running, lost, unsent].map(({ now }) => now().status), ["done", "done", "waiting"]);
  // Each was looked for by its key, once.
  const found = w.cloud.requests.filter((r) => r.route === "find").map((r) => r.key).sort();
  assert.deepEqual([found, w.cloud.count("submit"), w.cloud.jobs.size], [[`export:${lost.id}`, `export:${unsent.id}`].sort(), 3, 2]);
  await w.licence.sync(); // the app's own, after a while
  await w.exporter.idle();
  assert.deepEqual([unsent.now().status, w.cloud.jobs.size, w.cloud.count("upload"), w.logs], ["done", 3, 3, []]);
}));

test("a licence that is taken away while a photo is sent leaves it waiting", licensedWorld(async (w) => {
  w.cloud.script("quote", "slow");
  const batchId = w.send([w.healed("A.jpg"), w.healed("B.jpg")], {}, 2);
  await until(() => w.cloud.count("quote") === 1);
  w.server.fail("app/licence/renew/", { code: "licence_revoked", status: 403 });
  await w.licence.sync({ manual: true });
  w.cloud.place = false;
  await longAfter(w);
  assert.deepEqual([statuses(w.rows(batchId)), newWork(w)], [["waiting", "waiting"], ["quote"]]);
  await w.licence.sync({ manual: true });
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [["done", "done"], 2]);
}, { most: 1 }));

test("a Retry whose job had failed asks for that job, and waits for the licence with the new one", licensedWorld(async (w) => {
  w.cloud.finish = () => ({ status: "failed" });
  const batchId = w.send([w.healed("A.jpg")], {}, 2);
  await w.exporter.idle();
  w.cloud.finish = () => ({ status: "completed" });
  await w.licence.signOutAndFree();
  w.server.fail("app/licence/activate/", { code: "cooldown", status: 409 });
  await w.signInAs(A);
  const before = newWork(w).length;
  await w.exporter.retryBatch(batchId);
  await longAfter(w);
  assert.deepEqual([statuses(w.rows(batchId)), newWork(w).length], [["waiting"], before]);
  await w.licence.sync();
  await w.exporter.idle();
  const { id } = w.rows(batchId)[0]!;
  assert.deepEqual([statuses(w.rows(batchId)), keys(w)], [["done"], [`export:${id}`, `export:${id}:r2`]]);
}));

test("another account on the same computer is not known before its licence comes, and nothing of the first is sent", licensedWorld(async (w) => {
  const { finished, cancelled } = await signedOutWithWork(w);
  const { length } = w.cloud.requests;
  const settle = async () => {
    await w.exporter.idle();
    w.clock.pass(3_600_000);
    await w.exporter.idle();
  };
  w.server.fail("app/licence/activate/", { code: "no_free_place", status: 409 });
  await w.signInAs(B);
  await settle();
  assert.deepEqual([w.licence.sessionKey, w.licence.accountId], ["session-2", null]);
  assert.deepEqual([finished.now().status, cancelled.now().remote!.cancel, w.cloud.requests.length], ["waiting", "pending", length]);
  await w.licence.sync({ manual: true });
  await settle();
  assert.equal(w.licence.accountId, B);
  assert.deepEqual([finished.now().message, cancelled.now().remote!.cancel, w.cloud.requests.length], [OTHER_ACCOUNT, "pending", length]);
}));

test("a sign-out that the server has done before the app knows leaves the batch waiting", licensedWorld(async (w) => {
  w.time.held = true;
  const batchId = w.send(["A.jpg", "B.jpg", "C.jpg"].map((name) => w.healed(name)));
  await until(() => w.time.sleeps.length === 1);
  let answered = () => {};
  w.slowSignOut = new Promise((resolve) => { answered = resolve; });
  const out = w.licence.signOutAndFree();
  w.cloud.script("job", w.cloud.refusal(401, "app_session_invalid", "Sign in again."));
  w.time.held = false;
  await until(() => w.cloud.count("job") === 1);
  await new Promise((resolve) => setTimeout(resolve, 50)); // the refusal has come back
  answered();
  await out;
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), messages(w.rows(batchId))], [Array(3).fill("waiting"), Array(3).fill(null)]);
  await w.signInAs(A);
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(batchId)), w.cloud.jobs.size], [Array(3).fill("done"), 3]);
}, { most: 1 }));

test("Retry of a row with an unsent cancel is refused while no one is signed in, and the cancel is sent later", cloudWorld(async (w) => {
  const { id, now, job } = await onServer(w);
  w.signIn(null);
  w.time.held = false;
  await w.exporter.idle();
  await w.exporter.cancel(id);
  await w.exporter.idle();
  const before = now();
  assert.deepEqual(stands(before), ["stopped", "Cancelled.", "pending"]);
  await assert.rejects(w.exporter.retry(id), { message: NEEDS_SIGN_IN });
  await assert.rejects(w.exporter.retryBatch(before.batchId), { message: NEEDS_SIGN_IN });
  assert.deepEqual(now(), before);
  w.signIn(A);
  await w.exporter.idle();
  assert.deepEqual([stands(now()), job.view.status], [["stopped", "Cancelled.", undefined], "cancelled"]);
}));

test("a sign-out while Retry waits keeps the unsent cancel, also that of a stuck row", cloudWorld(async (w) => {
  const { id, now, job } = await onServer(w);
  w.cloud.down = true;
  await w.exporter.cancel(id);
  w.time.held = false;
  await w.exporter.idle();
  const retried = w.exporter.retry(id);
  w.signIn(null); // Retry has looked at the account, and has not queued the row yet
  await assert.rejects(retried, { message: NEEDS_SIGN_IN });
  assert.deepEqual(stands(now()), ["stopped", "Cancelled.", "pending"]);
  // How it ended could not be written: Retry failed finds the row only after it has settled it.
  w.library.updateExport(id, { status: "working" });
  await assert.rejects(w.exporter.retryBatch(now().batchId), { message: NEEDS_SIGN_IN });
  assert.deepEqual(stands(now()), ["stopped", "Cancelled.", "pending"]);
  w.cloud.down = false;
  w.signIn(A);
  w.clock.pass(15_000);
  await w.exporter.idle();
  assert.deepEqual([stands(now()), job.view.status], [["stopped", "Cancelled.", undefined], "cancelled"]);
}));

test("Retry under another account is refused and changes nothing", cloudWorld(async (w) => {
  const refused = { message: OTHER_ACCOUNT };
  const cancelled = await lostSubmit(w, "drop");
  await w.exporter.cancel(cancelled.id);
  await w.exporter.idle();
  w.time.held = false;
  w.cloud.finish = () => ({ status: "failed" });
  const batchId = w.send([w.healed("B.jpg")]);
  await w.exporter.idle();
  w.cloud.finish = () => ({ status: "completed" });
  const all = () => [cancelled.now(), ...w.rows(batchId)];
  assert.deepEqual([statuses(all()), cancelled.now().remote!.cancel], [["stopped", "failed"], "pending"]);
  w.signIn(B);
  const before = all();
  const { length } = w.cloud.requests;
  for (const row of before) await assert.rejects(w.exporter.retry(row.id), refused);
  for (const row of before) await assert.rejects(w.exporter.retryBatch(row.batchId), refused);
  await w.exporter.idle();
  assert.deepEqual([all(), w.cloud.requests.length], [before, length]);
  w.signIn(A);
  for (const row of before) await w.exporter.retry(row.id);
  await w.exporter.idle();
  const [first, second] = before;
  assert.deepEqual([statuses(all()), keys(w)],
    [["done", "done"], [`export:${first!.id}`, `export:${second!.id}`, `export:${first!.id}`, `export:${second!.id}:r2`]]);
}));

test("Resume sends the rows of the signed-in account only, and its count and price are of those", cloudWorld(async (w) => {
  w.exporter.pause();
  const mine = w.send([w.healed("1.jpg"), w.healed("2.jpg")], {}, 2);
  const shown = () => {
    const { left, leftEngines, toCloud } = exportState(w.library, w.exporter, w.sessionId, new Map());
    return [left, leftEngines, toCloud];
  };
  assert.deepEqual(shown(), [2, ["retouch4me"], { photos: 2, credits: 4 }]);
  w.signIn(null);
  assert.deepEqual(shown(), [2, [], { photos: 0, credits: 0 }]);
  w.signIn(B);
  assert.deepEqual(shown(), [2, [], { photos: 0, credits: 0 }]);
  // The last has no tool to run: it is not sent.
  const theirs = w.send([w.healed("3.jpg"), w.photo("4.jpg")], {}, 2);
  assert.deepEqual(shown(), [4, ["retouch4me"], { photos: 1, credits: 2 }]);
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(mine)), statuses(w.rows(theirs))], [["failed", "failed"], ["done", "done"]]);
  assert.deepEqual([messages(w.rows(mine)), w.cloud.jobs.size, w.cloud.count("quote")], [[OTHER_ACCOUNT, OTHER_ACCOUNT], 1, 1]);
}));

test("the price of Resume leaves out a photo whose job is there, and counts one that is tried again", cloudWorld(async (w) => {
  const toCloud = () => exportState(w.library, w.exporter, null, new Map()).toCloud;
  const running = await onServer(w);
  w.exporter.pause();
  w.library.updateExport(running.id, { status: "waiting", remote: { ...running.now().remote, unitCredits: 2 } });
  assert.deepEqual(toCloud(), { photos: 0, credits: 0 });
  w.library.updateExport(running.id, { remote: { ...running.now().remote, retry: true } });
  assert.deepEqual(toCloud(), { photos: 1, credits: 2 });
  w.library.updateExport(running.id, { status: "working" });
}));

test("a cloud row or a cancel without an account is another account's: nothing of it is sent", cloudWorld(async (w) => {
  w.exporter.pause();
  const batchId = w.send([w.healed("A.jpg")], {}, 2);
  const [row] = w.rows(batchId);
  w.library.updateExport(row!.id, { remote: { unitCredits: 2 } });
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual([messages(w.rows(batchId)), w.cloud.requests.length], [[OTHER_ACCOUNT], 0]);
  await assert.rejects(w.exporter.retry(row!.id), { message: OTHER_ACCOUNT });
  w.library.updateExport(row!.id, { status: "stopped", remote: { jobId: "x", key: "k", cancel: "pending" } });
  const next = await restarted(w);
  await next.idle();
  assert.deepEqual([w.rows(batchId)[0]!.remote!.cancel, w.cloud.requests.length], ["pending", 0]);
}));

test("the account's waiting photos and unsent cancels are counted for the sign-out question", cloudWorld(async (w) => {
  assert.deepEqual(w.exporter.cloudWaits(), { photos: 0, cancels: 0 });
  const { id } = await onServer(w);
  w.exporter.pause();
  w.send([w.healed("B.jpg"), w.healed("C.jpg")]);
  assert.deepEqual(w.exporter.cloudWaits(), { photos: 3, cancels: 0 });
  w.cloud.down = true;
  await w.exporter.cancel(id);
  await until(() => w.library.export(id)!.status === "stopped");
  assert.deepEqual(w.exporter.cloudWaits(), { photos: 2, cancels: 1 });
  w.signIn(B);
  assert.deepEqual(w.exporter.cloudWaits(), { photos: 0, cancels: 0 });
  w.time.held = false;
}));

test("a licence that is read before the queue has recovered starts nothing", cloudWorld(async (w) => {
  w.signIn(null);
  await w.exporter.close();
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: w.healed("A.jpg"), kind: "export", templateId: null, template: jpeg().body, retouch: null, raw: null, engine: "retouch4me",
    selection: null, remote: { account: A },
  }]);
  const next = w.restart();
  w.signIn(A);
  await next.idle();
  assert.deepEqual([w.library.export(row!.id)!.status, w.cloud.requests.length], ["waiting", 0]);
  await next.recover();
  assert.equal(next.paused, true);
}));

test("cloud rows have a limit of their own and never hold our engine's rows up", cloudWorld(async (w) => {
  w.time.held = true;
  const cloud = w.send(Array.from({ length: 6 }, (_, i) => w.healed(`c${i}.jpg`)));
  const local = w.exporter.exportPhotos([w.photo("a.jpg"), w.photo("b.jpg")], jpeg(), "local");
  await until(() => statuses(w.rows(local)).every((status) => status === "done") && w.time.sleeps.length === 4);
  assert.deepEqual(statuses(w.rows(cloud)), ["working", "working", "working", "working", "waiting", "waiting"]);
  w.time.held = false;
  await w.exporter.idle();
  assert.deepEqual(statuses(w.rows(cloud)), Array(6).fill("done"));
}));

for (const [most, expected] of [[undefined, 4], [0, 1], [2.9, 2], [8, 8], [50, 8]] as const) {
  test(`1 to 8 cloud rows run at once: ${most ?? "nothing said"} is ${expected}`, cloudWorld(async (w) => {
    w.time.held = true;
    const batchId = w.send(Array.from({ length: 10 }, (_, i) => w.healed(`${i}.jpg`)));
    await until(() => w.time.sleeps.length === expected);
    assert.equal(statuses(w.rows(batchId)).filter((status) => status === "working").length, expected);
    w.time.held = false;
    await w.exporter.idle();
    assert.deepEqual(statuses(w.rows(batchId)), Array(10).fill("done"));
  }, { most }));
}

test("our engine's rows that run do not hold cloud rows up", cloudWorld(async (w) => {
  const go = join(w.dir, "go");
  const local = w.exporter.exportPhotos([w.photo("a.jpg", { hold: go })], jpeg(), "local");
  w.time.held = true;
  const cloud = w.send([w.healed("c.jpg")]);
  await until(() => w.cloud.jobs.size === 1);
  assert.deepEqual([statuses(w.rows(local)), statuses(w.rows(cloud))], [["working"], ["working"]]);
  w.time.held = false;
  writeFileSync(go, "");
  await w.exporter.idle();
  assert.deepEqual([statuses(w.rows(local)), statuses(w.rows(cloud))], [["done"], ["done"]]);
}));

test("a row without tools that was queued by hand with a wrong engine never reaches our engine with tools", cloudWorld(async (w) => {
  // A cloud row with settings of our own engine, as nothing in the app writes one.
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: w.healed("A.jpg"), kind: "export", templateId: null, template: jpeg().body, retouch: HEAL, raw: null, engine: "retouch4me", selection: null,
  }]);
  w.exporter.resume();
  await until(() => w.library.export(row!.id)!.status === "failed");
  await w.exporter.idle();
  assert.deepEqual([w.started(), w.spent], [[], []]);
}));
