"use client";

import { LayoutGrid, SlidersHorizontal } from "lucide-react";
import { Fragment } from "react";
import { railKey, type RailPick } from "./rail-state";
import r from "./rail.module.css";
import { Tip } from "./tip";
import { ToolIcon } from "./tool-icons";
import { useNarrow } from "./use-narrow";
import { useRoving } from "./use-roving";

/** `on`: the tool is switched on. `disabled`: it takes the focus and shows its tip, and a press does nothing. `gap`: a line stands before it. */
export type RailEntry = { pick: RailPick; name: string; on?: boolean; disabled?: boolean; gap?: boolean };

function EntryIcon({ pick }: { pick: RailPick }) {
  if (pick.kind === "view" && pick.id === "more") return <LayoutGrid size={21} strokeWidth={1.5} aria-hidden="true" />;
  if (pick.kind === "view" && pick.id === "adjust") return <SlidersHorizontal size={21} strokeWidth={1.5} aria-hidden="true" />;
  return <ToolIcon id={pick.id} />;
}

/**
 * The tools as one column of icons (one row of named tiles in a narrow window): one Tab stop, the arrow keys inside it.
 * A press only asks for an entry’s panel. `aria-expanded` says that panel is shown; that a tool is switched on is said
 * in its name and drawn as a dot, so open is never heard as on.
 */
export function ToolRail({ id, label = "Tools", entries, active, controls, onPick }: {
  id: string;
  label?: string;
  entries: readonly RailEntry[];
  /** `railKey` of the entry whose panel is shown, or null. */
  active: string | null;
  /** id of the panel element the entries show things in. */
  controls: string;
  onPick: (pick: RailPick) => void;
}) {
  const narrow = useNarrow();
  const keys = entries.map((entry) => railKey(entry.pick));
  const { stop, onKeyDown, onFocus } = useRoving(keys, active, "both");

  return (
    <div id={id} className={r.rail} role="toolbar" aria-label={label} aria-orientation={narrow ? "horizontal" : "vertical"}
      onKeyDown={onKeyDown} onFocus={onFocus}>
      {entries.map((entry, index) => {
        const key = keys[index];
        const spoken = entry.on ? `${entry.name}, on` : entry.name;
        return (
          <Fragment key={key}>
            {entry.gap && index > 0 && <span role="separator" className={r.divider} />}
            <Tip text={spoken} place="left" className={r.item}>
              <button type="button" className={r.button} data-roving={key} tabIndex={key === stop ? 0 : -1} aria-label={spoken}
                aria-expanded={active === key} aria-controls={controls} aria-disabled={entry.disabled || undefined}
                onClick={() => { if (!entry.disabled) onPick(entry.pick); }}>
                <EntryIcon pick={entry.pick} />
                <span className={r.name} aria-hidden="true">{entry.name}</span>
                {entry.on && <span className={r.dot} aria-hidden="true" />}
              </button>
            </Tip>
          </Fragment>
        );
      })}
    </div>
  );
}
