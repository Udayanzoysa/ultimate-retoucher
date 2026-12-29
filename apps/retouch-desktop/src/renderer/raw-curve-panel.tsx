import { useId, useRef, useState, type PointerEvent } from "react";
import {
  CURVE_CHANNELS, curveOutput, curveUnit, readCurvePreset, setCurvePoint, writeCurvePreset,
  type CurveChannel, type CurvePoint, type ToneCurve,
} from "../shared/raw-curve.ts";

export type CurveTarget = { on: boolean; can: boolean; onToggle: () => void };

const labels = { rgb: "RGB", red: "Red", green: "Green", blue: "Blue" };
const regions = ["Shadows", "Darks", "Lights", "Highlights"];

function parametricLine(curve: ToneCurve): CurvePoint[] {
  const bounds = [0, ...curve.splits, 1000];
  const centers = curve.regions.map((_, i) => (bounds[i]! + bounds[i + 1]!) / 2);
  const nodes = [0, ...centers, 1000];
  const line: CurvePoint[] = [[0, 0], ...centers.map((x, i): CurvePoint => {
    const room = Math.min(x - nodes[i]!, nodes[i + 2]! - x);
    return [x, x + curve.regions[i]! * 0.0045 * room];
  }), [1000, 1000]];
  return line;
}

