"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { EditingOperation, StudioImage } from "../api";
import studio from "../studio.module.css";
import type { Size } from "./eyes";
import { canShowView, viewForPane } from "./pane-ready";
import styles from "./retouch-panel.module.css";
import type { PaneFrame, RetouchPreview } from "./use-retouch-preview";
import { clampView, fitScale, keyAction, panBy, paneLayout, zoomAt, type Point, type ViewState } from "./view-state";

const KEY_ZOOM = 1.25;

function samePane(a: PaneFrame | null, b: PaneFrame): boolean {
  return Boolean(a && a.layout === b.layout && a.pane.width === b.pane.width && a.pane.height === b.pane.height);
}

/** One pane's size: the host's, halved along the layout's axis while Compare is on. */
function measurePane(width: number, height: number, compare: boolean): PaneFrame {
  const layout = paneLayout(width);
  if (!compare) return { pane: { width, height }, layout };
  return { pane: layout === "row" ? { width: width / 2, height } : { width, height: height / 2 }, layout };
}

/**
 * The live preview on the stage (moved out of RetouchPanel): the canvas host, sized to the photo (twice as wide or
 * tall while Compare is on), reports its pane to the preview; a zoomed view pans by drag, and the wheel and keys zoom.
 * Every change is clamped, then sent to onViewChange.
 */
export function RetouchStage({ preview, image, operation, onViewChange }: {
  preview: RetouchPreview; image: StudioImage; operation: EditingOperation;
  onViewChange: (view: ViewState | null) => void;
}) {
  const { view: load, ready, comparing, compare, viewState, photo, host, retry, onPane } = preview;
  const [frame, setFrame] = useState<PaneFrame | null>(null);
  const compareOn = useRef(compare);
  // The view sent last, until the workspace's view catches up: quick wheel turns and drags build on it.
  const working = useRef<ViewState | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    compareOn.current = compare;
    const element = host.current;
    if (!ready || !element) return;
    const measure = () => {
      const next = measurePane(element.clientWidth, element.clientHeight, compareOn.current);
      setFrame((known) => (samePane(known, next) ? known : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [compare, ready, host]);

  useEffect(() => {
    if (frame) onPane(frame.pane, frame.layout);
  }, [frame, onPane]);

  useEffect(() => {
    working.current = null;
  }, [viewState, frame]);

  const pane = frame?.pane ?? null;
  const showing = pane && canShowView(pane, photo);
  const shown = showing ? viewForPane(viewState, photo, pane) : null;
  const zoomed = Boolean(showing && shown && shown.scale > fitScale(photo, pane));

  /** Clamps and sends a new view; nothing while the pane or photo has no area. */
  function change(next: (current: ViewState, pane: Size) => ViewState) {
    if (!pane || !canShowView(pane, photo)) return;
    const current = working.current ?? viewForPane(viewState, photo, pane);
    const clamped = clampView(next(current, pane), photo, pane);
    working.current = clamped;
    onViewChange(clamped);
  }

  /** A client point in its pane's own CSS px. */
  function panePoint(clientX: number, clientY: number): Point | null {
    const element = host.current;
    if (!element || !pane) return null;
    const rect = element.getBoundingClientRect();
    let x = clientX - rect.left - element.clientLeft;
    let y = clientY - rect.top - element.clientTop;
    if (compare && frame?.layout === "row" && x >= pane.width) x -= pane.width;
    if (compare && frame?.layout === "column" && y >= pane.height) y -= pane.height;
    return { x, y };
  }

  // The wheel needs a listener that is not passive, to keep the page from scrolling while it zooms.
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    wheel.current = (event: WheelEvent) => {
      const at = panePoint(event.clientX, event.clientY);
      if (!at) return;
      event.preventDefault();
      change((current, size) => zoomAt(current, 1.1 ** (-event.deltaY / 100), at, photo, size));
    };
  });
  useEffect(() => {
    const element = host.current;
    if (!ready || !element) return;
    const listener = (event: WheelEvent) => wheel.current(event);
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, [ready, host]);

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !zoomed) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    drag.current = { ...from, x: event.clientX, y: event.clientY };
    change((current, size) => panBy(current, dx, dy, photo, size));
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const action = keyAction(event.key);
    if (!action || !pane || !canShowView(pane, photo)) return;
    const arrow = action === "left" || action === "right" || action === "up" || action === "down";
    // An arrow pans only a zoomed view; otherwise it scrolls the page as usual.
    if (arrow && !zoomed) return;
    event.preventDefault();
    const centre = { x: pane.width / 2, y: pane.height / 2 };
    const stepX = pane.width / 10;
    const stepY = pane.height / 10;
    if (action === "fit") {
      working.current = null;
      onViewChange(null);
    } else if (action === "in" || action === "out") {
      change((current, size) => zoomAt(current, action === "in" ? KEY_ZOOM : 1 / KEY_ZOOM, centre, photo, size));
    } else if (action === "actual") {
      change((current, size) => zoomAt(current, 1 / current.scale, centre, photo, size));
    } else if (action === "left") {
      change((current, size) => panBy(current, stepX, 0, photo, size));
    } else if (action === "right") {
      change((current, size) => panBy(current, -stepX, 0, photo, size));
    } else if (action === "up") {
      change((current, size) => panBy(current, 0, stepY, photo, size));
    } else {
      change((current, size) => panBy(current, 0, -stepY, photo, size));
    }
  }

  const layout = compare ? frame?.layout ?? "row" : "off";
  const name = image.displayName || "Photo";
  const label = compare
    ? `${name}, ${operation.name} preview, before and after`
    : `${name}, ${comparing ? "original" : `${operation.name} preview`}`;
  const aspect = { "--aspect": `${photo.width} / ${photo.height}` } as CSSProperties;
  return (
    <div className={styles.stage} aria-busy={load.status === "loading"}>
      {ready ? (
        <>
          <div ref={host} className={styles.canvasHost} style={aspect} data-compare={layout}
            {...(zoomed ? { "data-zoomed": "" } : {})} tabIndex={0} role="img" aria-label={label}
            onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
            onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd} onKeyDown={keyDown}>
            {compare && <>
              <span className={styles.divider} aria-hidden="true" />
              <span className={styles.paneLabel} aria-hidden="true">Before</span>
              <span className={styles.paneLabel} data-pane="after" aria-hidden="true">{comparing ? "Original" : "After"}</span>
            </>}
          </div>
          {comparing && !compare && <span className={styles.badge}>Original</span>}
        </>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated media preview, sized by CSS. */}
          <img className={styles.placeholder} src={image.previewUrl} alt="" />
          <div className={styles.overlay} role={load.status === "loading" ? "status" : "alert"}>
            <div className={styles.message}>
              {load.status === "loading" && <><LoaderCircle size={20} className={styles.spin} aria-hidden="true" /> Preparing preview…</>}
              {load.status === "nothing" && <p>{load.message}</p>}
              {load.status === "error" && <>
                <p>{load.message}</p>
                <button type="button" className={studio.secondaryButton} onClick={retry}>Retry</button>
              </>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
