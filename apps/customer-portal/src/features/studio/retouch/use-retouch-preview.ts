"use client";

import { ApiError } from "@founders/api-client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { getRetouchLayers, type EditingOperation, type HealSpot } from "../api";
import type { RetouchBundle } from "./bundle";
import type { EyeEntry, Size } from "./eyes";
import { acceptResult, initialLoad, nextLoad } from "./load-state";
import { canShowView, viewForPane } from "./pane-ready";
import { changedSliders, initialSliders } from "./params";
import { createRetouchRenderer, type RetouchRenderer } from "./renderer";
import { retouchTools, savesMask, type RetouchToolDef } from "./tools";
import { eyesViewport, zoomToEyesState, type ViewState } from "./view-state";
import styles from "./retouch-panel.module.css";

export type PreviewView =
  | { status: "loading" }
  | { status: "ready"; bundle: RetouchBundle; requestId: number }
  | { status: "nothing"; message: string }
  | { status: "error"; message: string };

export type RetouchPreviewInput = {
  originalId: string; baseJobId?: string; operation: EditingOperation; spots?: HealSpot[];
  referenceImageId?: string; savedParams?: Record<string, number>; disabled: boolean; canApply: boolean;
  onParamsChange: (params: Record<string, number> | null, moved?: boolean) => void; onApply: () => void;
  /** Before and After side by side. */
  compare: boolean;
  /** The zoom and pan in photo px, or null for the fit. */
  view: ViewState | null;
  onViewChange: (view: ViewState | null) => void;
};

/** One pane's CSS size as the stage measured it, and the way two panes would sit. */
export type PaneFrame = { pane: Size; layout: "row" | "column" };

export type RetouchPreview = {
  tool: RetouchToolDef | undefined; maskTool: boolean; view: PreviewView; ready: boolean;
  sliders: Record<string, number>; defaults: Record<string, number>; hasChanges: boolean; comparing: boolean;
  applyOff: boolean; host: RefObject<HTMLDivElement | null>; applyButton: RefObject<HTMLButtonElement | null>;
  change(key: string, value: number): void; reset(): void; retry(): void; setComparing(on: boolean): void;
  apply(): void;
  compare: boolean;
  /** The zoom and pan (named viewState: `view` is the preview's load state). */
  viewState: ViewState | null;
  /** The photo's px: the bundle's photo size, else the preview's; zero while the preview is not ready. */
  photo: Size;
  eyes: EyeEntry[];
  eyesState: { enabled: boolean; reason: string | null };
  zoomToEyes(): void;
  /** The stage reports one pane's size; a pane or photo with no area is never shown. */
  onPane(pane: Size, layout: "row" | "column"): void;
  onViewChange: (view: ViewState | null) => void;
};

const noPhoto: Size = { width: 0, height: 0 };

function showView(
  instance: RetouchRenderer | null, frame: PaneFrame | null, view: ViewState | null, compare: boolean, photo: Size,
) {
  if (!instance || !frame || !canShowView(frame.pane, photo)) return;
  instance.setView({
    view: viewForPane(view, photo, frame.pane), pane: frame.pane, dpr: window.devicePixelRatio,
    compare: compare ? frame.layout : "off",
  });
}

const renderFailure = "The live preview couldn’t start in this browser.";

