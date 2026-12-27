// Shared human-readable film clock formatter (leaf module, zero internal imports).
export function formatClock(sec, { hours = false, floor = false } = {}) {
  const n = Number(sec) || 0;
  const total = Math.max(0, floor ? Math.floor(n) : Math.round(n));
  const m = Math.floor(total / 60);
  const r = total % 60;
  if (hours && m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${m}:${String(r).padStart(2, '0')}`;
}
