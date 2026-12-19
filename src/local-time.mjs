// A time as a person reads it: this Mac's own day and minute.
export const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? 'an unknown time' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// The four times of a day, by the hour the camera wrote: morning from 5, afternoon from 12, evening from 17,
// night from 21.
export const TIMES_OF_DAY = Object.freeze(['morning', 'afternoon', 'evening', 'night']);
export const partOfDay = (hour) => (hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night');
// The time of day of a full date and time, or null.
export function timeOfDay(taken) {
  const m = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):\d{2}/.exec(String(taken ?? ''));
  return m ? partOfDay(Number(m[1])) : null;
}
