import fs, { type FileHandle } from "node:fs/promises";
import { crc32 } from "node:zlib";

/**
 * Copies of JPEG and PNG files without what they say about the camera, the photographer and the place. The picture is not
 * encoded again: its data is copied byte by byte, with what a reader needs to show it the same (tables, colours, density,
 * which way up it is). All else is left out, known or not, also what stands behind the picture's end: phones and cameras
 * put second pictures, videos and the place there. The way up is found as Pillow does it, which our engine and our server
 * read photos with.
 */

/** How much is read or written at once, in bytes. */
const CHUNK = 1 << 20;
/** The longest text or Exif of a PNG that is read, in bytes. */
const MOST_TEXT = 1 << 24;

/** The file has something this module does not know, so it can't be told what would be sent with it. */
class NotUnderstood extends Error {}

/** A file that is read once, from its start on. */
class Input {
  readonly #file: FileHandle;
  readonly #signal: AbortSignal | undefined;
  #next: Buffer = Buffer.alloc(0);

  constructor(file: FileHandle, signal?: AbortSignal) {
    this.#file = file;
    this.#signal = signal;
  }

  /** The bytes that come next: `least` of them or more. They stay next. */
  async peek(least: number): Promise<Buffer> {
    while (this.#next.length < least) {
      this.#signal?.throwIfAborted();
      const { buffer, bytesRead } = await this.#file.read(Buffer.allocUnsafe(CHUNK), 0, CHUNK);
      if (bytesRead === 0) throw new NotUnderstood("The file is cut short.");
      const read = buffer.subarray(0, bytesRead);
      this.#next = this.#next.length === 0 ? read : Buffer.concat([this.#next, read]);
    }
    return this.#next;
  }

  async take(length: number): Promise<Buffer> {
    const taken = (await this.peek(length)).subarray(0, length);
    this.#next = this.#next.subarray(length);
    return taken;
  }

  /** Writes the next `length` bytes to `to`; without it they are left out. */
  async pass(length: number, to?: Output): Promise<void> {
    for (let left = length; left > 0; ) {
      const part = await this.take(Math.min(left, (await this.peek(1)).length));
      await to?.write(part);
      left -= part.length;
    }
  }
}

/** A file that is written from its start on. A PNG may have many thousand small parts: they are gathered. */
class Output {
  readonly #file: FileHandle;
  #waiting: Buffer[] = [];
  #length = 0;

  constructor(file: FileHandle) {
    this.#file = file;
  }

