// A time as a person reads it: this Mac's own day and minute.
export const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? 'an unknown time' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// The same in the app and on the board: today, 14:20; yesterday, 03:00; 2 November, 14:20.
export function whenSaid(time, now = new Date()) {
  const d = new Date(time);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  const at = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const dayName = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${d.getDate()} ${d.toLocaleString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
  return `${dayName}, ${at}`;
}

// The four times of a day, by the hour the camera wrote: morning from 5, afternoon from 12, evening from 17,
// night from 21.
export const TIMES_OF_DAY = Object.freeze(['morning', 'afternoon', 'evening', 'night']);
export const partOfDay = (hour) => (hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night');
// The time of day of a full date and time, or null.
export function timeOfDay(taken) {
  const m = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):\d{2}/.exec(String(taken ?? ''));
  return m ? partOfDay(Number(m[1])) : null;
}
