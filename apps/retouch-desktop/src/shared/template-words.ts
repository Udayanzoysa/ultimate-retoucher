import type { TemplateBody } from "./contract.ts";

export const SPACE_NAMES: Record<TemplateBody["colourSpace"], string> = {
  "srgb": "sRGB", "adobe-rgb": "Adobe RGB (1998)", "display-p3": "Display P3", "prophoto": "ProPhoto RGB",
  "source": "the photo’s own profile",
};
export const COMPRESSION_NAMES = { none: "no compression", lzw: "LZW", zip: "ZIP" } as const;
