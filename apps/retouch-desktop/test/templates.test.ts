import assert from "node:assert/strict";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import {
  EXTENSION, READY_MADE, checkTemplate, describeTemplate, estimateBytes, isAbsoluteFolder, outputName, outputSize,
} from "../src/main/templates.ts";
import type { TemplateBody } from "../src/shared/contract.ts";

const [web, client, print] = READY_MADE.map((t) => t.body) as [TemplateBody, TemplateBody, TemplateBody];

test("ready-made templates are exactly these four", () => {
  assert.deepEqual(READY_MADE, [
    {
      id: "ready-web-srgb-2048", name: "Web sRGB 2048 px", readyMade: true, version: 1,
      body: {
        v: 1, fileType: "jpeg", quality: 85, bits: 8, compression: "zip", layers: "flat", colourSpace: "srgb",
        size: { mode: "long-edge", pixels: 2048 }, ppi: 72, sharpen: "screen", metadata: "copyright-contact",
        removeLocation: true, suffix: "_Web", addNumber: false, folder: { mode: "beside" }, after: "nothing",
      },
    },
    {
      id: "ready-client-jpeg", name: "Client JPEG full size", readyMade: true, version: 1,
      body: {
        v: 1, fileType: "jpeg", quality: 95, bits: 8, compression: "zip", layers: "flat", colourSpace: "srgb",
        size: { mode: "full" }, ppi: 300, sharpen: "none", metadata: "all",
        removeLocation: false, suffix: "_Final", addNumber: false, folder: { mode: "beside" }, after: "nothing",
      },
    },
    {
      id: "ready-print-tiff", name: "Print Adobe RGB 16-bit TIFF", readyMade: true, version: 1,
      body: {
        v: 1, fileType: "tiff", quality: 90, bits: 16, compression: "zip", layers: "flat", colourSpace: "adobe-rgb",
        size: { mode: "full" }, ppi: 300, sharpen: "print", metadata: "all",
        removeLocation: false, suffix: "_Print", addNumber: false, folder: { mode: "beside" }, after: "nothing",
      },
    },
    {
      id: "ready-photoshop-layered", name: "Photoshop layered PSD", readyMade: true, version: 1,
      body: {
        v: 1, fileType: "psd", quality: 90, bits: 16, compression: "zip", layers: "layered", colourSpace: "source",
        size: { mode: "full" }, ppi: 300, sharpen: "none", metadata: "all",
        removeLocation: false, suffix: "_Layered", addNumber: false, folder: { mode: "beside" }, after: "photoshop",
      },
    },
  ]);
  assert.equal(READY_MADE.length, 4);
  for (const template of READY_MADE) assert.deepEqual(checkTemplate(template.body), template.body);
});

test("output names", () => {
  assert.deepEqual(EXTENSION, { jpeg: ".jpg", tiff: ".tif", psd: ".psd", urxm: ".urxm" });
  assert.equal(outputName("IMG_1234.tif", web, 1), "IMG_1234_Web.jpg");
  assert.equal(outputName("IMG_1234.tif", { ...client, addNumber: true }, 7), "IMG_1234_Final_007.jpg");
  assert.equal(outputName("a.b.png", print, 1), "a.b_Print.tif");
  assert.equal(outputName("noext", { ...print, fileType: "psd", bits: 16 }, 1), "noext_Print.psd");
  assert.equal(outputName("x.jpg", { ...client, addNumber: true }, 1234), "x_Final_1234.jpg");
});

test("output size is never enlarged", () => {
  assert.deepEqual(outputSize(3000, 2000, web), { width: 2048, height: 1365 });
  assert.deepEqual(outputSize(6000, 4000, { ...web, size: { mode: "megapixels", megapixels: 6 } }), { width: 3000, height: 2000 });
  assert.deepEqual(outputSize(3000, 2000, { ...web, size: { mode: "long-edge", pixels: 8000 } }), { width: 3000, height: 2000 });
  assert.deepEqual(outputSize(3000, 2000, client), { width: 3000, height: 2000 });
});