export function RawCurvePanel({ curve, disabled, target, onMove, onKeep, onSettle }: {
  curve: ToneCurve; disabled: boolean; target: CurveTarget;
  onMove: (curve: ToneCurve) => void; onKeep: (curve: ToneCurve) => void; onSettle: () => void;
}) {
  const id = useId();
  const [mode, setMode] = useState<"regions" | "points">("regions");
  const [channel, setChannel] = useState<CurveChannel>("rgb");
  const [pointIndex, selectPoint] = useState(0);
  const [preset, setPreset] = useState("");
  const [invalid, setInvalid] = useState(false);
  const drag = useRef<{ index: number; line: CurvePoint[] } | null>(null);
  const line = curve.points[channel];
  const selected = Math.min(pointIndex, line.length - 1);
  const point = line[selected]!;
  const plot = mode === "regions" ? parametricLine(curve) : line;
  const updateLine = (points: CurvePoint[]) => onMove({ ...curve, points: { ...curve.points, [channel]: points } });
  const graphPoint = (event: PointerEvent<SVGSVGElement>): CurvePoint => {
    const box = event.currentTarget.getBoundingClientRect();
    return [curveUnit((event.clientX - box.left) * 1000 / box.width),
      curveUnit((box.bottom - event.clientY) * 1000 / box.height)];
  };
  const press = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || mode !== "points" || event.button !== 0 || drag.current) return;
    const [x, y] = graphPoint(event);
    const hit = line.findIndex(([px, py]) => Math.hypot(px - x, py - y) < 65);
    if (hit >= 0) {
      selectPoint(hit);
      drag.current = { index: hit, line };
    } else {
      if (line.length === 16 || line.some(([px]) => px === x)) return;
      const points = [...line, [x, y] as CurvePoint].sort((a, b) => a[0] - b[0]);
      const index = points.findIndex(([px]) => px === x);
      selectPoint(index);
      drag.current = { index, line: points };
      updateLine(points);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
      updateLine(setCurvePoint(drag.current.line, drag.current.index, ...graphPoint(event)));
    }
  };
  const finish = () => {
    if (!drag.current) return;
    drag.current = null;
    onSettle();
  };
  const range = (label: string, value: number, min: number, max: number, change: (value: number) => void, step = 1) => {
    const fieldId = `${id}-${label.replaceAll(" ", "-")}`;
    return (
      <div key={label} className="raw-curve-range">
        <label htmlFor={fieldId}>{label}</label><output htmlFor={fieldId}>{value}</output>
        <input id={fieldId} type="range" value={value} min={min} max={max} step={step} disabled={disabled}
          onInput={(event) => change(event.currentTarget.valueAsNumber)} onPointerUp={onSettle} onBlur={onSettle} />
      </div>
    );
  };
  return (
    <div className="raw-curve">
      <label>Curve mode <select value={mode} disabled={disabled} onChange={(event) => setMode(event.currentTarget.value === "regions" ? "regions" : "points")}>
        <option value="regions">Parametric</option><option value="points">Point curve</option>
      </select></label>
      {mode === "points" && <label>Channel <select value={channel} disabled={disabled} onChange={(event) => {
        setChannel(event.currentTarget.value as CurveChannel); selectPoint(0);
      }}>{CURVE_CHANNELS.map((name) => <option key={name} value={name}>{labels[name]}</option>)}</select></label>}
      <svg className="raw-curve-graph" viewBox="0 0 1000 1000" aria-label="Tone curve graph"
        onPointerDown={press} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
        <path className="raw-curve-grid" d="M0 1000L1000 0M250 0V1000M500 0V1000M750 0V1000M0 250H1000M0 500H1000M0 750H1000" />
        {mode === "regions" && curve.splits.map((x) => <path key={x} className="raw-curve-split" d={`M${x} 0V1000`} />)}
        <polyline className="raw-curve-line" points={plot.map(([x, y]) => `${x},${1000 - y}`).join(" ")} />
        {mode === "points" && line.map(([x, y], i) => <circle key={i} className={i === selected ? "raw-curve-anchor selected" : "raw-curve-anchor"}
          cx={x} cy={1000 - y} r={i === selected ? 25 : 18} />)}
      </svg>
      {mode === "regions" ? <>
        {curve.regions.map((value, i) => range(regions[i]!, value, -100, 100, (next) => {
          const regions = [...curve.regions] as ToneCurve["regions"];
          regions[i] = next;
          onMove({ ...curve, regions });
        }))}
        {curve.splits.map((value, i) => range(`Split ${i + 1} (%)`, value / 10, ((curve.splits[i - 1] ?? 0) + 50) / 10,
          ((curve.splits[i + 1] ?? 1000) - 50) / 10, (next) => {
            const splits = [...curve.splits] as ToneCurve["splits"];
            splits[i] = Math.round(next * 10);
            onMove({ ...curve, splits });
          }, 0.1))}
      </> : <>
        <label>Point <select value={selected} disabled={disabled} onChange={(event) => selectPoint(Number(event.currentTarget.value))}>
          {line.map(([x], i) => <option key={x} value={i}>{(x / 10).toFixed(1)}% input</option>)}
        </select></label>
        {selected > 0 && selected < line.length - 1 &&
          range("Input", point[0], line[selected - 1]![0] + 1, line[selected + 1]![0] - 1,
            (x) => updateLine(setCurvePoint(line, selected, x, point[1])))}
        {range("Output", point[1], 0, 1000, (y) => updateLine(setCurvePoint(line, selected, point[0], y)))}
        <div className="raw-curve-actions">
          <button type="button" className="button button-small" disabled={disabled || line.length === 16} onClick={() => {
            const gaps = line.slice(1).map(([x], i) => x - line[i]![0]);
            const index = gaps.indexOf(Math.max(...gaps));
            const x = line[index]![0] + Math.floor(gaps[index]! / 2);
            const points = [...line];
            points.splice(index + 1, 0, [x, curveUnit(curveOutput(line, x))]);
            selectPoint(index + 1);
            onKeep({ ...curve, points: { ...curve.points, [channel]: points } });
          }}>Add point</button>
          <button type="button" className="button button-small" disabled={disabled || selected === 0 || selected === line.length - 1}
            onClick={() => onKeep({ ...curve, points: { ...curve.points, [channel]: line.filter((_, i) => i !== selected) } })}>Remove point</button>
        </div>
      </>}
      {range("Saturation refinement", curve.refinement, 0, 100, (refinement) => onMove({ ...curve, refinement }))}
      <button type="button" className="button button-small" aria-pressed={target.on} disabled={disabled || !target.can}
        onClick={target.onToggle}>Adjust on photo</button>
      <details>
        <summary>Curve preset</summary>
        <textarea aria-label="Curve preset JSON" rows={3} value={preset} spellCheck={false} disabled={disabled}
          onChange={(event) => { setPreset(event.currentTarget.value); setInvalid(false); }} />
        <div className="raw-curve-actions">
          <button type="button" className="button button-small" disabled={disabled}
            onClick={() => { setPreset(writeCurvePreset(curve)); setInvalid(false); }}>Show current preset</button>
          <button type="button" className="button button-small" disabled={disabled || !preset.trim()} onClick={() => {
            const parsed = readCurvePreset(preset);
            setInvalid(!parsed);
            if (parsed) onKeep(parsed);
          }}>Apply preset</button>
        </div>
        {invalid && <p role="alert">Enter a valid tone curve preset.</p>}
      </details>
    </div>
  );
}
