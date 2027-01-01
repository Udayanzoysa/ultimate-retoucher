import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { api, ApiError, onSignInEnded } from "@founders/api-client";
import { focusManager, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { sendChunk } from "../features/studio/api.ts";
import { displayError } from "../features/studio/display-error.ts";
import { askFailedAgain, askStaleAgain, pageQueries, sessionNews, signInEndedWords, takeOver } from "./auth-ended.ts";
import type { SessionUser } from "./customer-data.ts";

const settle = () => new Promise((done) => { setImmediate(done); });

function open(t: TestContext, pages: QueryClient, name: string, queryFn: () => Promise<string>) {
  t.after(new QueryObserver(pages, { queryKey: [name], queryFn }).subscribe(() => {}));
}

test("signed in again, the page asks for what it could not get, and for nothing else", async (t) => {
  const pages = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const asked: string[] = [];
  let ended = true;
  open(t, pages, "profile", async () => { asked.push("profile"); return "profile"; });
  open(t, pages, "credits", async () => {
    asked.push("credits");
    if (ended) throw new ApiError(403, "not_authenticated", signInEndedWords);
    return "credits";
  });
  await settle();
  assert.deepEqual([asked.splice(0), pages.getQueryState(["credits"])?.status], [["profile", "credits"], "error"]);
  ended = false;
  await askFailedAgain(pages);
  assert.deepEqual([asked, pages.getQueryState(["credits"])?.status], [["credits"], "success"]);
});

const customer: SessionUser = { id: "1", email: "a@example.test", fullName: "A", role: "customer", status: "active", emailVerified: true, plan: "free" };

test("the new session takes the place of the old one, and no older answer undoes that, in whichever moment it comes", async (t) => {
  for (const steps of ["not yet", 0, 1, 2, 3, 4, 5]) {
    const frame = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
    frame.setQueryData(["session"], { user: customer });
    let answer: (session: { user: null }) => void = () => {};
    t.after(new QueryObserver(frame, { queryKey: ["session"], queryFn: () => new Promise((done) => { answer = done; }) }).subscribe(() => {}));
    await settle();
    if (typeof steps === "number") answer({ user: null }); // It has just arrived, and is written some steps later.
    for (let step = 0; step < Number(steps); step += 1) await Promise.resolve();
    await takeOver(frame, new QueryClient(), ["session"], { user: customer });
    answer({ user: null });
    await settle();
    assert.deepEqual(frame.getQueryData(["session"]), { user: customer }, `steps: ${steps}`);
  }
});

test("what the page asked before the new sign-in is asked again, and its refusal does not bring the message back", async (t) => {
  let told = 0;
  let signedIn = false;
  t.after(onSignInEnded({ words: signInEndedWords, tell: () => { told += 1; } }));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const refuse: (() => void)[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, { signal }: RequestInit) => new Promise((done, fail) => {
    signal!.addEventListener("abort", () => fail(signal!.reason));
    if (signedIn) done(json("new"));
    else refuse.push(() => done(json({ code: "not_authenticated", message: "Authentication credentials were not provided." }, 403)));
  }));
  const pages = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
  pages.setQueryData(["balance"], "old");
  for (const name of ["balance", "never answered yet"]) {
    t.after(new QueryObserver(pages, { queryKey: [name], queryFn: ({ signal }) => api<string>("/x/", { signal }) }).subscribe(() => {}));
  }
  await settle();
  assert.equal(refuse.length, 2);
  signedIn = true;
  await takeOver(new QueryClient(), pages, ["session"], { user: customer });
  refuse.forEach((one) => one());
  await settle();
  assert.deepEqual([pages.getQueryData(["balance"]), pages.getQueryData(["never answered yet"]), told], ["new", "new", 0]);
});

test("signed in again in another tab, the page asks anew for what is old, as at every return, and once only", async (t) => {
  const pages = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  const asked: string[] = [];
  open(t, pages, "history", async () => { asked.push("history"); return "history"; });
  await settle();
  assert.deepEqual(asked.splice(0), ["history"]);
  await askStaleAgain(pages);
  assert.deepEqual(asked, ["history"]);
  assert.match(source("customer-shell.tsx"), /signingIn\.current = false;\s+closeAuth\(\);\s+void askStaleAgain\(customerQueries\);\s+\}, \[closeAuth, customerQueries, ended\]\);/);
});

test("once Sign in is pressed, “nobody is signed in” is no news: the page waits for an answer that names somebody", () => {
  const nobody = { user: null };
  const other = { user: { ...customer, id: "2" } };
  assert.deepEqual(sessionNews(nobody, true, { user: customer }), { user: customer, waiting: true });
  assert.deepEqual(sessionNews(nobody, true, { user: customer, waiting: true }), { user: customer, waiting: true });
  assert.equal(sessionNews(other, true, { user: customer, waiting: true }), other);
  // Not pressed, or nobody known: as ever.
  assert.equal(sessionNews(nobody, false, { user: customer }), nobody);
  assert.equal(sessionNews(nobody, true, undefined), nobody);
});

