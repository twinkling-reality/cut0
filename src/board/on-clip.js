// What was put on a clip before it came here (src/clip-marks.mjs), in words: for its facts in the Library, and for an
// agent (src/clip-marks-told.mjs).
export function whereOf({ x, y, w, h }) {
  const [cx, cy] = [x + w / 2, y + h / 2]; const down = cy < 0.36 ? 'top' : cy > 0.64 ? 'bottom' : ''; const across = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : '';
  return down || across ? `at the ${[down, across].filter(Boolean).join(' ')}` : 'in the middle';
}
export const WHAT = { subtitles: 'subtitles', watermark: 'a line of words that stays', words: 'words' };
// Each thing once, however often it comes: "Subtitles at the bottom, a logo at the top right".
export function onClip(record) {
  const said = [...new Set([...(record?.pictures ?? []).map((x) => x.kind), ...(record?.text ?? []).filter((x) => x.kind === 'put on').map((x) => `${WHAT[x.what]} ${whereOf(x.box)}`), ...(record?.logos ?? []).map((x) => `a logo ${whereOf(x.box)}`)])].join(', ');
  return said ? said[0].toUpperCase() + said.slice(1) : null;
}
