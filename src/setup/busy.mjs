// How long cut0 will be busy with footage it has not read in yet, from what this Mac took for the footage it
// has: the steps that finished on its clips, pictures and sounds, how long they ran, and how many ran side by
// side. Where too little was read in to say, it says nothing: a guess made on another Mac is worth nothing here.
const STEPS = ['twin', 'meta', 'proxy', 'loudness', 'sound', 'speech', 'music', 'motion', 'vision', 'faces', 'faces-reid', 'prints', 'segment', 'hash', 'visual-embed', 'shots', 'marks', 'follow'];
const MOST_STEPS = 6000;
const LEAST_FILES = 5;
const LEAST_SECONDS = 60;
// A step that ran longer stood still with the Mac.
const MOST_STEP_S = 2 * 3600;

// The seconds during which any of the spans ran.
function covered(spans) {
  let sum = 0;
  let end = -Infinity;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) { if (b > end) { sum += b - Math.max(a, end); end = b; } }
  return sum;
}

export function createBusy({ db }) {
  const q = db.prepare(`SELECT j.ref, j.kind, j.started, j.ended, a.type, json_extract(a.data, '$.duration') AS duration FROM jobs j JOIN main.assets a ON a.id = j.ref
    WHERE j.status = 'done' AND j.started IS NOT NULL AND j.ended IS NOT NULL AND j.kind IN (${STEPS.map(() => '?').join(',')}) ORDER BY j.id DESC LIMIT ${MOST_STEPS}`);
  // What one picture, and one second of a movie or a sound, takes: { image, video, audio } of seconds, a kind
  // there is too little of left out.
  function rates() {
    const spans = [];
    const of = { image: { ran: 0, files: new Map() }, video: { ran: 0, files: new Map() }, audio: { ran: 0, files: new Map() } };
    const had = new Set();
    for (const j of q.all(...STEPS)) {
      const key = `${j.kind} ${j.ref}`;
      const [a, b] = [Date.parse(j.started) / 1000, Date.parse(j.ended) / 1000];
      if (had.has(key) || !of[j.type] || !(b >= a) || b - a > MOST_STEP_S) continue;
      had.add(key);
      spans.push([a, b]);
      of[j.type].ran += b - a;
      of[j.type].files.set(j.ref, Number(j.duration) || 0);
    }
    const ran = of.image.ran + of.video.ran + of.audio.ran;
    const beside = ran > 0 ? ran / covered(spans) : 1;
    return Object.fromEntries(Object.entries(of).flatMap(([type, x]) => {
      const n = type === 'image' ? x.files.size : [...x.files.values()].reduce((s, d) => s + d, 0);
      return x.files.size < LEAST_FILES || (type !== 'image' && n < LEAST_SECONDS) || !(x.ran > 0) ? [] : [[type, x.ran / n / beside]];
    }));
  }
  // places: [{ clips, stills, sounds, seconds }]. For each the seconds cut0 is busy with it, or null.
  return (places) => {
    if (!places.length) return [];
    const r = rates();
    return places.map((p) => {
      // The length is of clips and sounds together: where one is missing in the record, the other stands for it.
      const moving = r.video ?? r.audio;
      const long = p.clips ? moving : r.audio ?? r.video;
      if ((p.clips || p.sounds) && (!long || !p.seconds)) return null;
      if (p.stills && !r.image) return null;
      const s = (p.clips || p.sounds ? p.seconds * long : 0) + (p.stills ? p.stills * r.image : 0);
      return s > 0 ? s : null;
    });
  };
}
