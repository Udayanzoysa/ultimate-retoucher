export type Notice = {
  id: string;
  title: string;
  body: string;
  level: "info" | "warning";
  startsAt: string | null;
  endsAt: string | null;
  publishedAt: string;
};

export function noticesToShow(notices: Notice[], dismissed: ReadonlySet<string>): Notice[] {
  return notices
    .filter((notice) => !dismissed.has(notice.id))
    .sort((a, b) => Number(b.level === "warning") - Number(a.level === "warning") || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

/** After a dismiss: the id whose dismiss button gets focus (next, else previous), or null for the page heading. */
export function focusAfterDismiss(ids: string[], dismissedId: string): string | null {
  const index = ids.indexOf(dismissedId);
  if (index === -1) return null;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}
