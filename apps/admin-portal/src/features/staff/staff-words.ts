import type { StaffRole } from "../../shared/roles.ts";

export type StaffStatus = "active" | "suspended";

export type StaffMember = {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
  status: StaffStatus;
  twoStep: boolean;
  createdAt: string;
};

export type StaffAction = "role" | "suspend" | "reactivate" | "resetTwoStep";

export const roleChoices: StaffRole[] = ["owner", "finance", "support"];

const descriptions: Record<StaffRole, string> = {
  owner: "Everything, including prices, releases and staff.",
  finance: "Payments, credits, reports, and prices to read.",
  support: "Customers, licences and computers, notices and error reports.",
};

export const roleDescription = (role: StaffRole): string => descriptions[role];

/** What can be done to a member; nothing on your own row. */
export function staffActions(meId: string, member: { id: string; status: StaffStatus }): StaffAction[] {
  if (member.id === meId) return [];
  return ["role", member.status === "active" ? "suspend" : "reactivate", "resetTwoStep"];
}

export const staffErrorWords: Record<string, string> = {
  own_role: "You can’t change your own role or suspend yourself.",
  last_owner: "There must always be one active owner. Make someone else an owner first.",
};
