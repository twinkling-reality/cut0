// What a clip is called: one place for every view and for what an agent hears (the daemon reads this
// file too, src/clip-labels.mjs). First the name the owner gave it in cut0; then the name somebody gave
// its file; then what cut0 saw, only where it was sure; and last, where there is nothing else, the name
// the camera gave the file. A file's name is the owner's alone to see: an agent hears the others.

// ---------- the name somebody gave a file ----------

const ENDING = /\.(?=[a-z0-9]*[a-z])[a-z0-9]{2,5}$/i;
export const withoutEnding = (file) => String(file ?? '').replace(ENDING, '').trim();

// Words that cameras, phones and programs write by themselves, in small letters.
const MACHINE = new Set(('img imge dsc dscf dscn dsci cimg hpim mah mvi mov movie vid video videos clip clips pic pict gopr gopro dji pxl ninjv bmpcc '
  + 'photo photos image images picture burst cover pano portrait night hdr lrv thm proxy trim slomo timelapse longexposure mts mp '
  + 'audio sound voice memo memos rec recording recordings record zoom tascam track ste mic '
  + 'screen screenshot screenshots screenrecording capture snapshot shot fullsizerender rpreplay final export render output '
  + 'whatsapp telegram signal snapchat instagram messenger received untitled new file copy camera cam media '
  + 'bildschirmfoto bildschirmaufnahme enregistrement captura écran pantalla 画面収録 スクリーンショット 屏幕录制 屏幕快照').split(' '));
const MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)$/;
// Letters in capitals before a number of three digits or more, and nothing else but more of both: a
// camera's count of its clips, also one whose letters are not in the list. Four digits alone that are a
// year are somebody's ("PARIS_2024").
const COUNTED = /^[A-Z]{1,8}[-_ ]?\d{3,}(?:[-_ .]?[A-Z]{0,3}\d*)*$/;
const YEAR = /^[A-Z]{3,8}[-_ ]?(?:19|20)\d\d$/;
// A long run of small letters and digits with no gap, or parts of one between dashes: a program's id.
const ID = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{16,}|(?=(?:\D*\d){4})[0-9a-z]{16,})$/i;

// The name somebody gave the file, without its ending, else null: "sparks", "door shut", "IMG_4021
// the gate", not "IMG_4021", "C0012", "DJI_20240312141533_0042_D" or "Screen Recording 2024-03-12".
export function givenName(file) {
  const name = withoutEnding(file).normalize('NFC').replace(/\s+/g, ' ');
  if (!name || ID.test(name)) return null;
  const words = (name.match(/\p{L}+/gu) ?? []).map((w) => w.toLowerCase());
  const numbered = /\d/.test(name);
  if (COUNTED.test(name) && !(YEAR.test(name) && !MACHINE.has(words[0]))) return null;
  const said = words.filter((w) => !MACHINE.has(w) && !(numbered && MONTH.test(w)));
  // Two letters say something only by themselves ("Jo"): beside a number they are a camera's.
  return said.some((w) => w.length > 2 || /[^a-z]/.test(w)) || (said.length && !numbered) ? name : null;
}

// ---------- a name out of what cut0 saw ----------

const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// What is in it, where, who and when, as one line. The parts are label_parts of the media read.
export function nameOfParts({ what = null, where = null, who = null, when = null } = {}) {
  const at = what && where && what.toLowerCase() !== where.toLowerCase() ? `${what} at ${where}` : what || where;
  return capital([at, who, when].filter(Boolean).join(', '));
}

