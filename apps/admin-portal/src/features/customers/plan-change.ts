import type { CustomerPlan, Plan } from "../../shared/contracts.ts";
import { parseEndDay, type PlanAction } from "./plan-words.ts";

const wantedPlan: Record<PlanAction, Plan> = { give: "pro", end: "free" };

export type PlanResult =
  | { kind: "done"; plan: CustomerPlan }
  /** The plan is already as asked, so nothing (more) is sent. */
  | { kind: "already"; plan: CustomerPlan; error?: unknown }
  /** `plan` is the plan as it is now, or null when it could not be read either. */
  | { kind: "failed"; error: unknown; plan: CustomerPlan | null };

/**
 * One try to change a plan. Every Give Pro that reaches the server may add a grant, so when an earlier try
 * failed (`unsure`: its answer may only have been lost) the plan is read first, and a failed post is followed by a read.
 */
export async function changePlan(
  which: PlanAction, unsure: boolean, { read, post }: { read: () => Promise<CustomerPlan>; post: () => Promise<CustomerPlan> },
): Promise<PlanResult> {
  if (unsure) {
    try {
      const plan = await read();
      if (plan.plan === wantedPlan[which]) return { kind: "already", plan };
    } catch (error) {
      return { kind: "failed", error, plan: null };
    }
  }
  try {
    return { kind: "done", plan: await post() };
  } catch (error) {
    const plan = await read().catch(() => null);
    // A refused second Give Pro stays a failure, so the dialog shows the server’s message.
    const asAsked = plan?.plan === wantedPlan[which] && !isAlreadyPro(error);
    return asAsked ? { kind: "already", plan, error } : { kind: "failed", error, plan };
  }
}

const isAlreadyPro = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "already_pro");

/**
 * The end date of Give Pro, worked out once, when the dialog’s check accepts it. What is sent is that date, also when
 * the Sri Lanka day has turned meanwhile: the server then says why not.
 */
export function checkedEnd() {
  let endsAt: string | null = null;
  return {
    /** A line to show, or null when the date will do. */
    check(day: string, now: Date): string | null {
      const end = parseEndDay(day, now);
      if ("problem" in end) return end.problem;
      endsAt = end.endsAt;
      return null;
    },
    get endsAt() {
      return endsAt;
    },
  };
}

/** The line when the plan turned out to be as asked. */
export function alreadyWords(which: PlanAction): string {
  return which === "give" ? "This customer is Pro now. Check the end date under “Plan: Pro”." : "This customer is Free now.";
}
