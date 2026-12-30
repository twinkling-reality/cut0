// Class D speech timings and flags with share.speech still OFF.
// For every spoken line in unheld footage, emits ONLY exact start/end timings, local unnamed
// speaker id (speaker-1..N), delivery ('to_camera' vs 'background'), and boolean flag
// `mentions_person_name`. ZERO transcript words or names ever leave this module.
//
//   GET /api/board/speech-meta?project=<id>[&asset=<aid>&delivery=to_camera|background&mentions_name=true&limit=200]
//   GET /api/board/speech-meta?project=<id>&clips=1   only which clips have a line of each delivery
//   read("cut0://speech-meta/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { wordsByClip, wordsLeft, wordsOfClip } from './words-read.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { facesOfFrame } from './face-box.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const speechMetaCache = forgettable();

// Capitalised words that are not names in any film: pronouns, interjections, the days and the
// months. Nothing about one place is here: the words that name places come at run time from the
// project's own places (the owner's place names, place range facts, the scene setting read from the
// frames), and known people from the project's own person names.
const NOT_PERSON_NAMES = new Set([
  'I', 'Im', 'Ive', 'Id', 'Ill', 'We', 'You', 'He', 'She', 'They', 'It', 'This', 'That', 'There', 'Here',
  'What', 'Where', 'When', 'Why', 'How', 'Who', 'Yes', 'Yeah', 'No', 'Oh', 'Ok', 'Okay', 'Alright', 'Wait',
  'Look', 'Come', 'Lets', 'Let', 'Hold', 'Stop', 'Go', 'Good', 'Great', 'Nice', 'Wow', 'Whoa', 'Hey', 'Hi',
  'Hello', 'Thanks', 'Thank', 'Sorry', 'Please', 'Really', 'Actually', 'Literally', 'Honestly', 'Maybe',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Bro', 'Dude', 'Guys', 'Everyone', 'Man', 'Mate', 'God', 'Jesus', 'Christ', 'Lord', 'Sir', 'Miss',
]);

