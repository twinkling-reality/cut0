// What a picture file says about itself at its start: its size in pixels, and whether a camera named itself
// in it. Only the first part of the file is read, and no picture is decoded. { w, h, camera }; a size the
// start does not give is null.
import fs from 'node:fs';

const HEAD = 256 * 1024;

function head(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEAD);
    return buf.subarray(0, fs.readSync(fd, buf, 0, HEAD, 0));
  } catch { return Buffer.alloc(0); } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ } }
}

// The first directory of a TIFF block: whether it names a make or a model, and the size it gives.
function tiff(buf, at) {
  const out = { w: null, h: null, camera: false };
  const le = buf.toString('latin1', at, at + 4) === 'II*\0';
  if (!le && buf.toString('latin1', at, at + 4) !== 'MM\0*') return null;
  const u16 = (p) => (p + 2 <= buf.length ? (le ? buf.readUInt16LE(p) : buf.readUInt16BE(p)) : 0);
  const u32 = (p) => (p + 4 <= buf.length ? (le ? buf.readUInt32LE(p) : buf.readUInt32BE(p)) : 0);
  const dir = at + u32(at + 4);
  for (let i = 0, n = u16(dir); i < n && dir + 14 + i * 12 <= buf.length; i++) {
    const e = dir + 2 + i * 12;
    const tag = u16(e);
    const value = u16(e + 2) === 3 ? u16(e + 8) : u32(e + 8);
    if (tag === 0x100) out.w = value;
    else if (tag === 0x101) out.h = value;
    // A make or model of one character is an empty one.
    else if ((tag === 0x10f || tag === 0x110) && u32(e + 4) > 1) out.camera = true;
  }
  return out;
}
function jpeg(buf) {
  const out = { w: null, h: null, camera: false };
  for (let p = 2; p + 9 < buf.length && buf[p] === 0xff;) {
    const kind = buf[p + 1];
    if (kind === 0xff) { p++; continue; }
    if (kind === 0xda || kind === 0xd9) break;
    if (kind === 0xe1 && buf.toString('latin1', p + 4, p + 10) === 'Exif\0\0') out.camera ||= !!tiff(buf, p + 10)?.camera;
    // A frame header, and none of the tables that have a number like one.
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) { out.h = buf.readUInt16BE(p + 5); out.w = buf.readUInt16BE(p + 7); }
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return out;
}
function png(buf) {
  const at = buf.indexOf('eXIf', 8, 'latin1');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), camera: at > 0 && !!tiff(buf, at + 4)?.camera };
}
// HEIC, AVIF and any other box file: what the camera wrote stands in a TIFF block near the start, and the
// largest size it gives is the picture's own.
function boxed(buf) {
  const out = { w: null, h: null, camera: false };
  for (let p = buf.indexOf('ispe', 0, 'latin1'); p >= 0 && p + 16 <= buf.length; p = buf.indexOf('ispe', p + 4, 'latin1')) {
    const [w, h] = [buf.readUInt32BE(p + 8), buf.readUInt32BE(p + 12)];
    if (w * h > (out.w ?? 0) * (out.h ?? 0)) Object.assign(out, { w, h });
  }
  for (const mark of ['II*\0', 'MM\0*']) {
    for (let p = buf.indexOf(mark, 0, 'latin1'); p >= 0 && !out.camera; p = buf.indexOf(mark, p + 4, 'latin1')) out.camera = !!tiff(buf, p)?.camera;
  }
  return out;
}

export function pictureSays(file) {
  const buf = head(file);
  const none = { w: null, h: null, camera: false };
  if (buf.length < 32) return none;
  if (buf[0] === 0xff && buf[1] === 0xd8) return jpeg(buf);
  if (buf.readUInt32BE(0) === 0x89504e47) return png(buf);
  return tiff(buf, 0) ?? (buf.toString('latin1', 4, 8) === 'ftyp' ? boxed(buf) : none);
}
