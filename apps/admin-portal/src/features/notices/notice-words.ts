export type NoticeWhere = "website" | "app" | "both";
export type NoticeLevel = "info" | "warning";
export type NoticeState = "Showing" | "Scheduled" | "Ended" | "Hidden";

export type Notice = {
  id: string;
  title: string;
  body: string;
  where: NoticeWhere;
  level: NoticeLevel;
  startsAt: string | null;
  endsAt: string | null;
  publishedAt: string | null;
  isActive: boolean;
};

// Sri Lanka time is UTC+05:30 all year (no daylight saving), so this never depends on the computer's time zone.
const COLOMBO_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");

/** A server time as Sri Lanka time for a `datetime-local` box: `2026-12-19T14:05`; empty when there is none. */
export function toColomboInput(iso: string | null): string {
  if (!iso) return "";
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "";
  const c = new Date(instant.getTime() + COLOMBO_OFFSET_MS);
  return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())}T${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}`;
}

/** What was typed in a `datetime-local` box, read as Sri Lanka time: `2026-12-19T14:05:00+05:30`; null when empty. */
export function fromColomboInput(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  return `${match[1]}T${match[2]}:${match[3] ?? "00"}+05:30`;
}

export function noticeState(notice: Pick<Notice, "isActive" | "startsAt" | "endsAt">, now: Date): NoticeState {
  if (!notice.isActive) return "Hidden";
  if (notice.startsAt && new Date(notice.startsAt).getTime() > now.getTime()) return "Scheduled";
  if (notice.endsAt && new Date(notice.endsAt).getTime() <= now.getTime()) return "Ended";
  return "Showing";
}

export const whereLabel = (where: NoticeWhere): string =>
  where === "website" ? "Website" : where === "app" ? "App" : "Website and app";

export const levelLabel = (level: NoticeLevel): string => (level === "warning" ? "Warning" : "Info");
