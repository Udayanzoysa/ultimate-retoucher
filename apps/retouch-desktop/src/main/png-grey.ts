import { crc32, deflateSync, inflateSync } from "node:zlib";

/**
 * 8-bit greyscale PNG files, for the Portrait Volume masks. The engine reads them with Pillow (mode `L`); the
 * decoder reads only what the encoder writes (one IDAT-style stream, no interlace, filter 0 on every row).
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BAD = "That isn’t a mask picture.";

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

export function encodeGreyPng(width: number, height: number, data: Uint8Array): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || data.length !== width * height) {
    throw new Error(BAD);
  }
  const rows = Buffer.alloc((width + 1) * height); // each row: filter byte 0, then its pixels
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth; colour type, compression, filter and interlace stay 0
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

export function decodeGreyPng(buffer: Buffer): { width: number; height: number; data: Uint8Array } {
  if (buffer.length < SIGNATURE.length || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error(BAD);
  let at = 8;
  let width = 0;
  let height = 0;
  const parts: Buffer[] = [];
  let ended = false;
  while (!ended) {
    if (at + 12 > buffer.length) throw new Error(BAD);
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    if (at + 12 + length > buffer.length) throw new Error(BAD);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (buffer.readUInt32BE(at + 8 + length) !== crc32(buffer.subarray(at + 4, at + 8 + length))) throw new Error(BAD);
    if (at === 8) {
      if (type !== "IHDR" || length !== 13) throw new Error(BAD);
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 0 || body[10] !== 0 || body[11] !== 0 || body[12] !== 0) throw new Error(BAD);
      if (width < 1 || height < 1 || width * height > 0x7fffffff) throw new Error(BAD);
    } else if (type === "IDAT") {
      parts.push(body);
    } else if (type === "IEND") {
      ended = true;
    } else {
      throw new Error(BAD);
    }
    at += 12 + length;
  }
  const rows = inflateSync(Buffer.concat(parts));
  if (rows.length !== (width + 1) * height) throw new Error(BAD);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    if (rows[y * (width + 1)] !== 0) throw new Error(BAD);
    data.set(rows.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)), y * width);
  }
  return { width, height, data };
}
