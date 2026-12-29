import { eyesOf, photoSizeOf, type EyeEntry, type Size } from "./eyes.ts";

export type RetouchLayer = { width: number; height: number; channels: number; data: Float32Array };

export type RetouchBundle = {
  operation: string;
  width: number;
  height: number;
  analysisVersion: number | string; // Skin Mask's also carries its scoring file's hash
  sliders: Record<string, number>;
  layers: Map<string, RetouchLayer>;
  eyes?: EyeEntry[]; // the eye tools' entries; empty for every other tool
  photo?: Size; // the full photo size, when the header gives it
};

type BundleHeader = Omit<RetouchBundle, "layers" | "eyes" | "photo"> & {
  eyes?: unknown;
  photo?: unknown;
  layers: { name: string; width: number; height: number; channels: number; offset: number }[];
};

export function halfToFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

export function decodeBundle(buffer: ArrayBuffer): RetouchBundle {
  const view = new DataView(buffer);
  if (buffer.byteLength < 4) throw new Error("Retouch bundle is truncated.");
  const headerLength = view.getUint32(0, true);
  if (4 + headerLength > buffer.byteLength) throw new Error("Retouch bundle header is truncated.");
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)),
  ) as BundleHeader;
  const dataStart = 4 + headerLength + ((8 - ((4 + headerLength) % 8)) % 8);
  const layers = new Map<string, RetouchLayer>();
  for (const entry of header.layers) {
    const count = entry.width * entry.height * entry.channels;
    const start = dataStart + entry.offset;
    if (start + count * 2 > buffer.byteLength) throw new Error(`Retouch layer "${entry.name}" is truncated.`);
    const data = new Float32Array(count);
    for (let i = 0; i < count; i += 1) data[i] = halfToFloat(view.getUint16(start + i * 2, true));
    layers.set(entry.name, { width: entry.width, height: entry.height, channels: entry.channels, data });
  }
  return {
    operation: header.operation,
    width: header.width,
    height: header.height,
    analysisVersion: header.analysisVersion,
    sliders: header.sliders,
    layers,
    eyes: eyesOf(header.eyes),
    photo: photoSizeOf(header.photo) ?? undefined,
  };
}
