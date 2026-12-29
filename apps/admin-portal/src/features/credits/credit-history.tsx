import { Link } from "react-router-dom";
import { creditCount, formatDate, signedCount } from "../../shared/format.ts";
import type { Page } from "../../shared/contracts";
import { EmptyState, LoadState, PageControls } from "../../shared/ui";
import { kindLabel } from "./credit-words.ts";

type Person = { id: string; displayName: string; email: string };

export type CreditRow = {
  id: string | number;
  type: string;
  kind: string;
  amount: number;
  balanceDelta: number;
  reservedDelta: number;
  availableAfter: number;
  reservedAfter: number;
  reason?: string;
  createdBy?: Person | null;
  createdAt: string;
  customer?: Person;
};

const who = (person: Person | null | undefined) => person ? person.displayName || person.email : "—";

/** The table of credit changes, newest first; `showCustomer` adds a Customer column linking to the profile. */
export function CreditHistory({ result, showCustomer, label }: {
  result: { data?: Page<CreditRow>; error?: Error; reload: () => void };
  showCustomer?: boolean;
  label: string;
}) {
  const { data } = result;
  if (!data) return <LoadState error={result.error} retry={result.reload} label={label} />;
  if (!data.results.length) return <EmptyState title="No credit changes yet." />;
  return <>
    <div className="table-scroll"><table>
      <thead><tr>
        <th>When</th>
        {showCustomer && <th>Customer</th>}
        <th>What</th><th>Change</th><th>Held change</th><th>Balance after</th><th>By</th>
      </tr></thead>
      <tbody>{data.results.map((row) => <tr key={row.id}>
        <td>{formatDate(row.createdAt)}</td>
        {showCustomer && <td>{row.customer
          ? <Link to={`/customers/${row.customer.id}`}><strong>{who(row.customer)}</strong>{row.customer.displayName && <small> {row.customer.email}</small>}</Link>
          : "—"}</td>}
        <td>{kindLabel(row.kind)}{row.reason && <small className="cell-note">{row.reason}</small>}</td>
        <td>{signedCount(row.balanceDelta)}</td>
        <td>{signedCount(row.reservedDelta)}</td>
        <td>{creditCount(row.availableAfter)}</td>
        <td>{who(row.createdBy)}</td>
      </tr>)}</tbody>
    </table></div>
    <PageControls data={data} />
  </>;
}
