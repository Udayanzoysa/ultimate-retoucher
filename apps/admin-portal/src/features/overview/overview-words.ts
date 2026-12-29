import { formatMoney, simulatedBilling } from "../../shared/format.ts";
import { canSee, type Area, type StaffRole } from "../../shared/roles.ts";

export type OverviewStats = {
  salesToday: { amount: string; currency: string };
  creditsUsedToday: number;
  activeComputers7d: number;
  bankSlipsWaiting: number;
  customers: number;
  reviewJobs: number;
  billingSimulated?: boolean;
};

export type OverviewCard = { label: string; value: string; to: string | null; note?: string };
export type OverviewPanel = "bankSlips" | "errorReports" | "jobs";

const count = (n: number) => new Intl.NumberFormat("en-US").format(n);

/** Today’s numbers; a card links to its page only when the role can open that page. */
export function overviewCards(stats: OverviewStats, role: StaffRole): OverviewCard[] {
  const link = (area: Area, to: string) => (canSee(role, area) ? to : null);
  const cards: OverviewCard[] = [
    { label: "Sales today", value: formatMoney(stats.salesToday.amount, stats.salesToday.currency), to: link("reports", "/reports") },
    { label: "Credits used today", value: count(stats.creditsUsedToday), to: link("credits", "/credits"), ...simulatedBilling(stats) },
    { label: "Active computers (7 days)", value: count(stats.activeComputers7d), to: link("licences", "/licences") },
    { label: "Bank slips waiting", value: count(stats.bankSlipsWaiting), to: link("payments", "/payments/bank-slips?status=pending") },
    { label: "Customers", value: count(stats.customers), to: link("customers", "/customers") },
  ];
  // Last, and only for the roles that see jobs.
  if (canSee(role, "jobs")) cards.push({ label: "Needs review", value: count(stats.reviewJobs), to: "/jobs?status=needs_review" });
  return cards;
}

/** The lists under the cards: each one belongs to an area the role can open. */
export function overviewPanels(role: StaffRole): OverviewPanel[] {
  const panels: [OverviewPanel, Area][] = [["bankSlips", "payments"], ["errorReports", "errorReports"], ["jobs", "jobs"]];
  return panels.filter(([, area]) => canSee(role, area)).map(([panel]) => panel);
}
