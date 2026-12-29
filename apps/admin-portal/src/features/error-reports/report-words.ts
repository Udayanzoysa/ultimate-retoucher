export type ReportStatus = "new" | "seen" | "closed";

export type ErrorReport = {
  id: string;
  appVersion: string;
  engineVersion: string;
  os: string;
  code: string;
  message: string;
  details: unknown;
  status: ReportStatus;
  createdAt: string;
  accountEmail: string | null;
  computerName: string | null;
  handledBy: string | null;
  handledAt: string | null;
};

export const reportStatusLabel = (status: ReportStatus): string =>
  status === "new" ? "New" : status === "seen" ? "Seen" : "Closed";

export function reportActions(status: ReportStatus): { to: ReportStatus; label: string }[] {
  if (status === "new") return [{ to: "seen", label: "Mark as seen" }, { to: "closed", label: "Close" }];
  if (status === "seen") return [{ to: "closed", label: "Close" }, { to: "new", label: "Mark as new" }];
  return [{ to: "new", label: "Reopen" }];
}

export function detailsText(details: unknown): string {
  if (details === null || details === undefined) return "No details.";
  if (typeof details === "object" && !Array.isArray(details) && Object.keys(details).length === 0) return "No details.";
  return JSON.stringify(details, null, 2);
}

/** The first line of a message that has text in it, for a table cell. */
export function firstLine(message: string): string {
  return message.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "—";
}
