import type { TemplateBody } from "../shared/contract.ts";

const AFTER: [TemplateBody["after"], string][] = [["nothing", "Nothing"], ["photoshop", "Open in Photoshop"], ["folder", "Show the folder"]];

/** TIFF and URXM (an encrypted TIFF) let the customer choose the bit depth and the compression. */
export const isTiffLike = (fileType: TemplateBody["fileType"]): boolean => fileType === "tiff" || fileType === "urxm";

/** The "After export" choices: Photoshop can't open a .urxm file. */
export const afterChoices = (fileType: TemplateBody["fileType"]): [TemplateBody["after"], string][] =>
  fileType === "urxm" ? AFTER.filter(([after]) => after !== "photoshop") : AFTER;

/**
 * The body after the file type is changed. JPEG is 8-bit and PSD 16-bit; URXM starts at 16-bit; TIFF keeps the bit
 * depth it had. Only a PSD can have layers, and a URXM can't open in Photoshop afterwards.
 */
export function withFileType(body: TemplateBody, fileType: TemplateBody["fileType"]): TemplateBody {
  return {
    ...body, fileType,
    bits: fileType === "jpeg" ? 8 : fileType === "tiff" ? body.bits : 16,
    layers: fileType === "psd" ? body.layers : "flat",
    after: fileType === "urxm" && body.after === "photoshop" ? "nothing" : body.after,
  };
}