test("output size rounds halves up and is at least 1 px", () => {
  // 1001 x 2000 at long edge 1000: width 500.5 rounds up to 501
  assert.deepEqual(outputSize(1001, 2000, { ...web, size: { mode: "long-edge", pixels: 1000 } }), { width: 501, height: 1000 });
  // 2000 x 1001 at 0.5 megapixels (a half in width, rounds up): scale 0.49975 gives 999.5 x 500.25, which round to 1000 x 500
  assert.deepEqual(outputSize(2000, 1001, { ...web, size: { mode: "megapixels", megapixels: 0.5 } }), { width: 1000, height: 500 });
  // 4001 x 3 at long edge 2000: height 1.4996 rounds down to 1
  assert.deepEqual(outputSize(4001, 3, { ...web, size: { mode: "long-edge", pixels: 2000 } }), { width: 2000, height: 1 });
  // 20000 x 1 at long edge 16: height 0.0008 rounds to 0 and is kept at 1
  assert.deepEqual(outputSize(20000, 1, { ...web, size: { mode: "long-edge", pixels: 16 } }), { width: 16, height: 1 });
  assert.deepEqual(outputSize(4000, 3000, { ...web, size: { mode: "long-edge", pixels: 2001 } }), { width: 2001, height: 1501 });
});

test("a chosen folder must be absolute by the platform's rule", () => {
  for (const path of ["C:\\out", "C:/out", "\\\\s\\h", "//s/h"]) assert.equal(isAbsoluteFolder(path, "win32"), true, path);
  for (const path of ["/out", "\\out", "C:out", "out", ""]) assert.equal(isAbsoluteFolder(path, "win32"), false, path);
  assert.equal(isAbsoluteFolder("/Users/x", "darwin"), true);
  assert.equal(isAbsoluteFolder("relative", "darwin"), false);
});

test("descriptions", () => {
  assert.equal(describeTemplate(web), "JPEG 8-bit · sRGB · 2048 px long edge · beside the original");
  assert.equal(describeTemplate(print), "TIFF 16-bit ZIP · Adobe RGB (1998) · full size · beside the original");
  assert.equal(describeTemplate({ ...client, size: { mode: "megapixels", megapixels: 6 }, colourSpace: "source" }),
    "JPEG 8-bit · the photo’s own profile · 6 megapixels · beside the original");
  assert.equal(describeTemplate({ ...print, fileType: "psd", compression: "zip", colourSpace: "prophoto",
    folder: { mode: "chosen", path: "D:\\Out" } }), "PSD 16-bit · ProPhoto RGB · full size · in D:\\Out");
  assert.equal(describeTemplate({ ...print, bits: 8, compression: "none", colourSpace: "display-p3" }),
    "TIFF 8-bit no compression · Display P3 · full size · beside the original");
  assert.equal(describeTemplate({ ...print, compression: "lzw" }).startsWith("TIFF 16-bit LZW ·"), true);
});

test("a layered PSD is described as layered", () => {
  assert.equal(describeTemplate(READY_MADE[3]!.body), "PSD 16-bit layered · the photo’s own profile · full size · beside the original");
  assert.equal(describeTemplate({ ...READY_MADE[3]!.body, layers: "flat" }).startsWith("PSD 16-bit · "), true);
});

test("size estimates", () => {
  assert.equal(estimateBytes(6000, 4000, print), 158_465_536);
  assert.equal(estimateBytes(3000, 2000, web), 9_290_752);
  const full = { size: { mode: "full" } } as const;
  assert.equal(estimateBytes(1000, 1000, { ...full, bits: 16, layers: "flat" }), 6_665_536);
  assert.equal(estimateBytes(1000, 1000, { ...full, bits: 16, layers: "layered" }, 3), 33_065_536);
  assert.equal(estimateBytes(1000, 1000, { ...full, bits: 16, layers: "layered" }, 7), 59_465_536);
  assert.equal(estimateBytes(1000, 1000, { ...full, bits: 16, layers: "layered" }), 13_265_536);
  assert.equal(estimateBytes(1000, 1000, { ...full, bits: 16, layers: "flat" }, 3), 6_665_536);
});

function refuses(body: unknown, code: string, message: string) {
  assert.throws(() => checkTemplate(body), (error: unknown) =>
    error instanceof RetouchError && error.code === code && error.message === message);
}
const invalid = (body: unknown, message: string) => refuses(body, "invalid", message);
const tiff = print;

test("checkTemplate returns a clean copy of a good body", () => {
  const copy = checkTemplate(web);
  assert.notEqual(copy, web);
  assert.deepEqual(copy, web);
  assert.deepEqual(checkTemplate({ ...web, size: { mode: "megapixels", megapixels: 0.1 } }).size, { mode: "megapixels", megapixels: 0.1 });
  assert.deepEqual(checkTemplate({ ...web, folder: { mode: "chosen", path: process.platform === "win32" ? "C:\\Out" : "/out" } }).folder.mode, "chosen");
  assert.equal(checkTemplate({ ...web, suffix: "_Café 2-é" }).suffix, "_Café 2-é");
  assert.equal(checkTemplate({ ...web, suffix: "" }).suffix, "");
});

