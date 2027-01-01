import { crc32 } from "node:zlib";

/** Made-up JPEG and PNG files for tests, put together byte by byte. Their picture data is no real picture. */

export const START = Buffer.from([0xff, 0xd8]);
export const END = Buffer.from([0xff, 0xd9]);

/** A JPEG segment: the marker, the length and the body. */
export function segment(code: number, body: Buffer | string): Buffer {
  const bytes = Buffer.from(body as string, "latin1");
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(bytes.length + 2, 2);
  return Buffer.concat([head, bytes]);
}

/** A frame of 40 × 30 pixels in three colours. */
export const frame = (code = 0xc0) => segment(code, Buffer.from([8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
/** One scan with this data. */
export const scan = (data: Buffer | string = "picture") =>
  Buffer.concat([segment(0xda, Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0])), Buffer.from(data as string, "latin1")]);

/** A JPEG without anything private: what is sent of it is the same bytes. `text` is its picture data. */
export const plainJpeg = (text = "picture") => Buffer.concat([START, segment(0xdb, "table"), frame(), segment(0xc4, "codes"), scan(text), END]);

export type Entry = { tag: number; type?: number; count?: number; value: number | string };

/** An Exif (from its TIFF head on) with these entries in its first list. A text is put behind the list. */
export function tiff(entries: Entry[], order: "II" | "MM" = "MM"): Buffer {
  const little = order === "II";
  const list = Buffer.alloc(8 + 2 + entries.length * 12 + 4);
  const u16 = (value: number, at: number) => (little ? list.writeUInt16LE(value, at) : list.writeUInt16BE(value, at));
  const u32 = (value: number, at: number) => (little ? list.writeUInt32LE(value, at) : list.writeUInt32BE(value, at));
  list.write(order, "latin1");
  u16(42, 2);
  u32(8, 4);
  u16(entries.length, 8);
  const behind: Buffer[] = [];
  let end = list.length;
  entries.forEach(({ tag, type, count, value }, i) => {
    const at = 10 + i * 12;
    const text = typeof value === "string";
    u16(tag, at);
    u16(type ?? (text ? 2 : 3), at + 2);
    u32(count ?? (text ? value.length : 1), at + 4);
    if (text) {
      u32(end, at + 8);
      behind.push(Buffer.from(value, "latin1"));
      end += value.length;
    } else if (type === 4) u32(value, at + 8);
    else u16(value, at + 8);
  });
  return Buffer.concat([list, ...behind]);
}

/** The tag that says which way up a picture is. */
export const ORIENTATION = 0x0112;
/** What a camera and a phone write: who, with which camera, and where. */
export const PRIVATE = ["Canon EOS SECRET", "serial 0420", "Nimal Perera", "Kandy 7.2906N 80.6337E"];
const [CAMERA, SERIAL, PERSON, PLACE] = PRIVATE;
/** An Exif with all of that, and with the way up when one is given. */
export const cameraExif = (orientation?: number, order: "II" | "MM" = "II") => tiff([
  { tag: 0x0110, value: `${CAMERA}\0` }, ...(orientation === undefined ? [] : [{ tag: ORIENTATION, value: orientation }]),
  { tag: 0x013b, value: `${PERSON}\0` }, { tag: 0x8825, value: `${PLACE}\0` }, { tag: 0xa431, value: `${SERIAL}\0` },
], order);
export const exifSegment = (body: Buffer) => segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), body]));
/** The Exif that is sent: the way up and nothing else. */
export const onlyTurned = (orientation: number) => tiff([{ tag: ORIENTATION, value: orientation }]);

/** A camera's JPEG: all that is private stands before, in and behind the picture. */
export const cameraJpeg = (orientation?: number, text = "picture") => Buffer.concat([
  START, exifSegment(cameraExif(orientation)), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0<x>${PERSON}</x>`), segment(0xfe, PERSON!),
  plainJpeg(text).subarray(2), plainJpeg(PLACE), Buffer.from(SERIAL!),
]);

export const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG chunk: the length, the type, the body and the checksum. */
export function chunk(type: string, body: Buffer | string = ""): Buffer {
  const bytes = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(body as string, "latin1")]);
  const whole = Buffer.alloc(bytes.length + 8);
  whole.writeUInt32BE(bytes.length - 4, 0);
  bytes.copy(whole, 4);
  whole.writeUInt32BE(crc32(bytes), bytes.length + 4);
  return whole;
}

/** The head of a PNG of 40 × 30 pixels in three colours. */
export const header = chunk("IHDR", Buffer.from([0, 0, 0, 40, 0, 0, 0, 30, 8, 2, 0, 0, 0]));
/** A PNG of its head, these chunks and its end. */
export const png = (...chunks: Buffer[]) => Buffer.concat([PNG_START, header, ...chunks, chunk("IEND")]);
