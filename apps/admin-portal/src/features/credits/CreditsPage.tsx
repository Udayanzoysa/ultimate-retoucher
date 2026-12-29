import { useSearchParams } from "react-router-dom";
import { Header, DataPanel } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import type { Page } from "../../shared/contracts";
import { CreditHistory, type CreditRow } from "./credit-history.tsx";
import { creditHistoryPath, typeFilters } from "./credit-words.ts";

const knownTypes = typeFilters.map((item) => item.value);
const validDay = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";

export function CreditsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const type = knownTypes.includes(params.get("type") ?? "") ? params.get("type") ?? "" : "";
  const from = validDay(params.get("from"));
  const to = validDay(params.get("to"));
  const customer = params.get("customer") ?? "";
  const result = useEndpoint<Page<CreditRow>>(creditHistoryPath({ type, customer, from, to, page }));

  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  }

  return <>
    <Header title="Credits" description="Every change to customers’ credits. To add or remove credits, open the customer." />
    <DataPanel title="Credit changes" actions={<div className="filter-fields">
      <label>Type
        <select value={type} onChange={(event) => change("type", event.target.value)}>
          {typeFilters.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label>From<input type="date" value={from} max={to || undefined} onChange={(event) => change("from", event.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={(event) => change("to", event.target.value)} /></label>
    </div>}>
      <CreditHistory result={result} showCustomer label="Loading credit changes…" />
    </DataPanel>
  </>;
}
