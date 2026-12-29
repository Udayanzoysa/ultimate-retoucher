import type { RetouchBundle } from "./bundle.ts";
import { createCpuRenderer } from "./cpu-renderer.ts";
import type { Size } from "./eyes.ts";
import type { RetouchToolDef } from "./tools/types.ts";
import type { ViewState } from "./view-state.ts";
import { createWebglRenderer } from "./webgl-renderer.ts";

/** "off": one pane (After); "row": Before left, After right; "column": Before above, After below. */
export type CompareLayout = "off" | "row" | "column";

/** `view` is in CSS px per photo px (ViewState); `pane` is one pane's CSS size; `dpr` is device px per CSS px. */
export type ViewFrame = { view: ViewState; pane: Size; dpr: number; compare: CompareLayout };

export interface RetouchRenderer {
  /** Sliders are whole numbers 0..100, keyed by the tool's slider keys. Draws at most once per animation frame. */
  render(sliders: Record<string, number>): void;
  /** While on, the After pane shows the unretouched `base` layer. */
  showOriginal(on: boolean): void;
  /**
   * Sizes the canvas to `pane × dpr` (width doubled for "row", height doubled for "column") and draws the view.
   * The renderer draws nothing until the first setView.
   */
  setView(frame: ViewFrame): void;
  dispose(): void;
}

export type RendererOptions = {
  /**
   * Called if the CPU worker fails or the WebGL context is lost. The renderer stays usable for dispose() only;
   * the caller should dispose it and retry on a freshly mounted canvas.
   */
  onError?: (error: unknown) => void;
  /** Skip WebGL2 and use the CPU worker (for a retry after a WebGL failure, on a fresh canvas). */
  preferCpu?: boolean;
};

/**
 * WebGL2 first, then the CPU worker. Note: if WebGL2 gets a context but fails later (shader compile, upload),
 * the canvas is already bound to "webgl2" and cannot give a 2D context; that case throws, and the caller should
 * remount the canvas (e.g. change its React key) before retrying.
 */
export function createRetouchRenderer(
  canvas: HTMLCanvasElement,
  bundle: RetouchBundle,
  tool: RetouchToolDef,
  options: RendererOptions = {},
): RetouchRenderer {
  return (options.preferCpu ? null : createWebglRenderer(canvas, bundle, tool, options))
    ?? createCpuRenderer(canvas, bundle, tool, options);
}
