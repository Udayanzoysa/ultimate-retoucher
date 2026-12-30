import { useEffect, useId, useState, type ReactNode } from "react";
import { CATALOGUE, reasonText, type CatalogueTool, type CatalogueToolId, type EngineId } from "../shared/catalogue.ts";
import { isCloudTool, type CloudTools } from "../shared/cloud-tools.ts";
import type { OpenTools, PhotoView, ToolStatus } from "../shared/contract.ts";
import { DEFAULT_RETOUCH, FABRIC_MARKS, HAND_SPOTS, type Framing, type RetouchSettings, type ToolId } from "../shared/retouch.ts";
import { selectedLabel, type ApplyTargets } from "./apply-words.ts";
import { CloudTool } from "./cloud-tool.tsx";
import type { ToolValues } from "./cloud-state.ts";
import { ChevronIcon, ResetIcon } from "./icons.tsx";
import { BRUSH_LARGEST, BRUSH_SMALLEST, markRange, spotRange, type HandMode, type HandSizes } from "./marks.ts";
import { PhotoDetails } from "./photo-info.tsx";
import { SkinMaskSection, type SkinMask } from "./skin-mask-panel.tsx";
import { ToolSlider } from "./tool-slider.tsx";

const FRAMINGS: readonly { value: Framing; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "portrait", label: "Portrait" },
  { value: "full", label: "Full length" },
];

/** An editor rail selection. */
export type PanelRow = CatalogueToolId | "skinMask" | "raw";

/** The apply buttons under the tools: the photos each would change, and what the last one did. */
export type ApplyControl = {
  all: ApplyTargets;
  /** The photos selected in the grid; null when fewer than 2 are, the open photo included. */
  selected: ApplyTargets | null;
  /** The answer of the last apply on this photo, or null. */
  line: string | null;
  onApply: (which: "all" | "selected") => void;
};

const NO_FACE = "No face found in this photo.";
const COULDNT = "Couldn’t prepare this tool.";
const MASK_MISSING = "The Portrait Volume brush for this photo is missing.";
/** The keys a tool's ↺ never touches: the spots, marks and mask are work, not sliders. */
const WORK_KEYS = ["hand", "marks", "mask"];
/** The tool each hand mode belongs to. */
const MODE_TOOL: Record<Exclude<HandMode, null>, ToolId> = { heal: "heal", brush: "volume", erase: "volume", fabric: "fabric" };
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A mode button clicked with the mouse doesn't take the focus (as the view buttons): held Space shows Before. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

/** The settings with one value of one tool changed. */
function withValue(settings: RetouchSettings, tool: ToolId, control: string, value: number | boolean | Framing): RetouchSettings {
  return { ...settings, [tool]: { ...settings[tool], [control]: value } } as RetouchSettings;
}

/** True when the tool's controls are at their defaults (its checkbox aside). */
function atDefaults(settings: RetouchSettings, tool: ToolId): boolean {
  const now: Record<string, unknown> = settings[tool];
  const defaults: Record<string, unknown> = DEFAULT_RETOUCH[tool];
  return Object.keys(defaults).every((key) => key === "on" || WORK_KEYS.includes(key) || JSON.stringify(now[key]) === JSON.stringify(defaults[key]));
}

/** Where the tool stands, under its name: shown whether or not its row is open. Nothing while it is off or ready. */
function StateLine({ status, onRetry }: { status: ToolStatus | null; onRetry: () => void }) {
  const text = status && status.state !== "off" ? status.message : null;
  return (
    <div className="tool-state" aria-live="polite" data-tone={status?.state === "failed" ? "problem" : undefined}>
      {text && <p>{text}</p>}
      {status?.state === "failed" && (
        <button type="button" className="button button-small" onClick={onRetry}>Try again</button>
      )}
    </div>
  );
}

