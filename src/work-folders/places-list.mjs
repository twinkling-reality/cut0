// A list of the places of a film by name: which clip, or which seconds of it, was filmed at which place, and what else that place is called. Read from
// text alone, with nothing of cut0's records; src/kit/places.mjs finds the clips and writes it down.
//
//   place        clip              from  to   also
//   Salt House   IMG_0412.MOV      .     .    SH; the white house on the pier
//   Salt House   a0123456789abcdef 12    20
//   North Beach  lake-07.mp4
//
// The names of the columns stand in the first line, in any order (clip-rows.mjs). What a place is also called has to stand in one of its lines only.
import { clipRows } from './clip-rows.mjs';

export const PLACES_IS = 'The first line has the names of the columns, with a tab or a comma between them: place (its name), clip (its id, or the name of its file), from and to (seconds of the clip, both empty for all of it), and also (other names of that place, with ; between them). One line for each clip.';
const COLUMNS = { place: ['place', 'where', 'location', 'place name', 'name of the place'], also: ['also', 'other names', 'also called', 'alias', 'aliases', 'aka'] }; const NAME = 120;

// { rows: [{ line, place, also: [name], clip, id, from, to }], faults: [{ line, why }], left: [names of columns nobody reads] }, or null for a text that is no such list.
export const readPlaces = (text) => clipRows(text, { columns: COLUMNS, needs: ['place'], rowOf(cell, bad) {
  const place = cell('place'); const also = cell('also').split(';').map((x) => x.trim()).filter(Boolean); if (!place) return bad('it names no place'); const long = [place, ...also].find((x) => x.length > NAME); if (long) return bad(`a name has ${long.length} letters, and at most ${NAME} are kept`);
  return [place, ...also].every((x) => /[\p{L}\p{N}]/u.test(x)) ? { place, also } : bad('a name of it has no letter');
} });
