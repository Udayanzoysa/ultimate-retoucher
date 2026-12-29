import type { ReactNode } from "react";
import { CATALOGUE } from "../shared/catalogue.ts";
import type { PanelRow } from "./retouch-panel.tsx";

const names = Object.fromEntries(CATALOGUE.tools.map(({ id, name }) => [id, name]));
const icons: Record<PanelRow | "eye", ReactNode> = {
  raw: <><circle cx="12" cy="12" r="9"/><path d="m8 4 5 8m5-6-5 9m8-2-10 1m4 6-5-8m-4 6 4-9M3 11l10-1"/></>,
  heal: <><rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="m9 9 6 6m0-6-6 6"/></>,
  dodgeBurn: <><circle cx="12" cy="12" r="5"/><path d="M12 7v10m0-14v1m0 16v1M3 12h1m16 0h1M5 5l1 1m12 12 1 1m0-14-1 1M6 18l-1 1"/></>,
  skinMask: <circle cx="12" cy="12" r="8" strokeDasharray="2 3"/>,
  eye: <><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  mattifier: <path d="M12 3c2 4 6 7 6 11a6 6 0 0 1-12 0c0-4 4-7 6-11Zm-3 12c0 2 1 3 3 3"/>,
  volume: <><path d="M4 20h16M5 16c3-10 11-10 14 0M8 11V5m8 6V5"/></>,
  skinTone: <><circle cx="12" cy="12" r="8"/><path d="M12 4v16m-4-3 8-10"/></>,
  eyeVessels: <path d="M2 12s4-5 10-5 10 5 10 5-4 5-10 5-10-5-10-5Zm8 0h4"/>,
  eyeBrilliance: <path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>,
  whiteTeeth: <path d="M5 8c0-4 4-5 7-3 3-2 7-1 7 3 0 3-2 4-3 10-1 3-3 2-3-1s-2-3-2 0-2 4-3 1c-1-6-3-7-3-10Z"/>,
  fabric: <path d="m8 4-5 3 2 5 3-1v9h8v-9l3 1 2-5-5-3c-1 3-7 3-8 0Z"/>,
  cleanBackdrop: <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="m4 16 5-5 4 4 3-3 4 4m-5-8h1"/></>,
};

export function EditorIcon({ name }: { name: keyof typeof icons }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{icons[name]}</svg>;
}

export function EditorRail({ active, hasRaw, premium, onSelect }: {
  active: PanelRow | null; hasRaw: boolean; premium: boolean; onSelect: (row: PanelRow) => void;
}) {
  const rows: PanelRow[] = [
    ...(hasRaw ? ["raw" as const] : []),
    ...CATALOGUE.tools.filter((tool) => premium || tool.local.available).map((tool) => tool.id),
    ...(premium ? [] : ["skinMask" as const]),
  ];
  return <div className="editor-rail" role="group" aria-label="Editor tools">
    {rows.map((row) => {
      const name = row === "raw" ? "Camera RAW" : row === "skinMask" ? "Skin Mask" : names[row];
      return <button key={row} type="button" className="editor-icon editor-tooltip" aria-label={name} aria-pressed={row === active}
        onClick={() => onSelect(row)}>
        <EditorIcon name={row} /><span aria-hidden="true">{name}</span>
      </button>;
    })}
  </div>;
}
