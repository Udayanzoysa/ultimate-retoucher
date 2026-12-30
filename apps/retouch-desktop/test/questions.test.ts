import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { applyQuestion, leaveGuard, premiumQuestion, quitQuestion, saveBackQuestion, signOutQuestion, type Question } from "../src/main/questions.ts";
import { PROCESSING_NAMES } from "../src/renderer/processing-names.ts";
import { reasonText } from "../src/shared/catalogue.ts";

/** A folder on this computer, and the photos of these names in it as the main process has them: `path` is the file Save back replaces. */
const folder = (...names: string[]) => join(resolve("/"), ...names);
const photosIn = (where: string, ...names: string[]) =>
  names.map((name) => ({ path: join(where, name), snapshotPath: join(folder("app data", "snapshots", "id"), name) }));
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `IMG_${i + 1}-Edit.tif`);

const REPLACED = "These files themselves are replaced:";
const ORIGINALS = "If one of them is your original, press Cancel and use Export, which makes a new file.";
const STANDARD = "Processing: Standard, on this computer.";

test("Save back names the file and its folder, says that this file itself is replaced, and what to do with an original", () => {
  const ana = folder("Weddings", "Ana");
  assert.deepEqual(saveBackQuestion(photosIn(ana, "Wedding-001.tif"), []), {
    type: "question",
    title: "Save back to Lightroom",
    message: "Replace this file with the photo from Ultimate Retoucher?",
    detail: [
      "This file itself is replaced:",
      ana,
      "•  Wedding-001.tif",
      "",
      "If this is your original, press Cancel and use Export, which makes a new file.",
      "",
      STANDARD,
    ].join("\n"),
    buttons: ["Save back", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  assert.equal(STANDARD, `Processing: ${PROCESSING_NAMES.local}, on this computer.`, "the name the window uses");
});

test("Save back names the files of several photos under their folders", () => {
  const [ana, masters] = [folder("Weddings", "Ana"), folder("Masters")];
  const [one, two] = photosIn(ana, "IMG_7-Edit.tif", "IMG_8-Edit.tif");
  const question = saveBackQuestion([one!, ...photosIn(masters, "Album.psd"), two!], []);
  assert.equal(question.message, "Replace these 3 files with the photos from Ultimate Retoucher?");
  assert.equal(question.detail, [
    REPLACED, ana, "•  IMG_7-Edit.tif", "•  IMG_8-Edit.tif", masters, "•  Album.psd", "", ORIGINALS, "", STANDARD,
  ].join("\n"));
});

test("Save back of many photos names 8 files and says how many more", () => {
  const ana = folder("Weddings", "Ana");
  const question = saveBackQuestion(photosIn(ana, ...numbered(1200)), []);
  assert.equal(question.message, "Replace these 1,200 files with the photos from Ultimate Retoucher?");
  assert.equal(question.detail, [
    REPLACED, ana, ...numbered(8).map((name) => `•  ${name}`), "•  and 1,192 more", "", ORIGINALS, "", STANDARD,
  ].join("\n"));
  assert.ok(!saveBackQuestion(photosIn(ana, ...numbered(8)), []).detail!.includes("more"), "8 files are all named");
});

test("Save back never hides a folder behind the files of another one", () => {
  // An original from another folder at the end of a long list is what the customer must see.
  const [ana, masters] = [folder("Weddings", "Ana"), folder("Masters")];
  assert.equal(saveBackQuestion([...photosIn(ana, ...numbered(30)), ...photosIn(masters, "Album.psd")], []).detail, [
    REPLACED, ana, ...numbered(7).map((name) => `•  ${name}`), "•  and 23 more", masters, "•  Album.psd", "", ORIGINALS, "", STANDARD,
  ].join("\n"));
  // Of more than 5 folders the rest is counted: the box must fit a small screen.
  const folders = Array.from({ length: 10 }, (_, i) => folder("Shoots", `Day ${i + 1}`));
  assert.equal(saveBackQuestion(folders.flatMap((where) => photosIn(where, "a.tif", "b.tif")), []).detail, [
    REPLACED,
    ...folders.slice(0, 3).flatMap((where) => [where, "•  a.tif", "•  b.tif"]),
    ...folders.slice(3, 5).flatMap((where) => [where, "•  a.tif", "•  and 1 more"]),
    "and 10 more files in 5 other folders", "", ORIGINALS, "", STANDARD,
  ].join("\n"));
  assert.match(saveBackQuestion(folders.slice(0, 6).flatMap((where) => photosIn(where, "a.tif")), []).detail!, /\nand 1 more file in 1 other folder\n/);
});

test("Save back shortens a very long name or folder in its middle, so its start and its end can be read", () => {
  const where = folder("Clients", ...Array.from({ length: 9 }, (_, i) => "x".repeat(25) + i), "Selects");
  const [, long, name] = saveBackQuestion(photosIn(where, `Ana and Ravi ${"📷".repeat(100)}-Edit-2.tif`), []).detail!.split("\n");
  assert.equal([...long!].length, 100);
  assert.ok(long!.startsWith(folder("Clients", "xxx")) && long!.includes("…") && long!.endsWith(join("x8", "Selects")), long);
  assert.equal([...name!].length, "•  ".length + 55);
  assert.match(name!, /^•  Ana and Ravi 📷+…📷+-Edit-2\.tif$/u);
  // Names that fit are left as they are.
  const fits = `${"n".repeat(51)}.tif`;
  assert.ok(saveBackQuestion(photosIn(folder("Ana"), fits), []).detail!.includes(`•  ${fits}\n`));
});

test("Save back says which ticked tools will not be applied, with the reason", () => {
  assert.equal(saveBackQuestion(photosIn(folder("Ana"), "a.tif", "b.tif", "c.tif"), [
    { id: "heal", reason: "amount_zero", photos: 1 }, { id: "mattifier", reason: "not_on_engine", photos: 3 }, { id: "fabric", reason: "no_marks", photos: 1200 },
  ]).detail, [
    REPLACED, folder("Ana"), "•  a.tif", "•  b.tif", "•  c.tif", "", ORIGINALS, "", STANDARD,
    "",
    "Ticked, but not applied:",
    `Heal, 1 photo. ${reasonText("amount_zero")}`,
    "Mattifier, 3 photos. Not available with Standard processing yet.",
    `Fabric, 1,200 photos. ${reasonText("no_marks")}`,
  ].join("\n"));
  assert.equal(PROCESSING_NAMES.local, "Standard", "one name for the processing in this box");
});

test("Apply to many photos asks first and says what is kept", () => {
  assert.deepEqual(applyQuestion(999), {
    type: "question", title: "Apply to other photos",
    message: "Apply these tools to 999 photos? Their own spots, marks and masks are kept.",
    buttons: ["Apply", "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
  });
  assert.equal(applyQuestion(1200).message, "Apply these tools to 1,200 photos? Their own spots, marks and masks are kept.");
  assert.equal(applyQuestion(1).message, "Apply these tools to 1 photo? Its own spots, marks and masks are kept.");
});

test("Sign out of this computer asks first", () => {
  assert.deepEqual(signOutQuestion({ photos: 0, cancels: 0 }), {
    type: "warning", title: "Sign out of this computer", message: "Sign out of this computer?",
    detail: "This frees the place on your licence. The next free place is possible after 24 hours.",
    buttons: ["Sign out", "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
  });
});

test("Sign out says what waits for Retouch4me Cloud", () => {
  const said = (photos: number, cancels: number) => signOutQuestion({ photos, cancels }).detail!.split("\n").slice(1);
  const place = " A photo that was not sent yet goes on once this computer has its place on the licence again.";
  assert.deepEqual(said(3, 0), ["3 photos are waiting for Retouch4me Cloud. They go on when you sign in again with this account." + place]);
  assert.deepEqual(said(1, 0), ["1 photo is waiting for Retouch4me Cloud. It goes on when you sign in again with this account." + place]);
  // A cancel needs no place.
  assert.deepEqual(said(0, 1), ["1 cancel is waiting for Retouch4me Cloud. It goes on when you sign in again with this account."]);
  assert.deepEqual(said(1200, 2), ["1,200 photos and 2 cancels are waiting for Retouch4me Cloud. They go on when you sign in again with this account." + place]);
});

test("quitting with exports still to do asks first", () => {
  assert.deepEqual(quitQuestion(4, false), {
    type: "warning",
    message: "4 exports haven’t finished. Quit anyway?",
    buttons: ["Quit", "Keep working"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  assert.equal(quitQuestion(1200, false).message, "1,200 exports haven’t finished. Quit anyway?");
  assert.equal(quitQuestion(1, false).message, "1 export hasn’t finished. Quit anyway?");
});

test("quitting with a paused queue says the exports stay in it", () => {
  assert.deepEqual(quitQuestion(4, true), {
    type: "warning",
    message: "The export is paused. Quit anyway?",
    detail: "4 exports haven’t finished. They stay in the queue and continue after you press Resume.",
    buttons: ["Quit", "Keep working"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  assert.equal(quitQuestion(1, true).detail, "1 export hasn’t finished. It stays in the queue and continues after you press Resume.");
});

test("the guard asks the question of a paused queue while it is paused", () => {
  const asked: Question[] = [];
  const guard = leaveGuard({ unfinished: () => 2, paused: () => true, ask: async (question) => { asked.push(question); return false; }, log: () => undefined });
  guard(event(), () => assert.fail("not left"));
  assert.deepEqual(asked, [quitQuestion(2, true)]);
});

/** A close or quit event, and what the guard did with it. */
const event = () => {
  const e = { prevented: false, preventDefault: () => { e.prevented = true; } };
  return e;
};

test("closing or quitting with exports still to do asks once, and Keep working stays", async () => {
  let unfinished = 2;
  const asked: Question[] = [];
  let answer!: (yes: boolean) => void;
  const left: string[] = [];
  const guard = leaveGuard({
    unfinished: () => unfinished,
    paused: () => false,
    ask: (question) => { asked.push(question); return new Promise((resolve) => { answer = resolve; }); },
    log: () => assert.fail("nothing to log"),
  });

  const close = event();
  guard(close, () => left.push("close"));
  const quit = event(); // the app quits while the question is open: no second question
  guard(quit, () => left.push("quit"));
  assert.deepEqual([close.prevented, quit.prevented], [true, true]);
  assert.deepEqual(asked.map((q) => q.message), ["2 exports haven’t finished. Quit anyway?"]);

  answer(false); // Keep working
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(left.length, 0);

  unfinished = 1;
  const again = event();
  guard(again, () => left.push("close"));
  assert.equal(again.prevented, true);
  assert.equal(asked.at(-1)!.message, "1 export hasn’t finished. Quit anyway?");
  answer(true); // Quit
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(left, ["close"]);

  // Once the customer said Quit, the close and quit that follow go ahead without a question.
  const after = event();
  guard(after, () => assert.fail("not asked again"));
  assert.equal(after.prevented, false);
  assert.equal(asked.length, 2);
});

test("closing with nothing left to export does not ask", () => {
  const guard = leaveGuard({ unfinished: () => 0, paused: () => false, ask: () => assert.fail("no question"), log: () => undefined });
  const close = event();
  guard(close, () => assert.fail("the event itself goes ahead"));
  assert.equal(close.prevented, false);
});

test("a question that can't be shown keeps the app open and is logged", async () => {
  const logs: unknown[][] = [];
  let asks = 0;
  const guard = leaveGuard({ unfinished: () => 1, paused: () => false, ask: async () => { asks += 1; throw new Error("no window"); }, log: (...args) => logs.push(args) });
  const close = event();
  guard(close, () => assert.fail("not left"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(close.prevented, true);
  assert.equal(logs.length, 1);
  guard(event(), () => assert.fail("not left")); // and it can ask again
  assert.equal(asks, 2);
});

test("Premium confirmation shows the quoted credit cost, uses the app's Premium name and says which other company gets the photo", () => {
  assert.equal(premiumQuestion(1, false).detail,
    "1 Premium credit will be deducted for processing this photo. Your photo will be uploaded and sent to a third-party processor (Retouch4me Cloud).");
  assert.match(premiumQuestion(2, false).detail!, /^2 Premium credits will be deducted/);
  assert.match(premiumQuestion(0, false).detail!, /^This photo requires 0 Premium credits\. .*third-party processor/);
  // Simulated processing sends the photo to no other company.
  assert.equal(premiumQuestion(2, true).detail, "Test quote: 2 Premium credits. Processing is simulated in this preview.");
  assert.equal(premiumQuestion(2, false).defaultId, 1);
});
