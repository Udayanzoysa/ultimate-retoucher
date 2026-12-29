"use client";

import { api } from "@founders/api-client";
import { useQuery } from "@tanstack/react-query";
import { Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { focusAfterDismiss, noticesToShow, type Notice } from "./notice-words";

const storageKey = "ur.dismissedNotices";

function readDismissed(): Set<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function Notices() {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const notices = useQuery({
    queryKey: ["notices", "website"],
    queryFn: ({ signal }) => api<Notice[]>("/notices/?where=website", { signal }),
    refetchOnWindowFocus: "always",
  });

  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<{ id: string | null } | null>(null);

  useEffect(() => setDismissed(readDismissed()), []);

  // After a dismiss the clicked button is gone: move focus on so keyboard users keep their place.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const button = pending.id ? buttons.current.get(pending.id) : undefined;
    if (button) return button.focus();
    const heading = document.querySelector<HTMLElement>("h1");
    if (heading) {
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus();
    }
  }, [dismissed]);

  function dismiss(id: string, shownIds: string[]) {
    pendingFocus.current = { id: focusAfterDismiss(shownIds, id) };
    const next = new Set(readDismissed()).add(id);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // Private browsing: the notice is hidden until the page reloads.
    }
    setDismissed(next);
  }

  if (!notices.isSuccess || !Array.isArray(notices.data)) return null;
  const shown = noticesToShow(notices.data, dismissed);
  if (!shown.length) return null;
  return (
    <div className="notices" aria-label="Notices">
      {shown.map((notice) => {
        const Icon = notice.level === "warning" ? TriangleAlert : Info;
        return (
          <div key={notice.id} className={`notice notice-${notice.level}`} role={notice.level === "warning" ? "alert" : "status"}>
            <Icon size={17} aria-hidden="true" />
            <p><strong>{notice.level === "warning" ? "Important: " : "Notice: "}{notice.title}</strong>{notice.body ? ` ${notice.body}` : ""}</p>
            <button type="button" className="icon-button" aria-label={`Dismiss notice: ${notice.title}`} ref={(element) => { if (element) buttons.current.set(notice.id, element); else buttons.current.delete(notice.id); }} onClick={() => dismiss(notice.id, shown.map((item) => item.id))}><X size={16} aria-hidden="true" /></button>
          </div>
        );
      })}
    </div>
  );
}
