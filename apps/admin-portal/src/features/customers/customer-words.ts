import { canChange, canGiveFreeLicence, type StaffRole } from "../../shared/roles.ts";

export type StatusFilter = "all" | "active" | "suspended";
export type CustomerAction = "suspend" | "reactivate" | "freeLicence";

export const statusFilters: StatusFilter[] = ["all", "active", "suspended"];

export const statusFilter = (value: string | null): StatusFilter =>
  value === "active" || value === "suspended" ? value : "all";

/** The list address on the server; an empty search and the "all" filter are left out. */
export function customersPath({ search, status, page }: { search: string; status: string; page: number }): string {
  const parts = [`page=${page}`];
  const text = search.trim();
  if (text) parts.push(`search=${encodeURIComponent(text)}`);
  if (status === "active" || status === "suspended") parts.push(`status=${status}`);
  return `/admin/customers/?${parts.join("&")}`;
}

/** The buttons a staff member gets on a customer's page. */
export function customerActions(role: StaffRole, status: "active" | "suspended"): CustomerAction[] {
  const actions: CustomerAction[] = [];
  if (canChange(role, "customers")) actions.push(status === "active" ? "suspend" : "reactivate");
  if (canGiveFreeLicence(role)) actions.push("freeLicence");
  return actions;
}

export const actionDone: Record<CustomerAction, string> = {
  suspend: "Account suspended.",
  reactivate: "Account reactivated.",
  freeLicence: "Free licence given.",
};
