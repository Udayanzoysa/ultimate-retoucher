import { planWords, type Plan } from "./plan-words";

/** The account's plan. It only names the plan: nothing here leads to a purchase. */
export function PlanBadge({ plan }: { plan: Plan }) {
  const words = planWords(plan);
  return <span className="plan-badge" role="img" aria-label={`Plan: ${words}`}>{words}</span>;
}
