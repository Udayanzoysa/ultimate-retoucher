export type Plan = "free" | "pro";

export function planWords(plan: Plan): "Free" | "Pro" {
  return plan === "pro" ? "Pro" : "Free";
}
