import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { RawRecipeV2 } from "../shared/raw.ts";
import { STAGE_C_CONTROLS } from "../shared/raw-stage-c.ts";
import { cropRect, cropTrims, drawCrop, FULL_CROP, lockCrop, moveCrop, type CropPoint, type CropRect } from "./raw-crop.ts";

type Drag = { id: number; start: CropPoint; rect: CropRect; previous: CropRect; mode: "draw" | "move" | "corner"; anchor: CropPoint };
const clamp = (value: number) => Math.max(0, Math.min(100, value));

export function RawCropDialog({ url, geometry, onApply, onClose }: {
  url: string; geometry: RawRecipeV2["geometry"];
  onApply: (geometry: NonNullable<RawRecipeV2["geometry"]>) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState(() => cropRect(geometry));
  const [aspect, setAspect] = useState(geometry?.aspect ?? 0);
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const [picture, setPicture] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFit({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const imageRatio = picture.width / picture.height;
  const ready = imageRatio > 0 && fit.width > 0 && fit.height > 0;
  const scale = ready ? Math.min(fit.width / picture.width, fit.height / picture.height) : 0;
  const bounded = lockCrop(cropRect(cropTrims(rect)), aspect, imageRatio);
  const location = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: clamp((event.clientX - box.left) * 100 / box.width), y: clamp((event.clientY - box.top) * 100 / box.height) };
  };
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (!ready || event.button !== 0 || drag.current) return;
    const start = location(event);
    const corner = (event.target as HTMLElement).dataset.corner;
    const isFull = bounded.left === 0 && bounded.top === 0 && bounded.right === 100 && bounded.bottom === 100;
    const moving = !isFull && (event.target as HTMLElement).classList.contains("raw-crop-selection");
    const anchor = { x: corner?.endsWith("l") ? bounded.right : bounded.left, y: corner?.startsWith("t") ? bounded.bottom : bounded.top };
    drag.current = { id: event.pointerId, start, rect: moving ? bounded : rect, previous: rect,
      anchor, mode: corner ? "corner" : moving ? "move" : "draw" };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const point = location(event);
    if (active.mode === "move") setRect(moveCrop(active.rect, point.x - active.start.x, point.y - active.start.y));
    else setRect(drawCrop(active.mode === "corner" ? active.anchor : active.start, point));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    setRect(drag.current.previous);
    end(event);
  };
  const apply = () => {
    if (ready && !failed) onApply({ ...geometry, ...cropTrims(rect), aspect });
  };
  return (
    <dialog className="raw-crop-dialog" ref={dialog} aria-label="Crop photo"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement) return;
        const offsets: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
        if (Object.hasOwn(offsets, event.key)) {
          const [x, y] = offsets[event.key]!;
          event.preventDefault();
          setRect((current) => moveCrop(lockCrop(current, aspect, imageRatio), x, y));
        }
      }}>
      <div className="raw-crop-toolbar">
        <label>Aspect <select value={aspect} onChange={(event) => setAspect(Number(event.currentTarget.value))}>
          {STAGE_C_CONTROLS.geometry.aspect[4].map((name, index) => <option key={name} value={index}>{name}</option>)}
        </select></label>
        <button type="button" className="button button-small" onClick={() => { setRect(FULL_CROP); setAspect(0); }}>Reset</button>
        <button type="button" className="button button-small" onClick={onClose}>Cancel</button>
        <button type="button" className="button button-small" disabled={!ready || failed} onClick={apply}>Apply crop</button>
      </div>
      <div className="raw-crop-frame" ref={frame}>
        {failed && <p role="status">The full frame preview could not be opened.</p>}
        <div className="raw-crop-picture" tabIndex={0} aria-label="Crop selection"
          style={{ width: picture.width * scale, height: picture.height * scale }}
          onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}>
          <img src={url} alt="" draggable={false} onLoad={(event) => {
            const img = event.currentTarget;
            setPicture({ width: img.naturalWidth, height: img.naturalHeight });
          }} onError={() => setFailed(true)} />
          {ready && <div className="raw-crop-selection" style={{ left: bounded.left + "%", top: bounded.top + "%",
            width: (bounded.right - bounded.left) + "%", height: (bounded.bottom - bounded.top) + "%" }}>
            {["tl", "tr", "bl", "br"].map((corner) => <span key={corner} data-corner={corner} />)}
          </div>}
        </div>
      </div>
    </dialog>
  );
}