/** The live retouch preview's state and effects for one image and one local tool (moved out of RetouchPanel). */
export function useRetouchPreview({
  originalId, baseJobId, operation, spots, referenceImageId, savedParams, disabled, canApply, onParamsChange, onApply,
  compare, view: viewState, onViewChange,
}: RetouchPreviewInput): RetouchPreview {
  const tool = retouchTools[operation.code];
  const maskTool = savesMask(operation.code);
  const [view, setView] = useState<PreviewView>({ status: "loading" });
  const [sliders, setSliders] = useState<Record<string, number>>({});
  const [comparing, setComparing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [reload, setReload] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<RetouchRenderer | null>(null);
  const load = useRef(initialLoad);
  const requests = useRef(0);
  // The last pane the stage reported: state, so a new pane is drawn; and a ref, so Zoom to eyes reads the newest.
  const [paneFrame, setPaneFrame] = useState<PaneFrame | null>(null);
  const lastPane = useRef<PaneFrame | null>(null);
  const photo = view.status === "ready" ? view.bundle.photo ?? { width: view.bundle.width, height: view.bundle.height } : noPhoto;
  const latest = useRef({ sliders, comparing, onParamsChange, spots, savedParams, paneFrame, viewState, compare, photo });
  useEffect(() => {
    latest.current = { sliders, comparing, onParamsChange, spots, savedParams, paneFrame, viewState, compare, photo };
  });
  const spotsKey = spots ? JSON.stringify(spots) : "";

  // Fetch the layer bundle. A newer request (or unmount) aborts the older fetch, and acceptResult drops any
  // result that still arrives for a superseded request, so a stale bundle is never drawn.
  useEffect(() => {
    if (!tool) return;
    const requestId = ++requests.current;
    load.current = nextLoad(load.current, requestId);
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && acceptResult(load.current, requestId);
    setView({ status: "loading" });
    setAttempt(0);
    setComparing(false);
    latest.current.onParamsChange(null);
    const marks = latest.current.spots;
    getRetouchLayers(originalId, {
      operation: operation.code,
      ...(baseJobId ? { baseJobId } : {}),
      ...(marks ? { spots: marks } : {}),
      ...(referenceImageId ? { referenceImageId } : {}),
    }, controller.signal).then((bundle) => {
      if (!current()) return;
      if (bundle.operation !== operation.code) throw new Error("The preview doesn’t match this tool.");
      const opening = initialSliders(tool.sliderKeys, bundle.sliders, latest.current.savedParams);
      setSliders(opening);
      setView({ status: "ready", bundle, requestId });
      latest.current.onParamsChange(changedSliders(opening, bundle.sliders));
    }).catch((reason: unknown) => {
      if (!current()) return;
      if (reason instanceof ApiError && reason.status === 422) {
        setView({ status: "nothing", message: reason.message });
      } else {
        setView({ status: "error", message: reason instanceof ApiError ? reason.message : "The preview couldn’t load." });
      }
    });
    return () => controller.abort();
  }, [tool, originalId, baseJobId, operation.code, spotsKey, referenceImageId, reload]);

  // One renderer per canvas, and a new canvas element for every renderer: this effect re-runs per (bundle request,
  // attempt), creates the canvas, and removes it on cleanup. dispose() loses the WebGL context, so a canvas is
  // never reused (this also holds under Strict Mode's double effects). A failure (WebGL setup, lost context, CPU
  // worker error) retries once on a fresh canvas with the CPU renderer; a second failure shows the error state.
  useEffect(() => {
    const container = host.current;
    if (view.status !== "ready" || !tool || !container) return;
    const element = document.createElement("canvas");
    element.className = styles.preview;
    // First child: the stage's divider and pane labels are React's, drawn over it.
    container.prepend(element);
    let live = true;
    let instance: RetouchRenderer | null = null;
    const stop = () => {
      live = false;
      instance?.dispose();
      if (renderer.current === instance) renderer.current = null;
      element.remove();
    };
    const fail = () => {
      if (!live) return;
      stop();
      if (attempt === 0) setAttempt(1);
      else setView({ status: "error", message: renderFailure });
    };
    try {
      instance = createRetouchRenderer(element, view.bundle, tool, { onError: fail, preferCpu: attempt > 0 });
    } catch {
      fail();
      return;
    }
    renderer.current = instance;
    instance.render(latest.current.sliders);
    instance.showOriginal(latest.current.comparing);
    const shown = latest.current;
    showView(instance, shown.paneFrame, shown.viewState, shown.compare, shown.photo);
    return stop;
  }, [view, tool, attempt]);

  useEffect(() => {
    renderer.current?.render(sliders);
  }, [sliders]);

  useEffect(() => {
    renderer.current?.showOriginal(comparing);
  }, [comparing]);

  // Again whenever the pane, the zoom, Compare or the photo changes.
  const { width: photoWidth, height: photoHeight } = photo;
  useEffect(() => {
    showView(renderer.current, paneFrame, viewState, compare, { width: photoWidth, height: photoHeight });
  }, [paneFrame, viewState, compare, photoWidth, photoHeight]);

  const onPane = useCallback((pane: Size, layout: "row" | "column") => {
    const next = { pane: { width: pane.width, height: pane.height }, layout };
    lastPane.current = next;
    setPaneFrame((known) => known && known.layout === layout && known.pane.width === pane.width
      && known.pane.height === pane.height ? known : next);
  }, []);

  const ready = view.status === "ready";
  const applyOff = !ready || !canApply || disabled;
  // Saving a mask leaves the panel open with its button off while the job runs, which drops the keyboard's focus: it
  // comes back when the button does, unless it went elsewhere. Any other tool leaves for its new version, or asks first.
  const applyButton = useRef<HTMLButtonElement>(null);
  const applyHadFocus = useRef(false);
  useEffect(() => {
    if (applyOff) return;
    if (applyHadFocus.current && document.activeElement === document.body) applyButton.current?.focus();
    applyHadFocus.current = false;
  }, [applyOff]);

  const defaults = ready ? view.bundle.sliders : {};
  const changed = ready ? changedSliders(sliders, defaults) : {};
  const hasChanges = Object.keys(changed).length > 0;
  const eyes = ready ? view.bundle.eyes ?? [] : [];
  const eyesState = zoomToEyesState(ready, tool?.eyes !== undefined, eyes);

  function change(key: string, value: number) {
    const next = { ...sliders, [key]: value };
    setSliders(next);
    if (ready) onParamsChange(changedSliders(next, defaults), true);
  }

  function reset() {
    if (!ready || !tool) return;
    setSliders(initialSliders(tool.sliderKeys, defaults));
    onParamsChange({}, true);
  }

  function retry() {
    setReload((count) => count + 1);
  }

  function zoomToEyes() {
    const known = lastPane.current;
    if (!ready || !known || !canShowView(known.pane, photo)) return;
    onViewChange(eyesViewport(eyes, known.pane, photo));
  }

  function apply() {
    applyHadFocus.current = maskTool && Boolean(applyButton.current?.matches(":focus-visible"));
    onApply();
  }

  return {
    tool, maskTool, view, ready, sliders, defaults, hasChanges, comparing, applyOff, host, applyButton,
    change, reset, retry, setComparing, apply,
    compare, viewState, photo, eyes, eyesState, zoomToEyes, onPane, onViewChange,
  };
}
