import { curveUnit } from "../shared/raw-curve.ts";

const linear = (sample: number): number => {
  const value = sample / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** Read a small neighbourhood from the colour-managed screen copy in linear sRGB. */
function screenRgb(image: HTMLImageElement, x: number, y: number): [number, number, number] | null {
  const { naturalWidth, naturalHeight } = image;
  if (!naturalWidth || !naturalHeight) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const left = Math.max(0, Math.min(naturalWidth - 1, Math.round(x * (naturalWidth - 1)) - 1));
  const top = Math.max(0, Math.min(naturalHeight - 1, Math.round(y * (naturalHeight - 1)) - 1));
  try {
    context.drawImage(image, left, top, Math.min(3, naturalWidth - left), Math.min(3, naturalHeight - top), 0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return [linear(r!), linear(g!), linear(b!)];
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

export function screenCurveTone(image: HTMLImageElement, x: number, y: number): number | null {
  const rgb = screenRgb(image, x, y);
  if (!rgb) return null;
  const [r, g, b] = rgb;
  return curveUnit((0.2126 * r + 0.7152 * g + 0.0722 * b) ** (1 / 1.8) * 1000);
}

/** Approximate the working-space HSL selection from the visible, sRGB-gamut preview. */
export function screenColorSample(image: HTMLImageElement, x: number, y: number) {
  const rgb = screenRgb(image, x, y);
  if (!rgb) return null;
  const [r, g, b] = rgb;
  const [red, green, blue] = [
    0.5293 * r + 0.3301 * g + 0.1406 * b,
    0.0984 * r + 0.8734 * g + 0.0282 * b,
    0.0169 * r + 0.1177 * g + 0.8654 * b,
  ].map((linearValue) => linearValue ** (1 / 1.8)) as [number, number, number];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const chroma = max - min;
  if (chroma < 0.015) return null;
  const lightness = (max + min) / 2;
  const sectors = max === red ? (green - blue) / chroma :
    max === green ? 2 + (blue - red) / chroma : 4 + (red - green) / chroma;
  return {
    sampleHue: (Math.round(sectors * 60) + 360) % 360,
    sampleSaturation: Math.round(100 * chroma / (1 - Math.abs(2 * lightness - 1))),
    sampleLightness: Math.round(100 * lightness),
  };
}
