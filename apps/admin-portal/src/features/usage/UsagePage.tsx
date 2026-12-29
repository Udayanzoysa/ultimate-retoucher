import { useId, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { ComputeUsage, VendorUsage } from "../../shared/contracts";
import { DataPanel, EmptyState, Header, LoadState, Notice } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { rangeProblem } from "../reports/report-words.ts";
import { computeRows, countedWords, creditLines, defaultRange, gateWords, simulatedLines, storageRows, uncertainWords, vendorCounts, type Line } from "./usage-words.ts";

const validDay = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
const query = (from: string, to: string) => `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

export function UsagePage() {
  const [params, setParams] = useSearchParams();
  const fallback = defaultRange(new Date());
  const from = validDay(params.get("from")) || fallback.from;
  const to = validDay(params.get("to")) || fallback.to;
  // A new key when the days in the address change (back button), so the two fields follow them.
  return <UsageView key={`${from}|${to}`} from={from} to={to} apply={(next) => setParams(next)} />;
}

function UsageView({ from, to, apply }: { from: string; to: string; apply: (days: { from: string; to: string }) => void }) {
  const id = useId();
  const [draft, setDraft] = useState({ from, to });
  const [problem, setProblem] = useState("");
  const shownProblem = rangeProblem(from, to);

  function show(event: FormEvent) {
    event.preventDefault();
    const bad = rangeProblem(draft.from, draft.to);
    setProblem(bad ?? "");
    if (!bad) apply({ from: draft.from, to: draft.to });
  }

  return <>
    <Header title="Usage" description="What Retouch4me Cloud and our own processing used on the days you choose." />
    <DataPanel title="Days" description="Both days are included. Choose at most 366 days.">
      <form className="filter-fields report-range" onSubmit={show} noValidate>
        <label htmlFor={`${id}-from`}>From
          <input id={`${id}-from`} type="date" value={draft.from} max={draft.to || undefined}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </label>
        <label htmlFor={`${id}-to`}>To
          <input id={`${id}-to`} type="date" value={draft.to} min={draft.from || undefined}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
        </label>
        <button type="submit" className="button button--primary">Show</button>
      </form>
      {problem && <Notice>{problem}</Notice>}
    </DataPanel>
    {shownProblem ? <Notice>{shownProblem}</Notice> : <>
      <VendorPanel from={from} to={to} />
      <ComputePanels from={from} to={to} />
    </>}
  </>;
}

const Lines = ({ lines }: { lines: Line[] }) => <dl className="detail-list">
  {lines.map((line) => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}{line.note && <span className="table-note">{line.note}</span>}</dd></div>)}
</dl>;

function VendorPanel({ from, to }: { from: string; to: string }) {
  const result = useEndpoint<VendorUsage>(`/admin/usage/vendor/${query(from, to)}`);
  const usage = result.data;
  const uncertain = usage && uncertainWords(usage);
  return <DataPanel title="Retouch4me usage">
    {!usage ? <LoadState error={result.error} retry={result.reload} label="Loading Retouch4me usage…" /> : <>
      <p className="filter-note">{gateWords(usage.gate, new Date())}</p>
      <Lines lines={vendorCounts(usage)} />
      <h3 className="report-heading panel-subhead">Credits</h3>
      <Lines lines={creditLines(usage)} />
      {uncertain && <p className="filter-note">{uncertain}</p>}
      <h3 className="report-heading panel-subhead">Simulated (stand-in vendor, not billed)</h3>
      <Lines lines={simulatedLines(usage)} />
    </>}
  </DataPanel>;
}

function ComputePanels({ from, to }: { from: string; to: string }) {
  const result = useEndpoint<ComputeUsage>(`/admin/usage/compute/${query(from, to)}`);
  if (!result.data) return <DataPanel title="Our own processing"><LoadState error={result.error} retry={result.reload} label="Loading our processing…" /></DataPanel>;
  const rows = computeRows(result.data.rows);
  return <>
    <DataPanel title="Our own processing">
      {rows.length ? <div className="table-scroll"><table>
        <thead><tr>
          <th scope="col">Plan</th><th scope="col">Engine</th><th scope="col">Jobs</th><th scope="col">Failed</th>
          <th scope="col">Processing hours</th><th scope="col">CPU hours</th><th scope="col">Megapixels</th><th scope="col">Output size</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key}>
          <td>{row.plan}</td><td>{row.engine}{row.note && <span className="table-note">{row.note}</span>}</td><td>{row.jobs}</td><td>{row.failed}</td>
          <td>{row.processing}</td><td>{row.cpu}</td><td>{row.megapixels}</td><td>{row.output}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No jobs ran on these days." />}
    </DataPanel>
    <DataPanel title="Stored photos">
      <p className="filter-note">{countedWords(result.data.storageAsOf)}</p>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Plan</th><th scope="col">Photos</th><th scope="col">Size</th></tr></thead>
        <tbody>{storageRows(result.data.storage).map((row) => <tr key={row.plan}><td>{row.plan}</td><td>{row.count}</td><td>{row.size}</td></tr>)}</tbody>
      </table></div>
    </DataPanel>
  </>;
}
