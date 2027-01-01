import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { copyWithoutMetadata } from "../src/main/cloud/without-metadata.ts";
import {
  cameraExif, cameraJpeg, chunk, END, exifSegment, frame, header, onlyTurned, ORIENTATION, plainJpeg, png, PNG_START, PRIVATE, scan, segment, START, tiff,
} from "./photo-files.ts";

const dir = mkdtempSync(join(tmpdir(), "ur-without-metadata-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const [from, to] = [join(dir, "photo"), join(dir, "copy")];

/** What is sent of a file with these bytes; null when it is not understood, and then no copy is left either. */
async function copied(format: "jpeg" | "png", bytes: Buffer): Promise<Buffer | null> {
  writeFileSync(from, bytes);
  writeFileSync(to, "from an earlier run");
  const made = await copyWithoutMetadata(format, from, to);
  assert.equal(existsSync(to), made);
  return made ? readFileSync(to) : null;
}
const same = async (format: "jpeg" | "png", bytes: Buffer, sent: Buffer | null, about?: string) => assert.deepEqual(await copied(format, bytes), sent, about);
/** A JPEG with these segments before the picture, and the same of what is sent of it. */
const withHead = (...head: Buffer[]) => Buffer.concat([START, ...head, plainJpeg().subarray(2)]);

const JFIF = Buffer.from("JFIF\0\x01\x02\x01\x01\x2c\x01\x2c\0\0", "latin1");
const ADOBE = Buffer.from("Adobe\0\x64\0\0\0\0\x02", "latin1");
const profile = (part: number, parts: number, data = `colours ${part}`) =>
  segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([part, parts]), Buffer.from(data)]));
const xmp = (text: string) => segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${text}`);

// ---------------------------------------------------------------- JPEG

test("what is private in a JPEG is left out, and the picture is the same bytes", async () => {
  await same("jpeg", cameraJpeg(), plainJpeg());
  const all = PRIVATE.join();
  await same("jpeg", withHead(
    segment(0xe0, `JFXX\0${all}`), segment(0xe1, `http://ns.adobe.com/xmp/extension/\0${all}`), segment(0xed, `Photoshop 3.0\0${all}`),
    segment(0xe2, `MPF\0${all}`), segment(0xe2, `FPXR\0${all}`), segment(0xeb, `JP${all}`), segment(0xee, `Maker${all}`), segment(0xef, all), segment(0xfe, all),
  ), plainJpeg());
});

test("the colours and the density of a JPEG are kept, without what is hidden behind them", async () => {
  const head = [segment(0xe0, JFIF), segment(0xee, ADOBE), profile(2, 2), profile(1, 2)];
  await same("jpeg", withHead(...head), withHead(...head));
  // A small picture in the JFIF shows the photo before it was cropped.
  const thumbnail = Buffer.concat([JFIF.subarray(0, 12), Buffer.from([1, 1]), Buffer.from("abc")]);
  await same("jpeg", withHead(segment(0xe0, thumbnail), segment(0xee, Buffer.concat([ADOBE, Buffer.from(PRIVATE[3]!)]))), withHead(segment(0xe0, JFIF), segment(0xee, ADOBE)));
  for (const parts of [[profile(1, 2)], [profile(1, 1), profile(1, 1)], [profile(1, 2), profile(3, 2)]]) await same("jpeg", withHead(...parts), null);
});

test("a turned JPEG keeps which way up it is, and nothing else of its Exif", async () => {
  for (const order of ["II", "MM"] as const) {
    for (let orientation = 2; orientation <= 8; orientation++) {
      await same("jpeg", withHead(segment(0xe0, JFIF), exifSegment(cameraExif(orientation, order))), withHead(segment(0xe0, JFIF), exifSegment(onlyTurned(orientation))));
    }
    // Upright, or a number that means nothing: readers leave it as it is.
    for (const orientation of [0, 1, 9]) await same("jpeg", withHead(exifSegment(cameraExif(orientation, order))), plainJpeg());
  }
});

test("the XMP says which way up the photo is only when the Exif does not", async () => {
  const turned = withHead(exifSegment(onlyTurned(6)));
  await same("jpeg", withHead(xmp('<x tiff:Orientation="6">')), turned);
  await same("jpeg", withHead(exifSegment(cameraExif()), xmp("<tiff:Orientation>6</tiff:Orientation>")), turned);
  await same("jpeg", withHead(xmp('<x tiff:Orientation="6">'), exifSegment(cameraExif(1))), plainJpeg());
});

