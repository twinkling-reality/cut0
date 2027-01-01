// A list of what is to stay out of a film: which clip, or which seconds of it, whether never or only once the person was asked, and why. Read from
// text alone, with nothing of cut0's records; src/kit/keep-out.mjs finds the clips and writes it down.
//
//   clip              from   to    limit      why
//   IMG_0412          .      .     never      somebody is asleep
//   lake-07.mp4       143.1  .     never      a letter one can read
//   a0123456789abcdef 0      5     ask first  they are drinking
//
// The names of the columns stand in the first line, in any order (clip-rows.mjs).
import { clipRows, shortly } from './clip-rows.mjs';

export const KEEP_OUT_IS = 'The first line has the names of the columns, with a tab or a comma between them: clip (its id, the name of its file, or a name that several files have in theirs), from and to (seconds of the clip, both empty for all of it, and to empty for its end), limit (never, or ask first) and why.';
const COLUMNS = { limit: ['limit', 'rule', 'never or ask first'], why: ['why', 'reason', 'because'] }; const WHY = 1000;
const limitOf = (s) => (/^never\b/i.test(s) ? 'never' : /^ask\b/i.test(s) ? 'ask first' : null);

// { rows: [{ line, clip, id, from, to, limit, why }], faults: [{ line, why }], left: [names of columns nobody reads] }, or null for a text that is no such list.
export const readKeepOut = (text) => clipRows(text, { columns: COLUMNS, needs: ['limit'], rowOf(cell, bad) {
  const limit = limitOf(cell('limit')); const why = cell('why') || null; if (!limit) return bad(cell('limit') ? `its limit is neither never nor ask first: "${shortly(cell('limit'))}"` : 'it says neither never nor ask first');
  return (why?.length ?? 0) > WHY ? bad(`why has ${why.length.toLocaleString('en-US')} letters, and at most ${WHY.toLocaleString('en-US')} are kept`) : { limit, why };
} });
