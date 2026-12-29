import type { RetouchBundle } from "./bundle.ts";
import { toImageData } from "./image-data.ts";
import { retouchTools } from "./tools/index.ts";
import type { RetouchToolDef } from "./tools/types.ts";

export type RetouchPreviewRequest =
  | { type: "bundle"; bundle: RetouchBundle; tool: string }
  /** Sliders are already 0..1. */
  | { type: "render"; revision: number; sliders: Record<string, number> };

/** `pixels` is RGBA8, width * height * 4 bytes. */
export type RetouchPreviewResult = { revision: number; pixels: ArrayBuffer };

const context = self as unknown as {
  onmessage: ((event: MessageEvent<RetouchPreviewRequest>) => void) | null;
  postMessage: (message: RetouchPreviewResult, transfer: Transferable[]) => void;
};

let state: { bundle: RetouchBundle; tool: RetouchToolDef; out: Float32Array } | undefined;

context.onmessage = ({ data }) => {
  if (data.type === "bundle") {
    const tool = retouchTools[data.tool];
    if (!tool) throw new Error(`Unknown retouch tool "${data.tool}".`);
    state = { bundle: data.bundle, tool, out: new Float32Array(data.bundle.width * data.bundle.height * 3) };
    return;
  }
  if (!state) throw new Error("Retouch preview bundle is missing.");

  const { bundle, tool, out } = state;
  tool.compositeCpu(bundle, data.sliders, out);
  const pixels = toImageData(out, bundle.width, bundle.height).buffer;
  context.postMessage({ revision: data.revision, pixels }, [pixels]);
};
