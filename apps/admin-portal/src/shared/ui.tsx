import { AlertCircle, ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, CircleDot, Clock3, Inbox } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NoAccess } from "./access.tsx";
import { errorWords, isNoAccess, isNotFound } from "./api-errors.ts";
import type { Page } from "./contracts";
import { focusIsLost } from "./return-focus.ts";

export const formatNumber = (number: number) => new Intl.NumberFormat("en-LK").format(number);
export { formatDate, formatMoney } from "./format.ts";
export const humanize = (word: string) => word.replace(/[_-]/g, " ").replace(/^[a-z]/, (letter) => letter.toUpperCase());
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—";

export function Logo() {
  return <div className="logo">
    <img className="logo__mark" src={`${import.meta.env.BASE_URL}assets/brand/ur-panel-64.png`} width={28} height={28} alt="" />
    <span><strong>Ultimate Retoucher</strong><small>Admin Console</small></span>
  </div>;
}

export function Header({ section, title, description, actions }: { section?: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="page-header">
    <div>
      {section && <p className="page-section">{section}</p>}
      <h1>{title}</h1>
      <p className="page-description">{description}</p>
    </div>
    {actions && <div className="header-actions">{actions}</div>}
  </header>;
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="back-link"><ArrowLeft size={15} />{children}</Link>;
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const good = ["active", "completed", "approved", "paid"].includes(status);
  const bad = ["failed", "rejected", "suspended", "cancelled"].includes(status);
  const pending = ["pending", "queued", "processing", "awaiting_payment", "started", "needs_review"].includes(status);
  const Icon = good ? CheckCircle2 : bad ? AlertCircle : pending ? Clock3 : CircleDot;
  return <span className={`status status--${good ? "good" : bad ? "bad" : pending ? "pending" : "neutral"}`}>
    <Icon size={13} strokeWidth={2.1} />{label ?? humanize(status)}
  </span>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <p role="alert" className="notice"><AlertCircle size={16} />{children}</p>;
}

/**
 * A success line. When the button that opened a dialog is gone afterwards (a freed place loses its buttons),
 * focus has fallen back to the page, so it moves here; if focus is on a control that survived, it stays there.
 * `watch` checks again when it changes, for a control that goes away only after the page is read again.
 */
export function Confirmation({ children, watch }: { children: string; watch?: string }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focusIsLost(document)) line.current?.focus();
  }, [children, watch]);
  return <p ref={line} role="status" tabIndex={-1} className="confirmation">{children}</p>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty">
    <span className="state-icon"><Inbox size={22} /></span>
    <h3>{title}</h3>
    {children && <p>{children}</p>}
  </div>;
}

export function LoadState({ error, retry, label = "Loading…" }: { error?: Error; retry: () => void; label?: string }) {
  if (isNoAccess(error)) return <NoAccess />;
  if (error) {
    return <div className="empty">
      <Notice>{errorWords(error)}</Notice>
      {!isNotFound(error) && <button className="button button--secondary" onClick={retry}>Try again</button>}
    </div>;
  }
  return <div className="loading" role="status"><span className="spinner" />{label}</div>;
}

export function PageControls<T>({ data }: { data: Page<T> }) {
  const [search, setSearch] = useSearchParams();
  const page = Number(search.get("page") || 1);
  const jump = (direction: number) => setSearch((previous) => {
    const next = new URLSearchParams(previous);
    next.set("page", String(page + direction));
    return next;
  });
  return <footer className="page-controls">
    <span>{formatNumber(data.count)} {data.count === 1 ? "record" : "records"}</span>
    <span className="page-buttons">
      <button className="icon-button" disabled={!data.previous} aria-label="Previous page" onClick={() => jump(-1)}><ChevronLeft size={18} /></button>
      <span>Page {page}</span>
      <button className="icon-button" disabled={!data.next} aria-label="Next page" onClick={() => jump(1)}><ChevronRight size={18} /></button>
    </span>
  </footer>;
}

export function usePageFilter() {
  const [search, setSearch] = useSearchParams();
  const page = Math.max(1, Number(search.get("page")) || 1);
  const status = search.get("status") || "all";
  return {
    page,
    status,
    setStatus: (value: string) => setSearch(value === "all" ? {} : { status: value }),
  };
}

export function Filters({ values, value, onChange, label, labels }: { values: readonly string[]; value: string; onChange: (value: string) => void; label: string; labels?: Record<string, string> }) {
  return <div className="filters" aria-label={label} role="group">
    {values.map((item) => <button type="button" key={item} aria-pressed={value === item} onClick={() => onChange(item)}>
      {labels?.[item] ?? humanize(item)}
    </button>)}
  </div>;
}

export function DataPanel({ title, description, actions, children }: { title?: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="panel">
    {(title || actions) && <header className="panel-head">
      <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{actions}
    </header>}
    {children}
  </section>;
}
