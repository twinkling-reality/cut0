// A time as a person reads it: this Mac's own day and minute.
export const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? 'an unknown time' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
