// The date a person or a photo program put beside a file, in an XMP sidecar: clip.mov.xmp, or clip.xmp.
// A clip that was downloaded, sent or converted often says no time any more, or one in another time zone. The
// sidecar is how photo programs correct that without writing in the clip, so what it says goes before what the file says.
import fsp from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024;
// In the order they are believed: when it was filmed, when it was made, when the first file of it was.
const NAMES = ['exif:DateTimeOriginal', 'photoshop:DateCreated', 'xmp:CreateDate'];
const TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,9})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)?)?$/;

// A date XMP allows and the calendar has, as it is written, or null.
function dateOf(text) {
  const t = text.trim();
  const m = TIME.exec(t);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? t : null;
}

// When a sidecar's text says its clip was filmed: an attribute or an element of its own, as programs write both.
export function takenInXmp(text) {
  const xmp = String(text ?? '').replace(/<!--[\s\S]*?-->/g, '');
  for (const name of NAMES) {
    const m = new RegExp(`\\s${name}\\s*=\\s*(["'])([^"'<>]{4,40})\\1|<${name}(?:\\s[^<>]*)?>([^<>]{4,60})</${name}\\s*>`).exec(xmp);
    const at = m && dateOf(m[2] ?? m[3]);
    if (at) return at;
  }
  return null;
}

// The same of the sidecar beside a file, or null. Never through a link, and never a large file.
export async function sidecarTaken(file) {
  const stem = path.join(path.dirname(file), path.parse(file).name);
  for (const p of [`${file}.xmp`, `${file}.XMP`, `${stem}.xmp`, `${stem}.XMP`]) {
    let fh;
    try {
      fh = await fsp.open(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const st = await fh.stat();
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      const at = takenInXmp(await fh.readFile('utf8'));
      if (at) return at;
    } catch { /* none there, or not to be read: the file's own time stands */ } finally { await fh?.close(); }
  }
  return null;
}
