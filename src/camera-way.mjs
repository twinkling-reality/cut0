// The way the camera went at one look at a clip (vision.frames), as a person says it: x to the right, y down, grow closer. The look
// itself counts heights from the bottom up, and says how much smaller the later picture lies in the one before. A share of
// the picture a second; NaN where it was not told.
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
const other = (v) => (v === 0 ? 0 : -v);
export function cameraWay(frame) {
  const m = Array.isArray(frame?.moves) ? frame.moves : [];
  return { x: num(m[0]), y: other(num(m[1])), grow: other(num(frame?.grow)) };
}
