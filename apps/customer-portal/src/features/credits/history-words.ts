import type { Transaction } from "../../components/customer-data.ts";

const numbers = new Intl.NumberFormat("en-LK");

const titles: Record<string, string> = {
  order: "Bought credits",
  top_up: "Bought credits (bank slip)",
  trial: "Free trial credits",
  staff_grant: "Credits added by Ultimate Retoucher",
  refund: "Credits taken back after a refund",
  app_hold: "Set aside for an app export",
  app_export: "App export",
  app_release: "Returned: app export not finished",
  studio_hold: "Set aside for a Studio edit",
  studio_charge: "Studio edit",
  studio_release: "Returned: Studio edit not finished",
  offline_hold: "Set aside for offline exports",
  offline_release: "Returned: offline credits not used",
};

type Entry = Pick<Transaction, "kind" | "amount" | "balanceDelta">;

/** One credit-history row in plain words: what happened and how the available credits changed. */
export function historyLine(entry: Entry): { title: string; change: string } {
  const title = entry.kind === "adjustment"
    ? (entry.balanceDelta < 0 ? "Credits removed by support" : "Credits added by support")
    : titles[entry.kind] ?? "Credit change";
  if (entry.kind === "app_export" || entry.kind === "studio_charge") return { title, change: `${numbers.format(entry.amount)} used` };
  const delta = entry.balanceDelta;
  const change = delta > 0 ? `+${numbers.format(delta)}` : delta < 0 ? `−${numbers.format(-delta)}` : "0";
  return { title, change };
}