// The words of a project's own place labels, lowercased, for the stop list of one read.
export function placeWordsOf(labels) {
  const out = new Set();
  for (const l of labels ?? []) {
    for (const w of String(l ?? '').split(/[^\p{L}\p{N}']+/u)) {
      if (w.length >= 2) out.add(w.toLowerCase());
    }
  }
  return out;
}

// Local-only check whether a transcript line appears to say a person's name aloud.
// Returns boolean ONLY; never returns or exposes the matched word!
// `placeWords`: lowercased words of the project's own places (placeWordsOf), never a name.
export function detectNameMentionLocal(text, knownNamesSet, placeWords = null) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  // 1. Check owner-defined person_names (local SQLite only, case-insensitive whole word)
  if (knownNamesSet && knownNamesSet.size) {
    const lower = s.toLowerCase();
    for (const nm of knownNamesSet) {
      if (nm.length < 2) continue;
      const re = new RegExp(`\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (re.test(lower)) return true;
    }
  }
  // 2. Vocative / direct-address patterns: "hey <Name>", "come on <Name>", "<Name>, look", "yo <Name>"
  const notName = (w) => NOT_PERSON_NAMES.has(w) || !!placeWords?.has(w.toLowerCase());
  const vocRe = /\b(?:hey|yo|hi|wait|look|come on|okay|ok|sorry|thanks|thank you|go|bye)\s+([A-Z][a-z]{2,14})\b/g;
  for (const m of s.matchAll(vocRe)) {
    if (!notName(m[1])) return true;
  }
  // 3. Mid-sentence capitalized proper name preceded by lowercase word (e.g. "where is Sam going")
  const midRe = /[a-z][,;]?\s+([A-Z][a-z]{2,14})\b/g;
  for (const m of s.matchAll(midRe)) {
    if (!notName(m[1])) return true;
  }
  return false;
}

export function parseSpeechMetaQuery(q) {
  onlyTakes(q, 'speech-meta');
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const delivery = q.get('delivery') ? String(q.get('delivery')).trim() : null;
  if (delivery && delivery !== 'to_camera' && delivery !== 'background') {
    throw new Refusal({ field: 'delivery', fix: 'delivery must be "to_camera" or "background".' });
  }
  const rawName = q.get('mentions_name');
  const mentionsName = rawName === 'true' || rawName === '1' ? true : rawName === 'false' || rawName === '0' ? false : null;
  let limit = 200;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 2000.' });
    limit = Math.min(2000, Number(rawLim));
  }
  return { asset, delivery, mentionsName, limit };
}

function buildSpeechMetaSnapshot(store, project, reader) {
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = speechMetaCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      speechMetaCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return hit;
  }

  const db = store.db;
  const muted = mutedBy(store);

  // Load owner-defined person names strictly locally for boolean name-mention detection (never emitted!).
  const knownNames = new Set();
  const rawNameMap = store.personNameMap?.(project) ?? new Map();
  for (const v of rawNameMap.values()) {
    const nm = String(v?.name ?? '').trim();
    if (nm.length >= 2) {
      knownNames.add(nm.toLowerCase());
      const first = nm.split(/\s+/)[0];
      if (first.length >= 2) knownNames.add(first.toLowerCase());
    }
  }

  // The project's own places: the owner's place names, place range facts and the setting read
  // from the frames. Their words are never taken for a person's name.
  const placeLabels = [];
  for (const v of (store.placeNameMap?.(project) ?? new Map()).values()) placeLabels.push(v?.name);
  for (const r of db.prepare("SELECT label FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND kind IN ('place', 'location', 'setting', 'landmark')").all(project)) placeLabels.push(r.label);
  for (const r of db.prepare("SELECT value FROM observations WHERE project = ? AND name = 'vlm.shot'").all(project)) {
    try { placeLabels.push(JSON.parse(r.value)?.place_setting); } catch { /* ignore */ }
  }
  const placeWords = placeWordsOf(placeLabels);

  // Load latest speech.text rows per asset
  const spRows = db.prepare(`
    SELECT asset, run, in_s, out_s, value FROM observations
    WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL AND in_s IS NOT NULL AND out_s IS NOT NULL
    ORDER BY event DESC
  `).all(project);
  const topRun = new Map();
  const linesByAsset = new Map();
  for (const r of spRows) {
    const runNum = Number(String(r.run).slice(1));
    const cur = topRun.get(r.asset);
    if (cur === undefined) topRun.set(r.asset, runNum);
    else if (runNum !== cur) continue;
    let arr = linesByAsset.get(r.asset);
    if (!arr) { arr = []; linesByAsset.set(r.asset, arr); }
    let val = null;
    try { val = JSON.parse(r.value); } catch { val = null; }
    arr.push({ in_s: Number(r.in_s), out_s: Number(r.out_s), run: r.run, val });
  }

  const spAssets = [...linesByAsset.keys()];
  const visionByAsset = new Map();
  const loudByAsset = new Map();
  const soundByAsset = new Map();
  if (spAssets.length) {
    const ph = spAssets.map(() => '?').join(',');
    for (const r of db.prepare(`SELECT asset, name, value FROM observations WHERE project = ? AND asset IN (${ph}) AND name IN ('vision.frames', 'loudness.momentary', 'sound.windows') ORDER BY event DESC`).all(project, ...spAssets)) {
      if (r.name === 'vision.frames' && !visionByAsset.has(r.asset)) {
        try { visionByAsset.set(r.asset, JSON.parse(r.value)?.frames ?? []); } catch { /* ignore */ }
      } else if (r.name === 'loudness.momentary' && !loudByAsset.has(r.asset)) {
        try { loudByAsset.set(r.asset, JSON.parse(r.value)); } catch { /* ignore */ }
      } else if (r.name === 'sound.windows' && !soundByAsset.has(r.asset)) {
        try { soundByAsset.set(r.asset, JSON.parse(r.value)?.windows ?? []); } catch { /* ignore */ }
      }
    }
  }

  const lines = [];
  for (const [aid, rawLines] of linesByAsset) {
    const hold = store.heldOf(aid);
    if (hold === true) continue;
    const frames = visionByAsset.get(aid) ?? [];
    const loud = loudByAsset.get(aid) ?? null;
    const swins = soundByAsset.get(aid) ?? [];

    rawLines.sort((a, b) => a.in_s - b.in_s || a.out_s - b.out_s);
    for (const ln of rawLines) {
      if (!isOwner && heardHeld(hold, muted(ln.run))) continue;
      if (!isOwner && Array.isArray(hold) && overlaps(...heardRange('speech.text', ln.in_s, ln.out_s), hold)) continue;

      // Classify to_camera vs background using frontal face geometry + loudness + sound speech confidence.
      let frontalFaceScore = 0;
      let hasCloseFace = false;
      for (const f of frames) {
        const ft = Number(f.t);
        if (!Number.isFinite(ft) || ft < ln.in_s - 0.75 || ft > ln.out_s + 0.75) continue;
        const fboxes = facesOfFrame(f);
        for (const b of fboxes) {
          const bh = b.h;
          const yaw = b.yaw !== null ? Math.abs(b.yaw) : 0.25;
          if (bh >= 0.11 && yaw <= 0.45) {
            frontalFaceScore = Math.max(frontalFaceScore, Math.min(1, bh * 3.5) * (1 - yaw));
            hasCloseFace = true;
          }
        }
        if (!fboxes.length && (Number(f.faces) || 0) >= 1) {
          frontalFaceScore = Math.max(frontalFaceScore, 0.35);
        }
      }

      let meanLoud = null;
      if (loud?.values?.length) {
        const step = loud.step ?? 0.05;
        const t0 = loud.t0 ?? 0;
        const i0 = Math.max(0, Math.floor((ln.in_s - t0) / step));
        const i1 = Math.min(loud.values.length - 1, Math.ceil((ln.out_s - t0) / step));
        let sum = 0; let cnt = 0;
        for (let i = i0; i <= i1; i++) {
          const v = Number(loud.values[i]);
          if (Number.isFinite(v) && v > -100) { sum += v; cnt++; }
        }
        if (cnt) meanLoud = sum / cnt;
      }

      let speechConf = 0;
      for (const w of swins) {
        const wt = Number(w.t);
        const wd = Number(w.d) > 0 ? Number(w.d) : 1;
        if (Number.isFinite(wt) && wt < ln.out_s && wt + wd > ln.in_s) {
          if ((Number(w.speech) || 0) > speechConf) speechConf = Number(w.speech) || 0;
        }
      }

      let score = 0;
      if (hasCloseFace) score += 0.45;
      else if (frontalFaceScore > 0) score += 0.20;
      if (meanLoud !== null && meanLoud >= -22) score += 0.30;
      else if (meanLoud !== null && meanLoud >= -28) score += 0.15;
      if (speechConf >= 0.65) score += 0.25;
      else if (speechConf >= 0.45) score += 0.10;

      // Loud, clear speech with no face in the picture is not said to the camera.
      const delivery = score >= 0.55 && frontalFaceScore > 0 ? 'to_camera' : 'background';
      const speaker = typeof ln.val?.speaker === 'string' && /^speaker-\d+$/i.test(ln.val.speaker) ? ln.val.speaker : null;
      const mentionsName = detectNameMentionLocal(ln.val?.text, knownNames, placeWords);

      // Strictly NO words, NO transcript text, NO names emitted!
      lines.push({
        asset: aid,
        in_s: round6(ln.in_s),
        out_s: round6(ln.out_s),
        duration_s: round6(Math.max(0, ln.out_s - ln.in_s)),
        ...(speaker ? { speaker } : {}),
        delivery,
        delivery_confidence: Math.round(Math.min(1, Math.max(0.1, delivery === 'to_camera' ? score : 1 - score)) * 100) / 100,
        mentions_person_name: mentionsName,
      });
    }
  }

  lines.sort((a, b) => a.asset.localeCompare(b.asset) || a.in_s - b.in_s);
  const snap = { lines };
  if (head) speechMetaCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

export function speechMetaOfProject(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read speech-meta inside that project.` }, 403);
  }
  store.needProject(project);

  const snap = buildSpeechMetaSnapshot(store, project, reader);
  let list = snap.lines;
  if (opts.asset) list = list.filter((x) => x.asset === opts.asset);
  if (opts.delivery) list = list.filter((x) => x.delivery === opts.delivery);
  if (opts.mentionsName !== null && opts.mentionsName !== undefined) list = list.filter((x) => x.mentions_person_name === opts.mentionsName);

  const toCam = list.filter((x) => x.delivery === 'to_camera').length;
  const bg = list.length - toCam;
  const nameFlags = list.filter((x) => x.mentions_person_name).length;
  const limit = opts.limit ?? 200;
  // No lines of a clip that was not read yet are not nobody talking.
  const owner = !!reader?.owner; const words = opts.asset && store.inProject(project, opts.asset) ? wordsOfClip(store, project, opts.asset, { owner }) : null;
  const read = opts.told === false ? null : opts.asset ? (words && (words.state !== 'talk' || words.partly) ? words.line : null) : wordsLeft(store, project, { owner });

  return {
    project,
    words_withheld: true,
    share_speech_required: false,
    total_lines: list.length,
    to_camera_count: toCam,
    background_count: bg,
    mentions_person_name_count: nameFlags,
    lines: list.slice(0, limit),
    line: `Speech timings for ${project}: ${list.length} lines (${toCam} to camera, ${bg} background, ${nameFlags} flagged for name spoken; words remain withheld).${read ? ` ${read}` : ''}`,
  };
}

export function createSpeechMetaViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/speech-meta') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      if (q.get('clips') === '1') {
        const { lines } = speechMetaOfProject(store, project, { limit: Infinity, told: false }, OWNER_READER);
        const of = (delivery) => [...new Set(lines.filter((x) => x.delivery === delivery).map((x) => x.asset))];
        // Which clips have no words because they were not read yet, or could not be.
        const states = [...wordsByClip(store, project, { owner: true })]; const at = (...s) => states.filter(([, x]) => s.includes(x.state)).map(([id]) => id);
        return { project, clips: { to_camera: of('to_camera'), background: of('background') }, words: { not_read: at('not_read', 'no_file'), failed: at('failed') } };
      }
      return speechMetaOfProject(store, project, parseSpeechMetaQuery(q), OWNER_READER);
    },
  };
}
