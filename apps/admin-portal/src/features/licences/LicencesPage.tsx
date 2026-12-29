import { Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { LicenceItem, Page } from "../../shared/contracts";
import { canChange } from "../../shared/roles.ts";
import { useStaff } from "../../shared/session.tsx";
import { Confirmation, DataPanel, EmptyState, Filters, Header, LoadState, PageControls } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { LicenceCard } from "./licence-card.tsx";
import { licenceStatusFilter, licenceStatusFilters, licencesPath } from "./licence-words.ts";

export function LicencesPage() {
  const [params, setParams] = useSearchParams();
  const { role } = useStaff();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = (params.get("search") ?? "").trim();
  const status = licenceStatusFilter(params.get("status"));
  const customer = params.get("customer") ?? "";
  const [typed, setTyped] = useState(search);
  const [notice, setNotice] = useState("");
  const result = useEndpoint<Page<LicenceItem>>(licencesPath({ search, status, customer, page }));

  function change(next: { search?: string; status?: string; customer?: string }) {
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
    <Header title="Licences & computers" description="See who holds a licence and which computers use it." />
    {notice && <Confirmation>{notice}</Confirmation>}
    <DataPanel title="Licences" actions={<Filters values={licenceStatusFilters} value={status} onChange={(value) => change({ status: value })} label="Filter licences by status" />}>
      {customer && <p className="filter-note">Showing one customer’s licences. <button type="button" className="inline-link" onClick={() => change({ customer: "" })}>Show all</button></p>}
      <form className="panel-search" role="search" onSubmit={submit}>
        <label className="search-input"><Search size={17} aria-hidden="true" />
          <input aria-label="Customer email or name" placeholder="Customer email or name" maxLength={100} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <button className="button button--secondary" type="submit">Search</button>
      </form>
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading licences…" /> :
        result.data.results.length ? <>
          <div className="licence-list">{result.data.results.map((licence) =>
            <LicenceCard key={licence.id} licence={licence} showHolder canAct={canChange(role, "licences")}
              onDone={(words) => { setNotice(words); result.reload(); }} />)}</div>
          <PageControls data={result.data} />
        </> : <EmptyState title="No licences match." />}
    </DataPanel>
  </>;
}
