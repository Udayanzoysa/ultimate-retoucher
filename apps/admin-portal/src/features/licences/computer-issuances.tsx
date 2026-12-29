import type { ComputerIssuances as ComputerIssuancesData } from "../../shared/contracts";
import { EmptyState, LoadState } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint.ts";
import { deviceKeyLine, issuanceCells } from "./issuance-words.ts";

/** The device key date and the last licences issued to one computer; loads only when shown. */
export function ComputerIssuances({ computerId }: { computerId: string }) {
  const { data, error, noAccess, reload } = useEndpoint<ComputerIssuancesData>(`/admin/computers/${computerId}/issuances/`);
  if (noAccess) return <small className="cell-note">You can’t see this computer’s licences.</small>;
  if (!data) return <LoadState error={error} retry={reload} />;
  const issuances = data.issuances ?? [];
  return <>
    <small className="cell-note">{deviceKeyLine(data.deviceKeySetAt)}</small>
    {issuances.length ? <div className="table-scroll"><table>
      <thead><tr><th>Status</th><th>Issued</th><th>Expires</th><th>Offline budget</th><th>Spent</th></tr></thead>
      <tbody>{issuances.map((issuance) => {
        const cells = issuanceCells(issuance);
        return <tr key={issuance.id}>
          <td>{cells.status}</td><td>{cells.issued}</td><td>{cells.expires}</td><td>{cells.budget}</td><td>{cells.spent}</td>
        </tr>;
      })}</tbody>
    </table></div> : <EmptyState title="No licences issued to this computer yet." />}
  </>;
}