/** A tool our engine does not have: its checkbox is off limits and the reason stands under its name. */
function UnavailableTool({ tool, on }: { tool: CatalogueTool; on: boolean }) {
  const id = useId();
  return (
    <div className="tool" role="group" data-on={on} aria-label={tool.name}>
      <div className="tool-head">
        <input type="checkbox" className="tool-check" aria-label={tool.name} aria-describedby={id} checked={on} disabled readOnly />
        <span className="tool-name"><span>{tool.name}</span></span>
      </div>
      <div className="tool-state"><p id={id}>{reasonText(tool.local.reason ?? "not_on_engine")}</p></div>
    </div>
  );
}

/**
 * The Retouch panel of the open photo (spec §6): the catalogue's tools in its order, each with its checkbox, name, Amount
 * and ↺ (or why our engine can't run it), then Skin Mask, the apply buttons for the other photos, and at the end the
 * folded "Photo info". One row, a tool's or Skin Mask's, is open at a time.
 * Above them stands the session's engine (`processing`). With Retouch4me Cloud every tool can be ticked and shows only
 * its cloud controls; what works on this computer (states, hand tools, marks, Skin Mask) is not shown.
 * `settings` are the values shown (a drag's live values included); `onLive` reports a drag's values, `onChange` a
 * change to keep, with the Undo key that merges quick changes of one control (null: a step of its own).
 */
