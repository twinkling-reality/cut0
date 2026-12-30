// What kind of picture a file is, by its first bytes and never by its name.
const IMAGE_TYPES = [
  ['png', (b) => b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG'],
  ['jpg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['heic', (b) => b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(b.toString('latin1', 8, 12))],
  ['webp', (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['tiff', (b) => b.length > 4 && (b.toString('latin1', 0, 4) === 'II*\u0000' || b.toString('latin1', 0, 4) === 'MM\u0000*')],
  ['gif', (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8'],
];
export const HEAD_BYTES = 16;
export const imageTypeOf = (buf) => IMAGE_TYPES.find(([, test]) => test(buf))?.[0] ?? null;
