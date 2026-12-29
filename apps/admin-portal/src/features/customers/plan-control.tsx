import { api } from "@founders/api-client";
import { useRef, useState } from "react";
import type { CustomerPlan } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, LoadState } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { alreadyWords, changePlan, checkedEnd } from "./plan-change.ts";
import { grantEnd, grantSourceLabel, grantState, planAction, planLabel, type PlanAction } from "./plan-words.ts";

/** A customer’s plan and its history, with Give Pro or End Pro for the Owner. */
export function PlanControl({ customerId, name, onDone }: { customerId: string; name: string; onDone: (words: string) => void }) {
  const { role } = useStaff();
  const path = `/admin/customers/${customerId}/plan/`;
  const result = useEndpoint<CustomerPlan>(path);
  const [open, setOpen] = useState<PlanAction | null>(null);
  const [endDay, setEndDay] = useState("");
  // The last try failed, so its change may still have been saved: the plan is read before the next one.
  const unsure = useRef(false);
  const end = useRef(checkedEnd());
  if (result.noAccess) return null;
  if (!result.data) return <DataPanel title="Plan"><LoadState error={result.error} retry={result.reload} label="Loading the plan…" /></DataPanel>;
  const { plan, grants } = result.data;
  const action = planAction(role, plan);
  const now = new Date();

  async function confirm(which: PlanAction, reason: string) {
    const endsAt = which === "give" ? end.current.endsAt : null;
    const tried = await changePlan(which, unsure.current, {
      read: () => api<CustomerPlan>(path),
      post: () => api<CustomerPlan>(path, { method: "POST", body: { plan: which === "give" ? "pro" : "free", reason, endsAt } }),
    });
    unsure.current = tried.kind === "failed";
    if (tried.plan) result.replace(tried.plan);
    if (tried.kind === "failed") throw tried.error; // the dialog stays open and shows it
    setOpen(null);
    onDone(tried.kind === "already" ? alreadyWords(which) : which === "give" ? "Pro given." : "Pro ended.");
  }

  function close() {
    setOpen(null);
    if (unsure.current) result.readAgain(); // no plan button until the plan is known again
  }

  return <DataPanel title={`Plan: ${planLabel(plan)}`} actions={action
    ? <button type="button" className={`button ${action === "end" ? "button--danger" : "button--secondary"}`} onClick={() => { setEndDay(""); setOpen(action); }}>
        {action === "give" ? "Give Pro" : "End Pro"}
      </button>
    : undefined}>
    {grants.length ? <div className="table-scroll"><table>
      <thead><tr><th scope="col">From</th><th scope="col">Until</th><th scope="col">State</th><th scope="col">Source</th><th scope="col">Reason</th></tr></thead>
      <tbody>{grants.map((grant) => <tr key={grant.id}>
        <td>{formatDate(grant.startsAt)}</td>
        <td>{grantEnd(grant)}</td>
        <td>{grantState(grant, now)}</td>
        <td>{grantSourceLabel(grant.source)}</td>
        <td><div className="report-message">{grant.reason || "—"}</div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="Pro has never been given to this account." />}
    {open === "give" && <ReasonDialog title={`Give Pro to ${name}?`} description="They can choose Retouch4me Cloud for their photos." confirmLabel="Give Pro"
      check={() => end.current.check(endDay, new Date())}
      onConfirm={(reason) => confirm("give", reason)} onClose={close}>
      {({ sending }) => <>
        <label htmlFor="plan-end-day">End date (optional)</label>
        <input id="plan-end-day" className="credit-input" type="date" value={endDay} readOnly={sending} onChange={(event) => setEndDay(event.target.value)} />
      </>}
    </ReasonDialog>}
    {open === "end" && <ReasonDialog title={`End Pro for ${name}?`} description="They can no longer choose Retouch4me Cloud." confirmLabel="End Pro" danger
      onConfirm={(reason) => confirm("end", reason)} onClose={close} />}
  </DataPanel>;
}
