// Shared leaf parser and helpers for TSV edit tables (zero internal cut0 imports, cycle-free).
import path from 'node:path';

export const EDIT_TABLE_COLUMNS = Object.freeze([
  'kind', 'row', 'media', 'file', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane',
  'level_db', 'keys', 'fade_in', 'fade_out', 'channels', 'framing', 'scale', 'pos_x',
  'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b', 'speed', 'trans_out', 'role', 'note',
]);

const numOrNull = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Parse a TSV edit table string into structured edit-table rows.
export function parseEditTableTsv(tsvText, { part = 'PART' } = {}) {
  const lines = String(tsvText ?? '').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return { part, rows: [], parse_errors: ['empty edit table'] };
  const header = lines[0].split('\t').map((h) => h.trim());
  const idx = new Map(header.map((h, i) => [h, i]));
  const get = (cells, col) => (idx.has(col) ? (cells[idx.get(col)] ?? '').trim() : '');

  const rows = [];
  const parseErrors = [];
  for (let li = 1; li < lines.length; li++) {
    const cells = lines[li].split('\t');
    const kind = get(cells, 'kind').toLowerCase();
    if (!['pic', 'snd', 'gap', 'title'].includes(kind)) {
      parseErrors.push(`line ${li + 1}: unknown row kind "${kind}"`);
      continue;
    }
    const rowId = get(cells, 'row') || `R${li}`;
    const speedRaw = get(cells, 'speed');
    const speed = speedRaw ? (Number(speedRaw) || 100) : 100;
    rows.push({
      part,
      line_no: li + 1,
      kind,
      row: rowId,
      media: get(cells, 'media') || null,
      file: get(cells, 'file') || null,
      asset: null,
      src_in: numOrNull(get(cells, 'src_in')),
      src_out: numOrNull(get(cells, 'src_out')),
      rec_in: numOrNull(get(cells, 'rec_in')),
      rec_out: numOrNull(get(cells, 'rec_out')),
      lane: numOrNull(get(cells, 'lane')) ?? 0,
      level_db: get(cells, 'level_db') === 'mute' ? 'mute' : numOrNull(get(cells, 'level_db')),
      keys: get(cells, 'keys') || null,
      fade_in: numOrNull(get(cells, 'fade_in')) ?? 0,
      fade_out: numOrNull(get(cells, 'fade_out')) ?? 0,
      channels: get(cells, 'channels') || null,
      framing: get(cells, 'framing') || null,
      scale: numOrNull(get(cells, 'scale')),
      pos_x: numOrNull(get(cells, 'pos_x')),
      pos_y: numOrNull(get(cells, 'pos_y')),
      crop_l: numOrNull(get(cells, 'crop_l')),
      crop_r: numOrNull(get(cells, 'crop_r')),
      crop_t: numOrNull(get(cells, 'crop_t')),
      crop_b: numOrNull(get(cells, 'crop_b')),
      speed,
      trans_out: get(cells, 'trans_out') || 'cut',
      role: get(cells, 'role') || (kind === 'snd' ? 'dialogue' : 'video'),
      note: get(cells, 'note') || null,
    });
  }
  return { part, rows, parse_errors: parseErrors };
}

export function clipKeyOf(row, canonicalMap = null) {
  if (row.asset && canonicalMap?.has(row.asset)) return canonicalMap.get(row.asset);
  if (row.asset) return row.asset;
  if (row.file) return path.parse(path.basename(row.file)).name.toLowerCase();
  if (row.media) return String(row.media).toLowerCase();
  return null;
}

const NON_PART_TSV = new Set(['FILM.tsv', 'PIECES.tsv', 'LIKED.tsv', 'REJECTED.tsv', 'CREDITS-PHOTOS.tsv']);

export function isPartTableFile(filename) {
  const base = path.basename(String(filename ?? ''));
  if (!base.endsWith('.tsv')) return false;
  if (NON_PART_TSV.has(base)) return false;
  if (/^(?:FILM|PIECES|LIKED|REJECTED)[-_]/i.test(base)) return false;
  return true;
}

export function resolvePartKey(name) {
  const k = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (k === 'credits' || k === 'outtakes' || k === 'creditsouttakes') return 'credits';
  return k;
}