  async write(bytes: Buffer): Promise<void> {
    this.#waiting.push(bytes);
    this.#length += bytes.length;
    if (this.#length >= CHUNK) await this.flush();
  }

  async flush(): Promise<void> {
    const bytes = Buffer.concat(this.#waiting);
    this.#waiting = [];
    this.#length = 0;
    await this.#file.appendFile(bytes);
  }
}

// ---------------------------------------------------------------- which way up

const ORIENTATION = 0x0112;
const EXIF = Buffer.from("Exif\0\0", "latin1");
/** How long a value of each Exif type is, in bytes; 0 for one that readers skip. */
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** What an Exif says about the way up, or null when it says nothing. */
function orientationIn(exif: Buffer): number | null {
  const tiff = exif.subarray(0, EXIF.length).equals(EXIF) ? exif.subarray(EXIF.length) : exif;
  const order = tiff.toString("latin1", 0, 4);
  if (tiff.length < 8 || (order !== "II*\0" && order !== "MM\0*")) throw new NotUnderstood("The Exif has another head.");
  const u16 = (at: number) => (order === "II*\0" ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (order === "II*\0" ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const list = u32(4);
  if (list + 2 > tiff.length || list + 2 + u16(list) * 12 > tiff.length) throw new NotUnderstood("The Exif is cut short.");
  for (let at = list + 2; at < list + 2 + u16(list) * 12; at += 12) {
    const [tag, type, count] = [u16(at), u16(at + 2), u32(at + 4)];
    if (tag === ORIENTATION) {
      if (type !== 3 || count !== 1) throw new NotUnderstood("The Exif says the way up in another form.");
      return u16(at + 8);
    }
    const size = (SIZES[type] ?? 0) * count;
    // Readers stop at such an entry, and do not see a way up behind it.
    if (size > 4 && u32(at + 8) + size > tiff.length) throw new NotUnderstood("A value of the Exif is not in it.");
  }
  return null;
}

/** What an XMP says about the way up, or null when it says nothing. */
function orientationInXmp(xmp: Buffer): number | null {
  const found = /tiff:Orientation(?:="|>)([0-9])/.exec(xmp.toString("latin1"));
  return found ? Number(found[1]) : null;
}

/** An Exif (from its TIFF head on) that says only the way up; null for a picture that is not turned. */
function exifOf(orientation: number | null): Buffer | null {
  if (orientation === null || orientation < 2 || orientation > 8) return null;
  const tiff = Buffer.from("MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\0\0\0\0\0\0\0", "latin1");
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

// ---------------------------------------------------------------- JPEG

const END = 0xd9;
const SCAN = 0xda;
const COMMENT = 0xfe;
/** Baseline, extended and progressive. Readers differ on the others. */
const FRAMES: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2]);
/** The tables and the restart interval. */
const TABLES: ReadonlySet<number> = new Set([0xc4, 0xdb, 0xdd]);
const XMP = "http://ns.adobe.com/xap/1.0/\0";
/** How much of these is known, in bytes: the rest is not needed, and a JFIF has a small picture there. */
const JFIF_LENGTH = 14;
const ADOBE_LENGTH = 12;

function segment(code: number, body: Buffer): Buffer {
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

const starts = (body: Buffer, text: string) => body.toString("latin1", 0, text.length) === text;

function firstOf(body: Buffer, length: number): Buffer {
  if (body.length < length) throw new NotUnderstood("A segment is cut short.");
  return Buffer.from(body.subarray(0, length));
}

/** The next marker. Any number of FF may stand before it. */
async function nextMarker(input: Input): Promise<number> {
  if ((await input.take(1))[0] !== 0xff) throw new NotUnderstood("Something stands between two segments.");
  for (;;) {
    const code = (await input.take(1))[0]!;
    if (code !== 0xff) return code;
  }
}

/** Copies the data of a scan, up to the next marker. An FF of the data itself has 00 behind it; restarts belong to it. */
async function copyScan(input: Input, output: Output): Promise<void> {
  for (;;) {
    const bytes = await input.peek(2);
    const last = bytes.length - 1; // what an FF there means is known only with the next byte
    let at = bytes.indexOf(0xff);
    for (; at >= 0 && at < last; at = bytes.indexOf(0xff, at)) {
      const code = bytes[at + 1]!;
      if (code === 0xff) at += 1;
      else if (code === 0 || (code >= 0xd0 && code <= 0xd7)) at += 2;
      else return input.pass(at, output);
    }
    await input.pass(at === last ? last : bytes.length, output);
  }
}

async function copyJpeg(input: Input, output: Output): Promise<void> {
  if ((await input.take(2)).readUInt16BE(0) !== 0xffd8) throw new NotUnderstood("This is no JPEG.");
  /** What is kept of all that stands before the first scan. */
  const head: Buffer[] = [Buffer.from([0xff, 0xd8])];
  /** Where in `head` the way up was said. */
  let place: number | null = null;
  const exif: Buffer[] = [];
  let xmp: Buffer | null = null;
  /** The numbers of the colour profile's parts, and how many each says there are. */
  const parts: { part: number; parts: number }[] = [];
  let frame = false;
  let scanned = false;
  for (;;) {
    const code = await nextMarker(input);
    if (code === END) {
      if (!scanned) throw new NotUnderstood("There is no picture.");
      await output.write(Buffer.from([0xff, END]));
      return;
    }
    const app = code >= 0xe0 && code <= 0xef;
    if (!app && code !== COMMENT && code !== SCAN && !TABLES.has(code) && !FRAMES.has(code)) throw new NotUnderstood("There is an unknown marker.");
    const length = (await input.peek(2)).readUInt16BE(0);
    if (length < 2) throw new NotUnderstood("A segment has no length.");
    const body = (await input.take(length)).subarray(2);
    if (app || code === COMMENT) {
      if (scanned) continue; // readers look for these only before the picture
      if (code === 0xe0 && starts(body, "JFIF\0")) head.push(segment(code, firstOf(body, JFIF_LENGTH).fill(0, JFIF_LENGTH - 2)));
      else if (code === 0xee && starts(body, "Adobe")) head.push(segment(code, firstOf(body, ADOBE_LENGTH)));
      else if (code === 0xe2 && starts(body, "ICC_PROFILE\0")) {
        const numbers = firstOf(body, 14);
        parts.push({ part: numbers[12]!, parts: numbers[13]! });
        head.push(segment(code, body));
      } else if (code === 0xe1 && starts(body, "Exif\0\0")) {
        exif.push(exif.length === 0 ? body : body.subarray(EXIF.length)); // a long one goes on in the next segment
        place ??= head.length;
      } else if (code === 0xe1 && starts(body, XMP)) {
        xmp = body;
        place ??= head.length;
      }
      continue;
    }
    if (FRAMES.has(code)) {
      if (frame) throw new NotUnderstood("There are two frames.");
      frame = true;
    }
    if (code === SCAN && !scanned) {
      if (!frame) throw new NotUnderstood("There is no frame.");
      // Readers differ on a profile that is not whole.
      parts.sort((a, b) => a.part - b.part);
      if (parts.some((one, i) => one.part !== i + 1 || one.parts !== parts.length)) throw new NotUnderstood("The colour profile is not whole.");
      const turned = exifOf((exif.length > 0 ? orientationIn(Buffer.concat(exif)) : null) ?? (xmp ? orientationInXmp(xmp) : null));
      if (turned) head.splice(place!, 0, segment(0xe1, Buffer.concat([EXIF, turned])));
      await output.write(Buffer.concat(head));
      scanned = true;
    }
    if (scanned) await output.write(segment(code, body));
    else head.push(segment(code, body));
    if (code === SCAN) await copyScan(input, output);
  }
}

// ---------------------------------------------------------------- PNG

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The picture, its colours, and its density. */
const KEPT: ReadonlySet<string> = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "iCCP", "sRGB", "gAMA", "cHRM", "sBIT", "cICP", "mDCV", "cLLI", "pHYs", "bKGD",
]);
const TEXTS: ReadonlySet<string> = new Set(["tEXt", "zTXt", "iTXt"]);

function chunk(type: string, body: Buffer): Buffer {
  const whole = Buffer.alloc(body.length + 12);
  whole.writeUInt32BE(body.length, 0);
  whole.write(type, 4, "latin1");
  body.copy(whole, 8);
  whole.writeUInt32BE(crc32(whole.subarray(4, body.length + 8)), body.length + 8);
  return whole;
}

async function copyPng(input: Input, output: Output): Promise<void> {
  if (!(await input.take(SIGNATURE.length)).equals(SIGNATURE)) throw new NotUnderstood("This is no PNG.");
  await output.write(SIGNATURE);
  /** What the Exif says about the way up; undefined while there was none. */
  let exif: number | null | undefined;
  let xmp: number | null = null;
  /** Whether a text that may say it is not read here. */
  let unread = false;
  let said = false;
  const sayTurned = async (orientation: number | null) => {
    const turned = said ? null : exifOf(orientation);
    if (!turned) return;
    await output.write(chunk("eXIf", turned));
    said = true;
  };
  for (let first = true; ; first = false) {
    const head = (await input.peek(8)).subarray(0, 8);
    const length = head.readUInt32BE(0);
    const type = head.toString("latin1", 4);
    if (first !== (type === "IHDR") || (type === "IHDR" && length !== 13) || (type === "IEND" && length !== 0)) {
      throw new NotUnderstood("The head or the end is not one.");
    }
    if (type === "eXIf" || TEXTS.has(type)) {
      if (length > MOST_TEXT) throw new NotUnderstood("There is a very long text.");
      const body = (await input.take(length + 12)).subarray(8, length + 8);
      if (type === "eXIf") {
        if (exif !== undefined) throw new NotUnderstood("There are two Exifs.");
        exif = orientationIn(body);
      } else if (starts(body, "Raw profile type exif\0")) unread = true;
      else if (starts(body, "XML:com.adobe.xmp\0")) {
        if (type === "zTXt" || (type === "iTXt" && body[18] !== 0)) unread = true; // it is packed
        else xmp = orientationInXmp(body);
      }
      continue;
    }
    if (type === "IDAT") await sayTurned(exif ?? null);
    if (type === "IEND") {
      if (unread && (exif ?? null) === null) throw new NotUnderstood("The way up may be in a text that is not read.");
      await sayTurned(exif ?? xmp);
    }
    if (KEPT.has(type)) await input.pass(length + 12, output);
    else if (/^[a-z][A-Za-z]{3}$/.test(type)) await input.pass(length + 12); // a reader may do without it
    else throw new NotUnderstood("There is an unknown part.");
    if (type === "IEND") return;
  }
}

// ---------------------------------------------------------------- the copy

/**
 * Writes a copy of `from`, which has this format by its name, to `to`. False: the file has something that is not known
 * here, so there is no copy, and the file itself must not be sent instead. Rejects when a file can't be read or written.
 * Only a few MiB of the file are in memory at once.
 */
export async function copyWithoutMetadata(format: "jpeg" | "png", from: string, to: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const source = await fs.open(from);
    try {
      const target = await fs.open(to, "w");
      try {
        const output = new Output(target);
        await (format === "png" ? copyPng : copyJpeg)(new Input(source, signal), output);
        await output.flush();
      } finally {
        await target.close();
      }
    } finally {
      await source.close();
    }
    return true;
  } catch (error) {
    await fs.rm(to, { force: true }).catch(() => undefined);
    if (error instanceof NotUnderstood) return false;
    throw error;
  }
}