test("an Exif in two segments is read as one", async () => {
  const exif = cameraExif(6);
  const rest = segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), exif.subarray(40)]));
  await same("jpeg", withHead(exifSegment(exif.subarray(0, 40)), rest), withHead(exifSegment(onlyTurned(6))));
  await same("jpeg", withHead(exifSegment(exif.subarray(0, 40))), null);
});

test("markers inside a segment or the picture's data do not end it", async () => {
  const thumbnail = tiff([{ tag: ORIENTATION, value: 6 }, { tag: 0x0201, value: plainJpeg(PRIVATE[3]).toString("latin1") }]);
  await same("jpeg", withHead(exifSegment(thumbnail)), withHead(exifSegment(onlyTurned(6))));
  // Restart markers, an FF of the data itself, and FF that only fill.
  const data = Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd7, 0xff, 0xff, 0, 0xff, 0xff, 0xd1, 4, 0xff]);
  const picture = Buffer.concat([START, segment(0xdd, "\0\x04"), frame(), scan(data), END]);
  await same("jpeg", Buffer.concat([picture, cameraJpeg()]), picture);
  const filled = Buffer.concat([START, Buffer.from([0xff, 0xff]), segment(0xfe, PRIVATE[2]!), Buffer.from([0xff]), plainJpeg().subarray(2)]);
  await same("jpeg", filled, plainJpeg());
});

test("all scans of a progressive JPEG are kept, without what stands between them", async () => {
  const scans = [scan("first"), segment(0xc4, "codes"), scan("second"), scan("third")];
  const between = [scans[0]!, segment(0xfe, PRIVATE[2]!), scans[1]!, scans[2]!, exifSegment(cameraExif(6)), scans[3]!];
  await same("jpeg", Buffer.concat([START, frame(0xc2), ...between, END]), Buffer.concat([START, frame(0xc2), ...scans, END]));
});

test("a marker that is cut in two by the reading is found", async () => {
  // The file is read 1 MiB at a time: the end, a restart and an FF of the data come to stand around that place.
  const head = Buffer.concat([START, frame(), scan("")]).length;
  for (const end of [END, Buffer.from([0xff, 0xd3, 5, 0xff, 0xd9]), Buffer.from([0xff, 0, 5, 0xff, 0xd9])]) {
    for (const shift of [-3, -2, -1, 0, 1]) {
      const picture = Buffer.concat([START, frame(), scan(Buffer.alloc((1 << 20) - head + shift, 7)), end]);
      await same("jpeg", Buffer.concat([picture, Buffer.from(PRIVATE[3]!)]), picture, `${end.toString("hex")} ${shift}`);
    }
  }
});

test("a JPEG with anything that is not known is not copied", async () => {
  const whole = cameraJpeg(6);
  const picture = Buffer.concat([START, exifSegment(cameraExif(6)), plainJpeg().subarray(2)]);
  for (let length = 0; length < picture.length; length += 7) await same("jpeg", picture.subarray(0, length), null, `cut after ${length}`);
  const scanned = scan();
  const bad: [string, Buffer][] = [
    ["a PNG", png(chunk("IDAT", "picture"))], ["bytes before the picture", Buffer.concat([Buffer.from([0]), whole])],
    ["bytes between segments", withHead(Buffer.from([0]))], ["a segment shorter than its length", withHead(Buffer.from([0xff, 0xfe, 0, 1]))],
    ["no frame", Buffer.concat([START, scanned, END])], ["no scan", Buffer.concat([START, frame(), END])],
    ["two frames", Buffer.concat([START, frame(), frame(), scanned, END])], ["a picture in the picture", Buffer.concat([START, frame(), scanned, plainJpeg()])],
    ["a height that comes later", Buffer.concat([START, frame(), scanned, segment(0xdc, "\0\x1e"), END])],
    ["an arithmetic frame", Buffer.concat([START, frame(0xc9), scanned, END])], ["a lossless frame", Buffer.concat([START, frame(0xc3), scanned, END])],
    ["a marker of its own", withHead(Buffer.from([0xff, 0x01]))], ["a short JFIF", withHead(segment(0xe0, "JFIF\0\x01\x02"))], ["a short Adobe", withHead(segment(0xee, "Adobe\0"))],
  ];
  for (const [about, bytes] of bad) await same("jpeg", bytes, null, about);
});

