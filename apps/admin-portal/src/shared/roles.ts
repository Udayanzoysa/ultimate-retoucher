export type StaffRole = "owner" | "finance" | "support";
export type Area = "overview" | "customers" | "payments" | "credits" | "licences" | "prices" | "reports" | "usage"
  | "releases" | "notices" | "errorReports" | "staff" | "audit" | "jobs";

const O: StaffRole = "owner", F: StaffRole = "finance", S: StaffRole = "support";

// The role table of the database plan (section 6). The server checks every call too.
const menu: { area: Area; label: string; to: string; see: StaffRole[]; change: StaffRole[] }[] = [
  { area: "overview", label: "Overview", to: "/", see: [O, F, S], change: [] },
  { area: "customers", label: "Customers", to: "/customers", see: [O, F, S], change: [O, S] },
  { area: "payments", label: "Payments", to: "/payments", see: [O, F], change: [O, F] },
  { area: "credits", label: "Credits", to: "/credits", see: [O, F], change: [O, F] },
  { area: "licences", label: "Licences & computers", to: "/licences", see: [O, S], change: [O, S] },
  { area: "prices", label: "Prices", to: "/prices", see: [O, F], change: [O] },
  { area: "reports", label: "Reports", to: "/reports", see: [O, F], change: [] },
  { area: "usage", label: "Usage", to: "/usage", see: [O, F], change: [] },
  { area: "releases", label: "App releases", to: "/releases", see: [O], change: [O] },
  { area: "notices", label: "Notices", to: "/notices", see: [O, S], change: [O, S] },
  { area: "errorReports", label: "Error reports", to: "/error-reports", see: [O, S], change: [O, S] },
  { area: "staff", label: "Staff", to: "/staff", see: [O], change: [O] },
  { area: "audit", label: "Audit log", to: "/audit", see: [O], change: [] },
  { area: "jobs", label: "Website editor jobs", to: "/jobs", see: [O, S], change: [O, S] },
];

const entry = (area: Area) => menu.find((item) => item.area === area);

export function staffRole(value: string | null | undefined): StaffRole | null {
  const word = (value ?? "").toLowerCase();
  return word === "owner" || word === "finance" || word === "support" ? word : null;
}

export const canSee = (role: StaffRole, area: Area) => entry(area)?.see.includes(role) ?? false;
export const canChange = (role: StaffRole, area: Area) => entry(area)?.change.includes(role) ?? false;
export const canGiveFreeLicence = (role: StaffRole) => role === "owner";
/** Give or end Pro. */
export const canChangePlan = (role: StaffRole) => role === "owner";
/** Settle a job that needs review; the only change anyone makes to a job. */
export const canReconcile = (role: StaffRole) => canChange(role, "jobs");

export function roleLabel(value: string): string {
  const role = staffRole(value);
  return role ? role[0].toUpperCase() + role.slice(1) : "—";
}

export const menuFor = (role: StaffRole) =>
  menu.filter((item) => item.see.includes(role)).map(({ area, label, to }) => ({ area, label, to }));
