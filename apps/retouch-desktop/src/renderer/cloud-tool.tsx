import type { CatalogueToolId } from "../shared/catalogue.ts";
import { toolEntry } from "../shared/catalogue.ts";
import { atCloudDefaults, cloudControls, cloudValue, isTicked, withCloudDefaults, withCloudValue, withTick, type ToolValues } from "./cloud-state.ts";
import { ChevronIcon, ResetIcon } from "./icons.tsx";
import { ToolSlider } from "./tool-slider.tsx";

/** One tool while the session's engine is Retouch4me Cloud: its checkbox and its cloud controls, nothing that works on this computer. */
export function CloudTool({ id, values, open, controlsId, onOpen, onLive, onChange }: {
  id: CatalogueToolId;
  values: ToolValues;
  open: boolean;
  controlsId: string;
  onOpen: (open: boolean) => void;
  onLive: (values: ToolValues) => void;
  onChange: (values: ToolValues, key: string | null) => void;
}) {
  const { name } = toolEntry(id);
  const controls = cloudControls(id);
  const on = isTicked(values, id);
  const toggle = () => {
    onChange(withTick(values, id, !on), null);
    if (!on) onOpen(true); // as on our own engine: a tool that is switched on shows its controls
  };
  return (
    <div className="tool" role="group" data-on={on} aria-label={name}>
      <div className="tool-head">
        <input type="checkbox" className="tool-check" aria-label={name} checked={on} onChange={toggle} />
        <button type="button" className="tool-name" aria-expanded={open} aria-controls={controlsId} onClick={() => onOpen(!open)}>
          <ChevronIcon /><span>{name}</span>
        </button>
        <span className="tool-amount" title={controls[0]!.label}>{cloudValue(values, id, "amount")}</span>
        <button type="button" className="button button-quiet button-small button-icon tool-reset" aria-label={`Reset ${name}`}
          title="Reset" disabled={atCloudDefaults(values, id)} onClick={() => onChange(withCloudDefaults(values, id), null)}><ResetIcon /></button>
      </div>
      {open && (
        <div id={controlsId} className="tool-controls">
          {controls.map(({ key, label, min, max, default: fallback }) => (
            <ToolSlider key={key} label={label} min={min} max={max} value={cloudValue(values, id, key)} fallback={fallback}
              onLive={(value) => onLive(withCloudValue(values, id, key, value))}
              onCommit={(value, keyed) => onChange(withCloudValue(values, id, key, value), keyed ? `cloud.${id}.${key}` : null)} />
          ))}
        </div>
      )}
    </div>
  );
}
