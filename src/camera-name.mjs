// What the name of a file says of the camera that wrote it.
// What a file is called by a camera that writes its name nowhere else.
const GOPRO = /^(?:GOPR|GP(\d\d)|G[HXLS](\d\d))(\d{4})\.(?:mp4|360|lrv|jpe?g|gpr)$/i;
export const cameraInName = (name) => (GOPRO.test(name ?? '') ? 'GoPro' : null);
// The number a camera gave a file, which goes on whatever its clock says: { n, count }, count being what is numbered.
export function numberIn(name) {
  const g = GOPRO.exec(name ?? ''); if (g) return { n: Number(g[3]) * 100 + Number(g[1] ?? g[2] ?? 0), count: 'gopro' };
  const stem = (name ?? '').replace(/\.[^.]*$/, ''); const m = /^(.*?)(\d{3,8})(?:_[A-Z])?$/i.exec(stem); return m ? { n: Number(m[2]), count: m[1].replace(/\d+/g, '#').toLowerCase() } : { n: null, count: null };
}
