import { api, newIdempotencyKey } from "@founders/api-client";
import { ArrowRight, Search } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { Customer, CustomerProfile, Page } from "../../shared/contracts";
import { actionKey } from "../../shared/action-key.ts";
import { creditCount } from "../../shared/format.ts";
import { canChange, canSee } from "../../shared/roles.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { useStaff } from "../../shared/session.tsx";
import { BackLink, Confirmation, DataPanel, EmptyState, Filters, Header, initials, LoadState, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { AdjustCredits } from "../credits/adjust-credits.tsx";
import { CreditHistory, type CreditRow } from "../credits/credit-history.tsx";
import { AppSessionsSection, ComputersSection } from "../licences/computers.tsx";
import { LicenceCard } from "../licences/licence-card.tsx";
import { actionDone, customerActions, customersPath, statusFilter, statusFilters, type CustomerAction } from "./customer-words.ts";
import { PlanControl } from "./plan-control.tsx";

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = (params.get("search") ?? "").trim();
  const status = statusFilter(params.get("status"));
  const [typed, setTyped] = useState(search);
  const result = useEndpoint<Page<Customer>>(customersPath({ search, status, page }));

  function change(next: { search?: string; status?: string }) {
    const merged = new URLSearchParams(params);
    merged.delete("page");
    for (const [key, value] of Object.entries(next)) {
      if (value && value !== "all") merged.set(key, value); else merged.delete(key);
    }
    setParams(merged);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    change({ search: typed.trim() });
  }

  return <>
    <Header title="Customers" description="Find a customer, see their account and credits." />
    <DataPanel title="Customer accounts" actions={<Filters values={statusFilters} value={status} onChange={(value) => change({ status: value })} label="Filter customers by status" />}>
      <form className="panel-search" role="search" onSubmit={submit}>
        <label className="search-input"><Search size={17} aria-hidden="true" />
          <input aria-label="Email or name" placeholder="Email or name" maxLength={100} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <button className="button button--secondary" type="submit">Search</button>
      </form>
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading customers…" /> :
        result.data.results.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Customer</th><th>Status</th><th>Credits available</th><th>Credits held</th><th><span className="sr-only">Details</span></th></tr></thead>
            <tbody>{result.data.results.map((customer) => <tr key={customer.id}>
              <td><Link to={`/customers/${customer.id}`} className="person-row">
                <span className="avatar">{initials(customer.fullName || customer.email)}</span>
                <span><strong>{customer.fullName || customer.email}</strong><small>{customer.email}</small></span>
              </Link></td>
              <td><StatusBadge status={customer.isActive ? "active" : "suspended"} /></td>
              <td>{creditCount(customer.credits.available)}</td>
              <td>{creditCount(customer.credits.reserved)}</td>
              <td><Link to={`/customers/${customer.id}`} className="icon-button" aria-label={`Details for ${customer.fullName || customer.email}`}><ArrowRight size={17} /></Link></td>
            </tr>)}</tbody>
          </table></div>
          <PageControls data={result.data} />
        </> : <EmptyState title="No customers match." />}
    </DataPanel>
  </>;
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const customer = useEndpoint<CustomerProfile>(`/admin/customers/${id}/`);
  const [notice, setNotice] = useState("");
  const { role } = useStaff();
  if (!customer.data) return <><BackLink to="/customers">Customers</BackLink><DataPanel><LoadState error={customer.error} retry={customer.reload} label="Loading account…" /></DataPanel></>;
  const profile = customer.data;
  const name = profile.fullName || profile.email;

  return <>
    <BackLink to="/customers">Customers</BackLink>
    <Header title={name} description={profile.email} actions={<>
      <StatusBadge status={profile.status} />
      {canSee(role, "payments") && <Link className="button button--secondary" to={`/payments/orders?customer=${profile.id}`}>Orders</Link>}
    </>} />
    {notice && <Confirmation>{notice}</Confirmation>}
    <AccountActions customer={profile} onDone={(words) => { setNotice(words); customer.reload(); }} />
    <PlanControl key={profile.id} customerId={profile.id} name={name} onDone={setNotice} />
    <div className="detail-grid">
      <AccountSection customer={profile} />
      <CreditsSection customer={profile} />
    </div>
    {canSee(role, "licences") && <LicenceSections customer={profile} onChanged={(words) => { setNotice(words); customer.reload(); }} />}
    {canSee(role, "credits") && <CreditHistorySection customer={profile} onChanged={(words) => { setNotice(words); customer.reload(); }} />}
  </>;
}