export function RetouchPanel({
  photo, engine, processing, settings, cloud, tools, skin, locked, lockedLine, onAccount, mode, sizes, onMode, onSizes, onLive, onChange, onCloudLive, onCloudChange, onRetry, onFind, expanded, onExpanded, zoomToEyes, onZoomToEyes, apply, strokeFailed = false, maskMissing = false,
}: {
  photo: PhotoView;
  /** The session's engine, and the control that chooses it. */
  engine: EngineId;
  processing: ReactNode;
  settings: RetouchSettings;
  /** The photo's cloud tools, as `settings`: a drag's live values included. */
  cloud: CloudTools;
  /** The open photo's tools as the main process has them; null until they arrive. */
  tools: OpenTools | null;
  /** The photo's Skin Mask (`useSkinMask`). */
  skin: SkinMask;
  /** No valid licence: the tools are switched off and the panel says why (`toolsLocked`). */
  locked: boolean;
  /** What the panel says while it is locked. */
  lockedLine: string;
  /** Opens the Account panel. */
  onAccount: () => void;
  /** The hand mode that is on, and the hand modes' sizes (spot and mark radii in photo pixels, null: their starting size). */
  mode: HandMode;
  sizes: HandSizes;
  onMode: (mode: HandMode) => void;
  onSizes: (sizes: HandSizes) => void;
  onLive: (settings: RetouchSettings) => void;
  onChange: (settings: RetouchSettings, key: string | null) => void;
  /** The same for a change made with Retouch4me Cloud chosen, which may be on either side. */
  onCloudLive: (values: ToolValues) => void;
  onCloudChange: (values: ToolValues, key: string | null) => void;
  onRetry: (tool: ToolId) => void;
  onFind: ((photoId: string) => void) | null;
  /** The tool selected in the editor rail, or no tool. */
  expanded: PanelRow | null;
  onExpanded: (row: PanelRow | null) => void;
  /** Whether Zoom to eyes works: `reason` is null when it does, else the words its button shows as a tooltip. */
  zoomToEyes: { reason: string | null };
  /** Zoom to eyes, under the Eye Vessels and Eye Brilliance sliders. */
  onZoomToEyes: () => void;
  /** Apply to all photos and to the selected ones. */
  apply: ApplyControl;
  /** The last Volume brush stroke could not be saved: its row says "Couldn’t prepare this tool.". */
  strokeFailed?: boolean;
  /** The Volume mask the settings name could not be read: the Volume row says it is missing. */
  maskMissing?: boolean;
}) {
  const [infoOpen, setInfoOpen] = useState(false);
  const id = useId();
  const usable = photo.status === "ready";
  const inCloud = engine === "retouch4me";
  const cannotApply = (targets: ApplyTargets) => !usable || locked || targets.ids.length === 0 || targets.refusal !== null;
  const tooMany = apply.all.refusal ?? apply.selected?.refusal ?? null;
  const wide = photo.width ?? 0, high = photo.height ?? 0;
  const spot = spotRange(wide, high), mark = markRange(wide, high);

  // A hand mode is on only while its tool is expanded and on.
  const owner = mode === null ? null : MODE_TOOL[mode];
  useEffect(() => {
    if (owner !== null && !(expanded === owner && settings[owner].on)) onMode(null);
  }, [owner, expanded, owner !== null && settings[owner].on]);

  return (
    <aside className="info retouch-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="panel-title">{expanded === "skinMask" ? "Skin Mask" : CATALOGUE.tools.find((tool) => tool.id === expanded)?.name ?? "Retouch"}</h2>
      {locked && (
        <div className="tool-locked" role="status">
          <p>{lockedLine}</p>
          <button type="button" className="button button-small" onClick={onAccount}>Account</button>
        </div>
      )}
      <fieldset className="tool-list" disabled={!usable || locked}>
        {expanded === null && <p className="tool-rail-hint">Choose a tool to open its settings.</p>}
        {CATALOGUE.tools.filter((entry) => entry.id === expanded).map((entry) => {
          if (inCloud) {
            return <CloudTool key={entry.id} id={entry.id} values={{ retouch: settings, cloud }} open={expanded === entry.id} controlsId={`${id}-${entry.id}`}
              onOpen={(open) => onExpanded(open ? entry.id : null)} onLive={onCloudLive} onChange={onCloudChange} />;
          }
          if (isCloudTool(entry.id)) return <UnavailableTool key={entry.id} tool={entry} on={cloud[entry.id].on} />;
          const { id: tool, name } = entry;
          const sliders = entry.local.controls;
          const values = settings[tool];
          const status = tools?.tools[tool] ?? null;
          const none = status?.state === "none";
          const open = expanded === tool;
          const controls = `${id}-${tool}`;
          const noSpots = tool === "heal" && status?.state === "ready" && status.facts.spots === 0;
          // No face: the faces count says so (Heal is "ready" then, for Heal by hand).
          const noFace = tool === "heal" && status?.facts.faces === 0;
          const healApplied = tool === "heal" && settings.heal.on && settings.heal.amount > 0 && (
            (status?.state === "ready" && ((status.facts.spots ?? 0) > 0 || (!noFace && settings.heal.evenTone > 0))) ||
            (tools?.hand.state === "ready" && tools.hand.changes.length > 0)
          );
          const toggle = () => {
            const on = !values.on;
            onChange(withValue(settings, tool, "on", on), null);
            // A tool that is switched on shows its controls.
            if (on) onExpanded(tool);
            // Fabric switched on with nothing marked asks for marks at once; a tool switched off ends its hand mode.
            if (on && tool === "fabric" && settings.fabric.marks.length === 0) onMode("fabric");
            else if (!on && owner === tool) onMode(null);
          };
          // ↺ puts the sliders back, never the spots, marks or mask.
          const reset = () => {
            const kept = Object.fromEntries(WORK_KEYS.filter((key) => key in values).map((key) => [key, (values as Record<string, unknown>)[key]]));
            onChange({ ...settings, [tool]: { ...DEFAULT_RETOUCH[tool], ...kept, on: values.on } } as RetouchSettings, null);
          };
          const press = (next: Exclude<HandMode, null>) => onMode(mode === next ? null : next);
          return (
            <div key={tool} className="tool" role="group" data-on={values.on} aria-label={name}>
              <div className="tool-head">
                <input type="checkbox" className="tool-check" aria-label={name} checked={values.on} disabled={none} onChange={toggle} />
                <button type="button" className="tool-name" aria-expanded={open} aria-controls={controls}
                  onClick={() => onExpanded(open ? null : tool)}>
                  <ChevronIcon /><span>{name}</span>
                </button>
                <span className="tool-amount" title={sliders[0]!.label}>{values.amount}</span>
                <button type="button" className="button button-quiet button-small button-icon tool-reset" aria-label={`Reset ${name}`}
                  title="Reset" disabled={none || atDefaults(settings, tool)} onClick={reset}><ResetIcon /></button>
              </div>
              {healApplied && <p className="heal-applied" role="status">✓ Applied</p>}
              <StateLine status={status} onRetry={() => onRetry(tool)} />
              {open && (
                <div id={controls} className="tool-controls">
                  {sliders.map(({ key: control, label, min, max }) => (
                    <ToolSlider key={control} label={label} min={min} max={max} value={(values as unknown as Record<string, number>)[control]!}
                      fallback={(DEFAULT_RETOUCH[tool] as unknown as Record<string, number>)[control]!}
                      disabled={none || (tool === "heal" && (control === "sensitivity" || control === "evenTone") && noFace) || (control === "sensitivity" && noSpots)}
                      onLive={(value) => onLive(withValue(settings, tool, control, value))}
                      onCommit={(value, keyed) => onChange(withValue(settings, tool, control, value), keyed ? `${tool}.${control}` : null)} />
                  ))}
                  {noFace && status?.message !== NO_FACE && <p className="tool-note">{NO_FACE}</p>}
                  {(tool === "eyeVessels" || tool === "eyeBrilliance") && (
                    <div className="eyes-row">
                      <button type="button" className="button button-small" disabled={zoomToEyes.reason !== null} title={zoomToEyes.reason ?? undefined}
                        onMouseDown={keepFocus} onClick={onZoomToEyes}>Zoom to eyes</button>
                      {status?.state === "ready" && status.facts.eyes && <span className="hand-count">{count(status.facts.eyes.length, "eye")}</span>}
                    </div>
                  )}
                  {tool === "heal" && (() => {
                    const spots = settings.heal.hand;
                    const hand = tools?.hand ?? null;
                    return (
                      <div className="hand-row">
                        <div className="hand-line">
                          <button type="button" className="button button-small" aria-pressed={mode === "heal"} disabled={none || !values.on}
                            onMouseDown={keepFocus} onClick={() => press("heal")}>Heal by hand</button>
                          <span className="hand-count">{count(spots.length, "spot")}</span>
                          <button type="button" className="button button-quiet button-small" aria-label="Remove all hand spots" title="Remove all hand spots"
                            disabled={spots.length === 0} onClick={() => onChange({ ...settings, heal: { ...settings.heal, hand: [] } }, null)}>✕</button>
                        </div>
                        <ToolSlider label="Size" min={spot.min} max={spot.max} value={sizes.spot ?? spot.start} fallback={spot.start}
                          onLive={(value) => onSizes({ ...sizes, spot: value })} onCommit={(value) => onSizes({ ...sizes, spot: value })} />
                        <div className="tool-state" aria-live="polite" data-tone={hand?.state === "failed" ? "problem" : undefined}>
                          {spots.length >= HAND_SPOTS && <p>You can mark up to 500 spots.</p>}
                          {hand?.state === "preparing" && <p>Healing…</p>}
                          {hand?.state === "failed" && <p>{hand.message ?? COULDNT}</p>}
                          {hand?.state === "failed" && status?.state !== "failed" && <button type="button" className="button button-small" onClick={() => onRetry("heal")}>Try again</button>}
                        </div>
                      </div>
                    );
                  })()}
                  {tool === "volume" && (
                    <div className="hand-row">
                      <div className="hand-line">
                        <button type="button" className="button button-small" aria-pressed={mode === "brush"} disabled={none || !values.on}
                          onMouseDown={keepFocus} onClick={() => press("brush")}>Brush</button>
                        <button type="button" className="button button-small" aria-pressed={mode === "erase"} disabled={none || !values.on}
                          onMouseDown={keepFocus} onClick={() => press("erase")}>Erase</button>
                        <button type="button" className="button button-quiet button-small" title="Put the effect back everywhere" aria-label="Reset the whole brush"
                          disabled={settings.volume.mask === null}
                          onClick={() => onChange({ ...settings, volume: { ...settings.volume, mask: null } }, null)}>↺ All</button>
                      </div>
                      <ToolSlider label="Size" min={BRUSH_SMALLEST} max={BRUSH_LARGEST} value={sizes.brush} fallback={60}
                        onLive={(value) => onSizes({ ...sizes, brush: value })} onCommit={(value) => onSizes({ ...sizes, brush: value })} />
                      <ToolSlider label="Softness" min={0} max={100} value={sizes.softness} fallback={50}
                        onLive={(value) => onSizes({ ...sizes, softness: value })} onCommit={(value) => onSizes({ ...sizes, softness: value })} />
                      <div className="tool-state" aria-live="polite" data-tone={strokeFailed || maskMissing ? "problem" : undefined}>
                        {strokeFailed && <p>{COULDNT}</p>}
                        {maskMissing && <p>{MASK_MISSING}</p>}
                      </div>
                    </div>
                  )}
                  {tool === "fabric" && (
                    <div className="hand-row">
                      <div className="hand-line">
                        <button type="button" className="button button-small" aria-pressed={mode === "fabric"} disabled={none || !values.on}
                          onMouseDown={keepFocus} onClick={() => press("fabric")}>Mark clothes</button>
                        <span className="hand-count">{count(settings.fabric.marks.length, "mark")}</span>
                        <button type="button" className="button button-quiet button-small" aria-label="Remove all marks" title="Remove all marks"
                          disabled={settings.fabric.marks.length === 0} onClick={() => onChange({ ...settings, fabric: { ...settings.fabric, marks: [] } }, null)}>✕</button>
                      </div>
                      <ToolSlider label="Size" min={mark.min} max={mark.max} value={sizes.mark ?? mark.start} fallback={mark.start}
                        onLive={(value) => onSizes({ ...sizes, mark: value })} onCommit={(value) => onSizes({ ...sizes, mark: value })} />
                      <div className="tool-state" aria-live="polite">
                        {settings.fabric.marks.length >= FABRIC_MARKS && <p>You can mark up to 64 areas.</p>}
                      </div>
                    </div>
                  )}
                  {tool === "volume" && (
                    <div className="field tool-field">
                      <label className="field-label" htmlFor={`${controls}-framing`}>Framing</label>
                      <select id={`${controls}-framing`} value={settings.volume.framing} disabled={none}
                        onChange={(event) => onChange(withValue(settings, "volume", "framing", event.currentTarget.value as Framing), "volume.framing")}>
                        {FRAMINGS.map((framing) => <option key={framing.value} value={framing.value}>{framing.label}</option>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!inCloud && expanded === "skinMask" && <SkinMaskSection skin={skin} open={expanded === "skinMask"} onToggle={() => onExpanded(expanded === "skinMask" ? null : "skinMask")} />}
      </fieldset>
      <div className="apply-tools" role="group" aria-label="Apply to other photos">
        <button type="button" className="button button-small" disabled={cannotApply(apply.all)} title={apply.all.refusal ?? apply.all.leftOut ?? undefined}
          onClick={() => apply.onApply("all")}>Apply to all photos</button>
        {apply.selected && (
          <button type="button" className="button button-small" disabled={cannotApply(apply.selected)} title={apply.selected.refusal ?? apply.selected.leftOut ?? undefined}
            onClick={() => apply.onApply("selected")}>{selectedLabel(apply.selected)}</button>
        )}
        {tooMany && <p className="tool-note">{tooMany}</p>}
        {/* The other photos hold the selected ones, so this line speaks for both buttons; each has its own number in its tooltip. */}
        {apply.all.leftOut && <p className="tool-note">{apply.all.leftOut}</p>}
        <p className="tool-note" role="status">{apply.line}</p>
      </div>
      <section className="panel-section">
        <h2 className="panel-section-title">
          <button type="button" className="section-toggle" aria-expanded={infoOpen} aria-controls={`${id}-info`}
            onClick={() => setInfoOpen((was) => !was)}>
            <ChevronIcon /><span>Photo info</span>
          </button>
        </h2>
        {infoOpen && (
          <div id={`${id}-info`} className="panel-section-body">
            <PhotoDetails photo={photo} onFind={onFind} />
          </div>
        )}
      </section>
      {processing}
    </aside>
  );
}