test("while it waits, the page asks for nothing at a return to the tab: a refusal would take its form away", async (t) => {
  const signingIn = { current: false };
  const pages = pageQueries({ queries: { retry: false } }, signingIn);
  pages.mount();
  t.after(() => pages.unmount());
  let asked = 0;
  open(t, pages, "profile", async () => String(asked += 1));
  const comesBack = async () => { focusManager.onFocus(); onlineManager.setOnline(false); onlineManager.setOnline(true); await settle(); };
  await settle();
  signingIn.current = true;
  await comesBack();
  assert.equal(asked, 1);
  signingIn.current = false;
  await comesBack();
  assert.ok(asked > 1, "as ever");
});

test("the words say what to do, and stay true after the sign-in", () => {
  assert.equal(signInEndedWords, "Your sign-in ended before this was done. Sign in, then try again.");
  assert.equal(displayError(new ApiError(403, "not_authenticated", signInEndedWords), "x"), signInEndedWords);
});

test("a piece of a RAW upload tells it too: it reads its answer itself", async (t) => {
  let told = 0;
  t.after(onSignInEnded({ words: signInEndedWords, tell: () => { told += 1; } }));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  t.mock.method(globalThis, "fetch", async (url: string) => url.endsWith("/auth/csrf/")
    ? json({ csrfToken: "key" }) : json({ code: "not_authenticated", message: "Authentication credentials were not provided." }, 403));
  await assert.rejects(sendChunk("u1", 0, new Blob(["x"])), { code: "not_authenticated", message: signInEndedWords });
  assert.equal(told, 1);
});

/** The frame and the window can’t be drawn in these tests, so they read their lines. */
const source = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

test("the frame listens while a page is open, and says it only to a customer who did not press Sign out", () => {
  const shell = source("customer-shell.tsx");
  assert.match(source("auth-ended.ts"), /useEffect\(\(\) => onSignInEnded\(\{ words: signInEndedWords, tell: \(\) => setEnded\(true\) \}\), \[\]\);/);
  assert.match(shell, /\{ended && !loggingOut && <AuthEndedNote onSignIn=\{signInAgain\} \/>\}/);
  assert.ok(shell.indexOf("<AuthEndedNote") > shell.indexOf("if (!activeCustomer) return ("), "no message without a customer");
  assert.match(source("auth-ended-note.tsx"), /role="alert"/);
});

test("the message goes with the next answer that names somebody, and then the failed parts are asked again", () => {
  assert.match(source("auth-ended.ts"), /useEffect\(\(\) => \{ if \(!waiting\) setEnded\(false\); \}, \[answeredAt, waiting\]\);/);
  const shell = source("customer-shell.tsx");
  assert.match(shell, /const ended = useSignInEnded\(session\.dataUpdatedAt, session\.data\?\.waiting\);/);
  assert.match(shell, /if \(!ended\) void askFailedAgain\(customerQueries\); \}, \[customerQueries, ended\]\);/);
});

test("a message never takes the page away: only the session’s own answer does", () => {
  const shell = source("customer-shell.tsx");
  assert.match(shell, /if \(session\.isSuccess && !user\) \{/);
  assert.doesNotMatch(shell, /ended[^;\n]*(router\.|refetch|location)/);
});

test("the press on Sign in makes the page wait, until an answer names somebody: then its window goes, and it waits no more", () => {
  const shell = source("customer-shell.tsx");
  assert.match(shell, /\.then\(\(answer\) => sessionNews\(answer, signingIn\.current, queryClient\.getQueryData\(sessionKey\)\)\)/);
  assert.match(shell, /useMemo\(\(\) => pageQueries\(queryClient\.getDefaultOptions\(\), signingIn\), \[queryClient, user\?\.id\]\);/);
  assert.match(shell, /signingIn\.current = true;\s+openAuth\(/);
  assert.match(shell, /if \(ended \|\| !signingIn\.current\) return;\s+signingIn\.current = false;\s+closeAuth\(\);/);
});

test("Sign out after the sign-in has ended is done, not refused", () => {
  assert.match(source("customer-shell.tsx"), /api\("\/auth\/logout\/", \{ method: "POST" \}\)\.catch\(\(error\) => \{ if \(!isSignInEnded\(error\)\) throw error; \}\);/);
});

test("signed in again in the window, the page under it stays and takes the new session over", () => {
  assert.match(source("customer-shell.tsx"), /openAuth\("signin", \{ next, onSignedIn: \((\w+)\) => void takeOver\(queryClient, customerQueries, sessionKey, \1\) \}\);/);
  const modal = source("auth-modal.tsx");
  // By password, or found signed in already: the same way in.
  assert.equal(modal.match(/\benter\(/g)?.length, 2);
  assert.match(modal, /if \(onSignedIn\) onSignedIn\(session\);\s+else router\.replace\(/);
  // A new account goes to its code page, and the frame must not keep the customer before.
  assert.match(modal, /onSignedIn\?\.\(session\);\s+router\.replace\(destination\);/);
});

test("a page that waited under the window is forgotten with the window", () => {
  const modal = source("auth-modal.tsx");
  assert.equal(modal.match(/setActiveMode\(null\);\s+setRequested\(\{\}\);/g)?.length, 3);
  assert.match(modal, /setRequested\(\{ next \}\);/);
});

test("the window forgets the password once it was right: it opens again over pages of a customer", () => {
  const modal = source("auth-modal.tsx");
  assert.match(modal, /"\/auth\/login\/"[^;]+;\s+setLoginPassword\(""\);/);
  assert.match(modal, /setRegPassword\(""\);\s+setRegConfirm\(""\);/);
});