// Shorter names for where the whole one has no room. Of what a clip could be called in so many letters,
// the name the fewest others of the film could have too, and of those the one that says the most: a
// place or a person by name before a thing, a thing before a day, a day before a head count. Not
// "1 person, Aug 3" for the sixth time, but "Boat, Aug 3 morning".
const ROOMS = [40, 30, 24, 20, 16, 12];
// What can be said of a clip cut0 saw, whole or in part: each with which parts it says.
function sayings(p) {
  const what = p.what && !p.what.startsWith('"') && p.what.includes(' and ') ? p.what.slice(0, p.what.indexOf(' and ')) : null;
  // A day alone stays in one piece where a name is set on two lines.
  const when = p.when ?? null;
  const day = when ? /^(\p{L}+) (\d+) /u.exec(when)?.slice(1).join('\u00a0') ?? null : null;
  const some = (...list) => [...list.filter(Boolean), null];
  const person = p.who && !/^\d+ (person|people)$/.test(p.who);
  const out = [];
  for (const w of some(p.what, what)) for (const at of some(p.where)) for (const who of some(p.who)) for (const t of some(when, day)) {
    if (w || at || who || t) out.push({ name: nameOfParts({ what: w, where: at, who, when: t }), key: [w, at, who, t].join('\0').toLowerCase(), says: (at ? 32 : 0) + (who ? (person ? 16 : 1) : 0) + (w ? 8 : 0) + (t ? (t === when ? 4 : 2) : 0) });
  }
  return out;
}
// What is left of a name somebody typed, its first words gone one after the other.
function endings(label) {
  const words = label.split(/(?<=[\s_-])(?=[^\s_-])/);
  return words.slice(1).map((_, i) => { const name = words.slice(i + 1).join('').trim(); return { name, key: name.toLowerCase(), from: words.slice(0, i + 1).join('').toLowerCase() }; });
}

// The shorter names of every clip of a film, by its id, the longest first: [{ id, label, label_source,
// label_parts }]. Those that are one clip (Final Cut's entry for a file) are given once. A camera's name
// has none, and of a typed one only the words go that others begin with too.
export function toldApart(clips) {
  const named = clips.filter((c) => c.label_source !== 'filename' && c.label);
  const times = new Map();
  const more = (key) => times.set(key, (times.get(key) ?? 0) + 1);
  const said = new Map();
  for (const c of named) {
    const seen = c.label_source === 'analysis';
    const list = seen ? sayings(c.label_parts ?? {}) : endings(c.label);
    said.set(c, list);
    for (const x of list) more(seen ? x.key : `typed\0${x.from}`);
  }
  const out = new Map();
  for (const c of named) {
    const seen = c.label_source === 'analysis';
    const names = seen ? [] : said.get(c).filter((x) => x.name && times.get(`typed\0${x.from}`) > 1).map((x) => x.name);
    if (seen) {
      const best = said.get(c).sort((x, y) => times.get(x.key) - times.get(y.key) || y.says - x.says || y.name.length - x.name.length);
      for (const room of ROOMS) {
        const x = best.find((o) => o.name.length <= room && o.name.length < c.label.length);
        if (x && !names.includes(x.name)) names.push(x.name);
      }
    }
    if (names.length) out.set(c.id, names);
  }
  return out;
}

// ---------- what a view says ----------

// Words somebody ran together in the name of a file, with the gaps they left out: "BoatTour__SunsetAtPier" is "Boat Tour, Sunset At
// Pier". A name with a gap in it stands as it was typed, and so does one that is a word with a capital in it ("iPhone", "McNeil").
const TOGETHER = /(?<=\p{Ll}\p{Ll}|\b(?:\p{Lu}[\p{L}-]*)?(?:At|In|On|By|To|Of|My|We|Me|Up|Us|No|Or|So|As|If|It|Is))(?=\p{Lu})|(?<=\p{Lu}{2})(?=\p{Lu}\p{Ll})/gu;
export function inWords(name) {
  if (typeof name !== 'string' || /\s/.test(name) || !/\p{Ll}\p{Lu}|[^_]__+[^_]/u.test(name)) return name;
  return name.split(/__+/).map((part) => part.replace(/_/g, ' ').replace(TOGETHER, ' ').trim()).filter(Boolean).join(', ');
}
// A clip of the media read: its name, or null where only the camera named it.
export const calledOf = (c) => {
  const name = c && c.label_source && c.label_source !== 'filename' && typeof c.label === 'string' ? c.label.trim() : '';
  return name ? (c.label_source === 'given' ? inWords(name) : name) : null;
};
// Its name in any case: with nothing better, its file's.
export const nameOf = (c) => calledOf(c) ?? c?.file_name ?? c?.name ?? c?.id ?? '';
// Its name where there is little room: the whole one if it fits, else the first shorter one that does,
// else the one that begins with what tells it apart.
export function nameIn(c, fits) {
  const whole = nameOf(c);
  const names = calledOf(c) ? [whole, ...(Array.isArray(c.label_short) ? c.label_short.map((n) => (c.label_source === 'given' ? inWords(n) : n)) : [])] : [whole];
  return names.find(fits) ?? names.at(-1);
}
