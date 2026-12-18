// What the stand-in daemons answer to the newer reads a view asks at opening when a test gives them
// nothing: the read's own empty answer (as the backend gives it on a film with none), never 404, so
// that a test counting answers of 400 or more counts only what it means to.
//   faces, places, song-maps   the Breakdown's people's keys, places and songs
//   ledger, copies, speech-meta the Library's best unused, copies, to camera and background
export const EMPTY_READS = Object.freeze({
  '/api/board/faces': { clusters: [] },
  '/api/board/places': { places: [] },
  '/api/board/song-maps': { songs: [], joins: [] },
  '/api/board/ledger': { view: 'unused', summary: { unused_high_score_total: 0 }, unused_moments: [] },
  '/api/board/copies': { group_count: 0, groups: [] },
  '/api/board/speech-meta': { words_withheld: true, total_lines: 0, to_camera_count: 0, background_count: 0, lines: [] },
  '/api/board/shots': { total_shots: 0, total_frames: 0, portrait_shots: 0, shots: [] },
});

// The empty answer for a path, leaving out those named in `but`; null for any other path.
export function emptyRead(p, but = []) {
  return Object.hasOwn(EMPTY_READS, p) && !but.includes(p) ? EMPTY_READS[p] : null;
}