test("checkTemplate refuses each rule with its message", () => {
  invalid({ ...web, bits: 16 }, "JPEG files are 8-bit.");
  invalid({ ...tiff, fileType: "psd", bits: 8 }, "PSD files are written in 16-bit.");
  invalid({ ...tiff, bits: 12 }, "TIFF files are 8 or 16-bit.");
  invalid({ ...tiff, bits: "16" }, "TIFF files are 8 or 16-bit.");
  invalid({ ...web, layers: "layered" }, "Only PSD files can have layers.");
  invalid({ ...tiff, layers: "layered" }, "Only PSD files can have layers.");
  assert.equal(checkTemplate({ ...tiff, fileType: "psd", compression: "zip", layers: "layered" }).layers, "layered");
  assert.equal(checkTemplate(READY_MADE[3]!.body).layers, "layered");
  for (const quality of [-1, 101, 85.5, NaN, Infinity, "85", true, null])
    invalid({ ...web, quality }, "Quality must be a whole number from 0 to 100.");
  for (const pixels of [15, 30_001, 2048.5, NaN, Infinity, "2048", true])
    invalid({ ...web, size: { mode: "long-edge", pixels } }, "The long edge must be from 16 to 30,000 pixels.");
  for (const megapixels of [0.09, 102.1, NaN, Infinity, "6", true])
    invalid({ ...web, size: { mode: "megapixels", megapixels } }, "Megapixels must be from 0.1 to 102.");
  for (const ppi of [0, 1201, 72.5, NaN, Infinity, "72", true])
    invalid({ ...web, ppi }, "Resolution must be from 1 to 1,200 ppi.");
  for (const suffix of ["a/b", "a.b", "é!", "x".repeat(41), 5, null])
    invalid({ ...web, suffix }, "The name ending can use letters, numbers, spaces, - and _ only, up to 40.");
  for (const path of ["relative/dir", "", 5, undefined])
    invalid({ ...web, folder: { mode: "chosen", path } }, "Choose a folder for this template.");
  // The edges are allowed.
  checkTemplate({ ...web, quality: 0 });
  checkTemplate({ ...web, quality: 100 });
  checkTemplate({ ...web, ppi: 1 });
  checkTemplate({ ...web, ppi: 1200 });
  checkTemplate({ ...web, size: { mode: "long-edge", pixels: 16 } });
  checkTemplate({ ...web, size: { mode: "long-edge", pixels: 30_000 } });
  checkTemplate({ ...web, size: { mode: "megapixels", megapixels: 102 } });
  checkTemplate({ ...web, suffix: "x".repeat(40) });
});

test("a newer version is reported first, even with unknown fields", () => {
  const newer = "This template was made by a newer version of Ultimate Retoucher.";
  refuses({ ...web, v: 2 }, "newer", newer);
  refuses({ ...web, v: 2, extra: 1 }, "newer", newer);
  refuses({ ...web, v: "1" }, "newer", newer);
  refuses({ ...web, v: 1.5 }, "newer", newer);
  const { v: _v, ...noV } = web;
  refuses(noV, "newer", newer);
  refuses({}, "newer", newer);
});

test("unknown fields and missing fields", () => {
  const unknown = "This template has a setting this version of Ultimate Retoucher doesn’t know.";
  invalid({ ...web, extra: true }, unknown);
  invalid({ ...web, size: { mode: "full", pixels: 100 } }, unknown);
  invalid({ ...web, size: { mode: "long-edge", pixels: 100, extra: 1 } }, unknown);
  invalid({ ...web, folder: { mode: "beside", path: "C:\\x" } }, unknown);
  invalid({ ...web, folder: { mode: "chosen", path: "C:\\x", extra: 1 } }, unknown);
  // unknown wins over missing
  const { ppi: _ppi, ...noPpi } = web;
  invalid({ ...noPpi, extra: 1 }, unknown);
  invalid(noPpi, "The template has no ppi setting.");
  const { fileType: _f, quality: _q, ...two } = web;
  invalid(two, "The template has no fileType setting."); // first in the engine's order: v, fileType, bits, layers, quality …
  const { quality: _quality, ...noQuality } = web;
  invalid(noQuality, "The template has no quality setting.");
});

