// A face as the picture step writes it (native/cut0-extract.swift look(), kept by
// ingest/handlers/vision.mjs): { box: [x, y, w, h], yaw?, pitch?, roll? }, each a share of the
// upright picture, measured from its top left. Every reader of vision.frames takes it from here.
const rect = (b) => (Array.isArray(b) && b.length >= 4 && b.slice(0, 4).every((n) => Number.isFinite(n)) ? { x: b[0], y: b[1], w: b[2], h: b[3] } : null);

// The faces of one frame, as { x, y, w, h, yaw } with yaw null when it was not measured.
export function facesOfFrame(frame) {
  const out = [];
  for (const f of Array.isArray(frame?.face_boxes) ? frame.face_boxes : []) {
    const r = rect(f?.box);
    if (r) out.push({ ...r, yaw: Number.isFinite(f.yaw) ? f.yaw : null });
  }
  return out;
}

// Where the eye goes in one frame, as { x, y, w, h }, or null.
export const saliencyOfFrame = (frame) => rect(frame?.saliency);
