import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { CustomerPlan, Plan } from "../../shared/contracts.ts";
import { errorWords } from "../../shared/api-errors.ts";
import { alreadyWords, changePlan, checkedEnd } from "./plan-change.ts";
import type { PlanAction } from "./plan-words.ts";

const is = (plan: Plan): CustomerPlan => ({ plan, grants: [] });
const lost = new ApiError(0, "network_error", "x");
const refused = new ApiError(409, "already_pro", "This customer is already Pro. End Pro first to change the end date.");

/** Runs one try; each answer is given back once, in order, and an Error is thrown. The calls are listed. */
async function run(which: PlanAction, unsure: boolean, answers: (CustomerPlan | Error)[]) {
  const calls: string[] = [];
  const next = (name: string) => async () => {
    calls.push(name);
    const answer = answers.shift();
    if (!answer) throw new Error(`No answer left for ${name}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const result = await changePlan(which, unsure, { read: next("read"), post: next("post") });
  return { calls, result };
}

test("a first try posts once and gives back the plan in the answer", async () => {
  assert.deepEqual(await run("give", false, [is("pro")]), { calls: ["post"], result: { kind: "done", plan: is("pro") } });
  assert.deepEqual(await run("end", false, [is("free")]), { calls: ["post"], result: { kind: "done", plan: is("free") } });
});

test("a lost answer reads the plan, and a plan that did change is not sent again", async () => {
  assert.deepEqual(await run("give", false, [lost, is("pro")]), { calls: ["post", "read"], result: { kind: "already", plan: is("pro"), error: lost } });
  assert.deepEqual(await run("end", false, [lost, is("free")]), { calls: ["post", "read"], result: { kind: "already", plan: is("free"), error: lost } });
});

test("a failed try gives back its own error with the plan as it is now", async () => {
  assert.deepEqual((await run("give", false, [lost, is("free")])).result, { kind: "failed", error: lost, plan: is("free") });
  assert.deepEqual((await run("give", false, [lost, new Error("read failed")])).result, { kind: "failed", error: lost, plan: null });
});

test("after a failed try the plan is read before anything is posted again", async () => {
  assert.deepEqual(await run("give", true, [is("pro")]), { calls: ["read"], result: { kind: "already", plan: is("pro") } });
  assert.deepEqual(await run("give", true, [lost]), { calls: ["read"], result: { kind: "failed", error: lost, plan: null } });
  assert.deepEqual(await run("give", true, [is("free"), is("pro")]), { calls: ["read", "post"], result: { kind: "done", plan: is("pro") } });
});

test("a refused second Give Pro reads the plan again, and the dialog shows the server’s message", async () => {
  const { calls, result } = await run("give", false, [refused, is("pro")]);
  assert.deepEqual(calls, ["post", "read"]);
  // `failed` keeps the dialog open with the error; the plan read again sets the badge and the buttons.
  assert.deepEqual(result, { kind: "failed", plan: is("pro"), error: refused });
  assert.equal(errorWords(refused), "This customer is already Pro. End Pro first to change the end date.");
  // Refused for a grant that starts later: the plan is still Free, so the dialog stays with the message.
  assert.deepEqual((await run("give", false, [refused, is("free")])).result, { kind: "failed", error: refused, plan: is("free") });
});

test("a plan that is already as asked is said in plain words", () => {
  assert.equal(alreadyWords("give"), "This customer is Pro now. Check the end date under “Plan: Pro”.");
  assert.equal(alreadyWords("end"), "This customer is Free now.");
});

test("the end date the check accepted is the one sent, also when the day has turned since", () => {
  const end = checkedEnd();
  // 23:59 in Sri Lanka on 27 December: the last moment that day may still be chosen.
  assert.equal(end.check("2026-12-27", new Date("2026-12-27T18:29:00Z")), null);
  const sent = end.endsAt;
  assert.ok(sent);
  assert.equal(end.endsAt, sent, "nothing is worked out again when it is sent");
  assert.match(end.check("2026-12-27", new Date("2026-12-28T18:31:00Z")) ?? "", /./, "a day that is over is a problem to show");
  assert.equal(end.check("", new Date("2026-12-28T18:31:00Z")), null);
  assert.equal(end.endsAt, null, "no end date");
});