test("values that are not valid choices", () => {
  invalid({ ...web, fileType: "png" }, "The template has no valid fileType.");
  invalid({ ...web, compression: "rle" }, "The template has no valid compression.");
  invalid({ ...web, colourSpace: "cmyk" }, "The template has no valid colourSpace.");
  invalid({ ...web, sharpen: "heavy" }, "The template has no valid sharpen.");
  invalid({ ...web, metadata: "some" }, "The template has no valid metadata.");
  invalid({ ...web, layers: "stacked" }, "The template has no valid layers.");
  invalid({ ...web, layers: true }, "The template has no valid layers.");
  invalid({ ...web, after: "email" }, "The template has no valid after.");
  invalid({ ...web, removeLocation: 1 }, "The template has no valid removeLocation.");
  invalid({ ...web, addNumber: "yes" }, "The template has no valid addNumber.");
  invalid({ ...web, size: { mode: "huge" } }, "The template has no valid size.");
  invalid({ ...web, size: null }, "The template has no valid size.");
  invalid({ ...web, folder: { mode: "elsewhere" } }, "The template has no valid folder.");
  invalid({ ...web, folder: "beside" }, "The template has no valid folder.");
  for (const body of [null, undefined, 5, "x", [], [1]]) invalid(body, "The template must be an object.");
});

test("checks run in the engine's order", () => {
  // bits before layers before quality before size before ppi
  invalid({ ...web, bits: 16, layers: "layered", quality: 200 }, "JPEG files are 8-bit.");
  invalid({ ...web, layers: "layered", quality: 200 }, "Only PSD files can have layers.");
  invalid({ ...web, layers: "x", quality: 200 }, "The template has no valid layers.");
  invalid({ ...web, quality: 200, ppi: 0 }, "Quality must be a whole number from 0 to 100.");
  invalid({ ...web, size: { mode: "long-edge", pixels: 1 }, ppi: 0 }, "The long edge must be from 16 to 30,000 pixels.");
  invalid({ ...web, compression: "x", ppi: 0 }, "The template has no valid compression.");
  invalid({ ...web, ppi: 0, sharpen: "x" }, "Resolution must be from 1 to 1,200 ppi.");
  invalid({ ...web, sharpen: "x", suffix: "/" }, "The template has no valid sharpen.");
  invalid({ ...web, suffix: "/", folder: { mode: "chosen", path: "x" } }, "The name ending can use letters, numbers, spaces, - and _ only, up to 40.");
  invalid({ ...web, folder: { mode: "chosen", path: "x" }, after: "x" }, "Choose a folder for this template.");
});

test("a URXM template has the TIFF rules, its own name and no layers", () => {
  const urxm: TemplateBody = { ...tiff, fileType: "urxm" };
  assert.deepEqual(checkTemplate(urxm), urxm);
  for (const bits of [8, 16] as const) assert.equal(checkTemplate({ ...urxm, bits }).bits, bits);
  invalid({ ...urxm, bits: 12 }, "URXM files are 8 or 16-bit.");
  for (const compression of ["none", "lzw", "zip"] as const) assert.equal(checkTemplate({ ...urxm, compression }).compression, compression);
  invalid({ ...urxm, compression: "rle" }, "The template has no valid compression.");
  invalid({ ...urxm, layers: "layered" }, "Only PSD files can have layers.");
  assert.equal(outputName("IMG_1234.CR3", { ...urxm, addNumber: true }, 7), "IMG_1234_Print_007.urxm");
});

test("Photoshop is refused for URXM only", () => {
  const urxm: TemplateBody = { ...tiff, fileType: "urxm" };
  invalid({ ...urxm, after: "photoshop" }, "Photoshop can’t open .urxm files.");
  for (const after of ["folder", "nothing"] as const) assert.equal(checkTemplate({ ...urxm, after }).after, after);
  for (const fileType of ["tiff", "psd"] as const) assert.equal(checkTemplate({ ...tiff, fileType, after: "photoshop" }).after, "photoshop");
});

test("a URXM template is described and estimated", () => {
  const urxm: TemplateBody = { ...tiff, fileType: "urxm", size: { mode: "long-edge", pixels: 2048 } };
  assert.equal(describeTemplate(urxm), "URXM 16-bit ZIP · Adobe RGB (1998) · 2048 px long edge · beside the original");
  assert.equal(describeTemplate({ ...urxm, bits: 8, compression: "none" }).startsWith("URXM 8-bit no compression · "), true);
  for (const bits of [8, 16] as const) {
    assert.equal(estimateBytes(6000, 4000, { ...urxm, bits }), estimateBytes(6000, 4000, { ...urxm, bits, fileType: "tiff" } as TemplateBody));
  }
});
