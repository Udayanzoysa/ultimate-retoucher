import type { RetouchBundle } from "./bundle.ts";
import { eyePatch } from "./eyes.ts";
import { toImageData, toUnitSliders } from "./image-data.ts";
import type { RendererOptions, RetouchRenderer, ViewFrame } from "./renderer.ts";
import type { RetouchPreviewRequest, RetouchPreviewResult } from "./retouch-preview.worker.ts";
import type { RetouchToolDef } from "./tools/types.ts";
import { frameSize, photoOf, snapView, viewEyes } from "./view-glsl.ts";
import { deviceRect } from "./view-state.ts";

export { toImageData } from "./image-data.ts";

type Layer = HTMLCanvasElement;

function layerCanvas(image: ImageData): Layer {
  const layer = document.createElement("canvas");
  layer.width = image.width;
  layer.height = image.height;
  const context = layer.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  context.putImageData(image, 0, 0);
  return layer;
}

/**
 * CPU fallback: runs `tool.compositeCpu` in a worker, coalescing slider revisions like manual-preview.tsx
 * (at most one render in flight, the newest pending request is posted on the next animation frame,
 * and stale results are never drawn).
 *
 * The view pass: the composite and the base live in two offscreen canvases at the bundle's size. draw() clips to
 * each pane, draws the offscreen canvas scaled to the photo's device rect (smoothing on), then each eye's
 * eyePatch at its box (the slider's strength in After, 0 in Before). Nothing is drawn until the first setView.
 */
export function createCpuRenderer(
  canvas: HTMLCanvasElement,
  bundle: RetouchBundle,
  tool: RetouchToolDef,
  options: RendererOptions = {},
): RetouchRenderer {
  const base = bundle.layers.get("base");
  if (!base) throw new Error('Retouch bundle is missing layer "base".');
  const { width, height } = bundle;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");

  const photo = photoOf(bundle);
  const eyes = viewEyes(bundle, tool);

  const worker = new Worker(new URL("./retouch-preview.worker.ts", import.meta.url), { type: "module" });
  // The bundle is copied (not transferred): the caller keeps its own copy.
  const load: RetouchPreviewRequest = { type: "bundle", bundle, tool: tool.code };
  worker.postMessage(load);

  const strengthOf = (unitSliders: Record<string, number>) => (eyes ? (unitSliders[eyes.slider] ?? 0) : 0);

  let baseLayer: Layer | null = null;
  let compositeLayer: Layer | null = null;
  /** Eye patches by strength: Before (0) is kept; After is rebuilt when its strength changes. */
  let beforePatches: Layer[] | null = null;
  let afterPatches: { strength: number; layers: Layer[] } | null = null;
  let original = false;
  let view: ViewFrame | null = null;
  let disposed = false;
  let frame: number | null = null;
  let busy = false;
  let revision = 0;
  let displayedRevision = 0;
  let pending: Extract<RetouchPreviewRequest, { type: "render" }> | undefined;
  /** The strength of the request in flight, and of the composite on show. */
  let inFlightStrength = 0;
  let displayedStrength = 0;

  const patches = (strength: number): Layer[] =>
    eyes
      ? eyes.list.map(({ entry }) => {
        const patch = eyePatch(bundle, entry, eyes.term, strength);
        // eyePatch allocates its own ArrayBuffer; its type only says ArrayBufferLike.
        return layerCanvas(new ImageData(patch.data as Uint8ClampedArray<ArrayBuffer>, patch.width, patch.height));
      })
      : [];

  const patchesFor = (before: boolean): Layer[] => {
    if (before) return (beforePatches ??= patches(0));
    if (afterPatches?.strength !== displayedStrength) afterPatches = { strength: displayedStrength, layers: patches(displayedStrength) };
    return afterPatches.layers;
  };

  const draw = () => {
    if (disposed || !view) return;
    const size = frameSize(view);
    const snapped = snapView(view.view, view.dpr);
    const photoRect = deviceRect(snapped, view.dpr, { x0: 0, y0: 0, x1: photo.width, y1: photo.height });
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const panes = view.compare === "off" ? 1 : 2;
    for (let pane = 0; pane < panes; pane += 1) {
      const before = (view.compare !== "off" && pane === 0) || (original && (view.compare === "off" || pane === 1));
      const source = before ? (baseLayer ??= layerCanvas(new ImageData(toImageData(base.data, width, height), width, height))) : compositeLayer;
      if (!source) continue;
      const left = view.compare === "row" ? pane * size.pane.width : 0;
      const top = view.compare === "column" ? pane * size.pane.height : 0;
      context.save();
      context.beginPath();
      context.rect(left, top, size.pane.width, size.pane.height);
      context.clip();
      context.translate(left, top);
      context.imageSmoothingEnabled = true;
      context.drawImage(source, photoRect.x, photoRect.y, photoRect.width, photoRect.height);
      if (eyes) {
        const layers = patchesFor(before);
        eyes.list.forEach(({ box }, i) => {
          const rect = deviceRect(snapped, view!.dpr, box);
          context.drawImage(layers[i], rect.x, rect.y, rect.width, rect.height);
        });
      }
      context.restore();
    }
  };

  function schedule() {
    if (disposed || busy || frame !== null || !pending) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (!pending) return;
      busy = true;
      inFlightStrength = strengthOf(pending.sliders);
      worker.postMessage(pending);
      pending = undefined;
    });
  }

  worker.onmessage = ({ data }: MessageEvent<RetouchPreviewResult>) => {
    busy = false;
    if (data.revision > displayedRevision) {
      displayedRevision = data.revision;
      displayedStrength = inFlightStrength;
      compositeLayer = layerCanvas(new ImageData(new Uint8ClampedArray(data.pixels), width, height));
      redraw();
    }
    schedule();
  };
  const fail = (error: unknown) => {
    if (disposed) return;
    options.onError?.(error);
  };
  const redraw = () => { try { draw(); } catch (error) { fail(error); } };
  worker.onerror = fail;
  worker.onmessageerror = fail;

  return {
    render(sliders) {
      pending = { type: "render", revision: ++revision, sliders: toUnitSliders(sliders, tool.sliderKeys) };
      schedule();
    },
    showOriginal(on) {
      original = on;
      redraw();
    },
    setView(next) {
      view = next;
      const { canvas: size } = frameSize(next);
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      redraw();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      pending = undefined;
      worker.terminate();
    },
  };
}