/** Suspend, Reactivate and Give a free licence, each asking for a written reason. */
function AccountActions({ customer, onDone }: { customer: CustomerProfile; onDone: (words: string) => void }) {
  const { role } = useStaff();
  const [open, setOpen] = useState<CustomerAction | null>(null);
  const key = useRef<{ signature: string; key: string } | null>(null);
  const actions = customerActions(role, customer.status);
  if (!actions.length) return null;
  const name = customer.fullName || customer.email;
  const base = `/admin/customers/${customer.id}`;

  async function confirm(action: CustomerAction, reason: string) {
    if (action === "freeLicence") {
      // Same customer and reason inside one open dialog (a retry) keeps the key; a changed reason renews it.
      key.current = actionKey(key.current, `${customer.id}|${reason}`, newIdempotencyKey);
      await api(`${base}/free-licence/`, { method: "POST", body: { reason }, idempotencyKey: key.current.key });
      key.current = null; // done: the next free licence gets a new key, even with the same reason
    } else {
      await api(`${base}/${action === "suspend" ? "suspend" : "reactivate"}/`, { method: "POST", body: { reason } });
    }
    setOpen(null);
    onDone(actionDone[action]);
  }

  const dialogs: Record<CustomerAction, { title: string; description: string; confirmLabel: string; danger?: boolean }> = {
    suspend: { title: `Suspend ${name}?`, description: "They’re signed out of the website and the app, and can’t sign in until you reactivate the account.", confirmLabel: "Suspend", danger: true },
    reactivate: { title: `Reactivate ${name}?`, description: "They can sign in again.", confirmLabel: "Reactivate" },
    freeLicence: { title: `Give a free licence to ${name}?`, description: "A full licence for 2 computers, at no charge.", confirmLabel: "Give free licence" },
  };
  const buttonLabel: Record<CustomerAction, string> = { suspend: "Suspend", reactivate: "Reactivate", freeLicence: "Give a free licence" };

  return <div className="action-row">
    {/* Suspend and Reactivate share one key so the button survives the reload and keeps focus. */}
    {actions.map((action) => <button key={action === "freeLicence" ? action : "status"} type="button" className={`button ${action === "suspend" ? "button--danger" : "button--secondary"}`} onClick={() => { key.current = null; setOpen(action); }}>
      {buttonLabel[action]}
    </button>)}
    {open && <ReasonDialog {...dialogs[open]} onConfirm={(reason) => confirm(open, reason)} onClose={() => setOpen(null)} />}
  </div>;
}

function AccountSection({ customer }: { customer: CustomerProfile }) {
  return <DataPanel title="Account">
    <dl className="detail-list">
      <div><dt>Email</dt><dd>{customer.email}</dd></div>
      <div><dt>Email verified</dt><dd>{customer.emailVerified ? "Yes" : "Not yet"}</dd></div>
      <div><dt>WhatsApp</dt><dd>{customer.whatsappNumber || "—"}</dd></div>
      <div><dt>Account ID</dt><dd className="mono">{customer.id}</dd></div>
    </dl>
  </DataPanel>;
}

function CreditsSection({ customer }: { customer: CustomerProfile }) {
  const { credits } = customer;
  return <DataPanel title="Credits">
    <dl className="balance-grid">
      <div><dt>Available</dt><dd>{credits.available.toLocaleString("en-US")}</dd></div>
      <div><dt>Held for exports</dt><dd>{credits.reserved.toLocaleString("en-US")}</dd></div>
      <div><dt>Bought in total</dt><dd>{credits.lifetimePurchased.toLocaleString("en-US")}</dd></div>
      <div><dt>Used in total</dt><dd>{credits.lifetimeUsed.toLocaleString("en-US")}</dd></div>
      {credits.activePlan && <div><dt>Credit package</dt><dd>{credits.activePlan.name}</dd></div>}
    </dl>
  </DataPanel>;
}

/** A customer’s licences, computers and app sign-ins. Shown to roles that see Licences (owner, support). */
function LicenceSections({ customer, onChanged }: { customer: CustomerProfile; onChanged: (words: string) => void }) {
  const { role } = useStaff();
  const canAct = canChange(role, "licences");
  const licences = customer.licences ?? [];
  return <>
    <DataPanel title="Licences">
      {licences.length
        ? <div className="licence-list">{licences.map((licence) => <LicenceCard key={licence.id} licence={licence} canAct={canAct} onDone={onChanged} />)}</div>
        : <EmptyState title="No licences yet." />}
    </DataPanel>
    <ComputersSection computers={customer.computers ?? []} canAct={canAct} onDone={onChanged} />
    <AppSessionsSection sessions={customer.appSessions ?? []} canAct={canAct} onDone={onChanged} />
  </>;
}

/** A customer’s credit changes, with the button to add or remove credits. Not shown to support (Ruling R7). */
function CreditHistorySection({ customer, onChanged }: { customer: CustomerProfile; onChanged: (words: string) => void }) {
  const { role } = useStaff();
  const [params] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const history = useEndpoint<Page<CreditRow>>(`/admin/customers/${customer.id}/transactions/?page=${page}`);
  const name = customer.fullName || customer.email;
  return <DataPanel title="Credit history" actions={canChange(role, "credits")
    ? <AdjustCredits customerId={customer.id} name={name} available={customer.credits.available}
        onDone={(words) => { onChanged(words); history.reload(); }} />
    : undefined}>
    <CreditHistory result={history} label="Loading credit history…" />
  </DataPanel>;
}