test("an Exif that is not read to its end is not guessed at", async () => {
  const exifs: [string, Buffer][] = [
    ["nothing", Buffer.alloc(0)], ["another order", Buffer.from("XX\0\0\0\0\0\x08\0\0")], ["a list outside", Buffer.from("MM\0*\0\0\xff\0", "latin1")],
    ["a list cut short", onlyTurned(6).subarray(0, 20)], ["a value outside", tiff([{ tag: 0x0110, type: 2, count: 99, value: 50 }, { tag: ORIENTATION, value: 6 }])],
    ["a way up that is a long number", tiff([{ tag: ORIENTATION, type: 4, value: 6 }])], ["two ways up", tiff([{ tag: ORIENTATION, count: 2, value: 6 }])],
  ];
  for (const [about, exif] of exifs) {
    await same("jpeg", withHead(exifSegment(exif)), null, about);
    await same("png", png(chunk("eXIf", exif), chunk("IDAT", "picture")), null, about);
  }
});

// ---------------------------------------------------------------- PNG

const DATA = chunk("IDAT", "picture");

test("a PNG keeps its picture and its colours, and nothing else", async () => {
  const before = ["iCCP", "sRGB", "gAMA", "cHRM", "sBIT", "cICP", "mDCV", "cLLI", "pHYs", "PLTE", "tRNS", "bKGD"].map((type) => chunk(type, `the ${type}`));
  const all = PRIVATE.join();
  const dropped = ["tEXt", "zTXt", "iTXt", "tIME", "sPLT", "hIST", "prVt"].map((type) => chunk(type, `Comment\0${all}`));
  const more = chunk("IDAT", "more");
  await same("png", Buffer.concat([png(...dropped, ...before, chunk("eXIf", cameraExif()), DATA, more, ...dropped), Buffer.from(all)]), png(...before, DATA, more));
});

test("a turned PNG keeps which way up it is where it said so", async () => {
  await same("png", png(chunk("eXIf", cameraExif(6)), DATA), png(chunk("eXIf", onlyTurned(6)), DATA));
  await same("png", png(DATA, chunk("eXIf", cameraExif(8, "MM"))), png(DATA, chunk("eXIf", onlyTurned(8))));
  await same("png", png(chunk("eXIf", cameraExif(1)), DATA), png(DATA));
});

test("the texts of a PNG say which way up it is only when its Exif does not", async () => {
  const text = `XML:com.adobe.xmp\0\0\0\0\0<x tiff:Orientation="3" by="${PRIVATE[2]}">`;
  const turned = png(DATA, chunk("eXIf", onlyTurned(3)));
  await same("png", png(chunk("iTXt", text), DATA), turned);
  await same("png", png(chunk("tEXt", 'XML:com.adobe.xmp\0<x tiff:Orientation="3">'), DATA), turned);
  await same("png", png(chunk("iTXt", text), DATA, chunk("eXIf", cameraExif(1))), png(DATA));
  // These are packed, and not read here.
  const packed = [chunk("zTXt", "Raw profile type exif\0\0packed"), chunk("iTXt", "XML:com.adobe.xmp\0\x01\0\0\0packed"), chunk("zTXt", "XML:com.adobe.xmp\0\0packed")];
  for (const one of packed) {
    await same("png", png(one, DATA), null);
    await same("png", png(one, chunk("eXIf", cameraExif(6)), DATA), png(chunk("eXIf", onlyTurned(6)), DATA));
  }
});

test("a PNG with anything that is not known is not copied", async () => {
  const whole = png(chunk("eXIf", cameraExif(6)), DATA);
  for (let length = 0; length < whole.length; length += 7) await same("png", whole.subarray(0, length), null, `cut after ${length}`);
  const exif = chunk("eXIf", cameraExif(6));
  const bad: [string, Buffer][] = [
    ["a JPEG", plainJpeg()], ["a part every reader must know", png(chunk("SECR", "x"), DATA)], ["two heads", png(header, DATA)], ["two Exifs", png(exif, exif, DATA)],
    ["no head", Buffer.concat([PNG_START, DATA, chunk("IEND")])], ["a long head", Buffer.concat([PNG_START, chunk("IHDR", `${"x".repeat(13)}${PRIVATE[2]}`), DATA, chunk("IEND")])],
    ["an end that says something", Buffer.concat([PNG_START, header, DATA, chunk("IEND", PRIVATE[2])])], ["a type that is none", png(chunk("a\0\0\0"), DATA)],
  ];
  for (const [about, bytes] of bad) await same("png", bytes, null, about);
});

// ---------------------------------------------------------------- the file

test("a file that is not there or a stop is an error, and no copy is left", async () => {
  await assert.rejects(copyWithoutMetadata("jpeg", join(dir, "gone"), to), { code: "ENOENT" });
  writeFileSync(from, cameraJpeg());
  await assert.rejects(copyWithoutMetadata("jpeg", from, to, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(existsSync(to), false);
});
