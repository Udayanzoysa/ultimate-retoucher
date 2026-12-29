import { api } from "@founders/api-client";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Licence, LicenceItem } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { StatusBadge } from "../../shared/ui";
import { ComputerDialog } from "./computers.tsx";
import { computerErrorWords, cooldownLine, licenceStatusLabel, licenceTitle, osLabel } from "./licence-words.ts";

type Place = Licence["places"][number];
type Props = { licence: Licence | LicenceItem; showHolder?: boolean; canAct: boolean; onDone: (words: string) => void };

/** One licence with its places; staff can free a place or block its computer. */
export function LicenceCard({ licence, showHolder, canAct, onDone }: Props) {
  const [freeing, setFreeing] = useState<Place | null>(null);
  const [blocking, setBlocking] = useState<{ id: string; name: string } | null>(null);
  const [clearCooldown, setClearCooldown] = useState(false);
  const item = "customer" in licence ? licence : null;
  const wait = cooldownLine(licence.cooldownUntil, new Date());
  const holder = item?.customer;

  async function free(place: Place, reason: string) {
    await api(`/admin/licences/${licence.id}/places/${place.place}/free/`, { method: "POST", body: { reason, clearCooldown } });
    setFreeing(null);
    onDone(clearCooldown ? `Place ${place.place} is free. The wait has ended.` : `Place ${place.place} is free. A 24-hour wait has started.`);
  }

  return <article className="licence-card">
    <header className="licence-head">
      <h3>{licenceTitle(licence)}</h3>
      <StatusBadge status={licence.status} label={licenceStatusLabel(licence.status)} />
    </header>
    {showHolder && holder && <p className="licence-line">Holder: <Link to={`/customers/${holder.id}`}>{holder.fullName || holder.email}</Link> <small>{holder.email}</small></p>}
    {item && <p className="licence-line"><small>Created {formatDate(item.createdAt)}</small></p>}
    {item?.givenReason && <p className="licence-line">Given free by {item.givenBy ? (item.givenBy.fullName || item.givenBy.email) : "staff"}: {item.givenReason}</p>}
    {wait && <p className="licence-line">{wait}</p>}
    <ul className="place-list">
      {licence.places.map((place) => <li key={place.place}>
        <span className="place-name">Place {place.place}</span>
        {place.computer
          ? <span className="place-computer"><strong>{place.computer.name}</strong> <small>{osLabel(place.computer.os)} · Last seen {formatDate(place.computer.lastSeenAt)}</small></span>
          : <span className="place-computer">Empty</span>}
        {canAct && place.computer && licence.status === "active" && <span className="place-actions">
          <button type="button" className="button button--secondary" aria-label={`Free place ${place.place}: ${place.computer.name}`}
            onClick={() => { setClearCooldown(false); setFreeing(place); }}>Free place</button>
          <button type="button" className="button button--danger" aria-label={`Block ${place.computer.name}`}
            onClick={() => setBlocking({ id: place.computer!.id, name: place.computer!.name })}>Block computer</button>
        </span>}
      </li>)}
    </ul>
    {freeing && <ReasonDialog title={`Free place ${freeing.place}?`} description={`${freeing.computer?.name ?? "The computer"} loses this place.`}
      confirmLabel="Free place" errorWords={{ ...computerErrorWords, not_found: "This place is already free. Reload to see it." }}
      onConfirm={(reason) => free(freeing, reason)} onClose={() => setFreeing(null)}>
      {({ sending }) => <fieldset className="choice-row" disabled={sending}>
        <legend>Waiting time</legend>
        <label><input type="checkbox" checked={clearCooldown} disabled={sending} onChange={(event) => setClearCooldown(event.target.checked)} /> Also end the 24-hour wait</label>
      </fieldset>}
    </ReasonDialog>}
    {blocking && <ComputerDialog computer={blocking} action="block" onDone={onDone} onClose={() => setBlocking(null)} />}
  </article>;
}
