import assert from "node:assert/strict";
import { test } from "node:test";
import { applyQuestion, leaveGuard, premiumQuestion, quitQuestion, saveBackQuestion, signOutQuestion, type Question } from "../src/main/questions.ts";
import { reasonText } from "../src/shared/catalogue.ts";

test("Save back asks before it replaces Lightroom’s copies", () => {
  assert.deepEqual(saveBackQuestion(3, []), {
    type: "question",
    title: "Save back to Lightroom",
    message: "Replace 3 photos in Lightroom with the copies here?",
    detail: "Processing: Ultimate Retoucher, on this computer. Lightroom’s copy of each photo is overwritten.",
    buttons: ["Save back", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  const many = saveBackQuestion(1200, [{ id: "heal", reason: "amount_zero", photos: 1100 }]);
  assert.match(`${many.message} ${many.detail}`, /^Replace 1,200 photos .*Heal, 1,100 photos\./s);
  assert.equal(saveBackQuestion(1, []).message, "Replace 1 photo in Lightroom with the copy here?");
});

test("Save back says which ticked tools will not be applied, with the reason", () => {
  assert.equal(saveBackQuestion(3, [
    { id: "heal", reason: "amount_zero", photos: 1 }, { id: "mattifier", reason: "not_on_engine", photos: 3 }, { id: "fabric", reason: "no_marks", photos: 2 },
  ]).detail, [
    "Processing: Ultimate Retoucher, on this computer. Lightroom’s copy of each photo is overwritten.",
    "",
    "Ticked, but not applied:",
    `Heal, 1 photo. ${reasonText("amount_zero")}`,
    `Mattifier, 3 photos. ${reasonText("not_on_engine")}`,
    `Fabric, 2 photos. ${reasonText("no_marks")}`,
  ].join("\n"));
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

test("Premium confirmation shows the quoted credit cost and uses the app's Premium name", () => {
  assert.equal(premiumQuestion(1, false).detail, "1 Premium credit will be deducted for processing this photo. Your photo will be uploaded for processing.");
  assert.match(premiumQuestion(2, false).detail!, /^2 Premium credits will be deducted/);
  assert.match(premiumQuestion(0, false).detail!, /^This photo requires 0 Premium credits/);
  assert.equal(premiumQuestion(2, true).detail, "Test quote: 2 Premium credits. Processing is simulated in this preview.");
  assert.equal(premiumQuestion(2, false).defaultId, 1);
});
