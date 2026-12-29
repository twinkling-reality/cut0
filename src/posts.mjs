// What an agent may post, and the refusals that say exactly what to add.
import crypto from 'node:crypto';
import { Refusal, checkLane, checkProjectId, isStr, isNum, isBool, unknownFields } from './refusal.mjs';
import { STEP_REQUIRED } from './records.mjs';
import { checkKept } from './learned-kept.mjs';

export { Refusal, checkLane };

export const KINDS = ['preview', 'comparison', 'measurement', 'decision', 'recipe', 'critique', 'design', 'document'];
export const HOW = ['script', 'blender', 'editor-by-hand', 'render', 'measured', 'written', 'unknown'];
export const BASIS = ['measured', 'judged'];
export const SEVERITY = ['high', 'medium', 'low'];
export const ANSWER_TYPES = ['pick', 'yes-no', 'text'];
export const DECISION_TYPES = ['taste', 'logistics'];
export const STEP_STATES = ['done', 'stuck'];
// Media may be given as paths or as { path, label }, or as a preview cut0 made, { preview, label }.
// Paths are checked on disk by media.mjs; preview ids by the door.
function normMedia(media, problems) {
  if (media === undefined || media === null) return [];
  if (!Array.isArray(media)) {
    problems.push({ field: 'media', fix: 'media must be a list, e.g. "media": [{"path": "/abs/path/file.mp4", "label": "A"}] or [{"preview": "v0123456789abcdef", "label": "A"}].' });
    return [];
  }
  return media.map((m, i) => {
    const item = typeof m === 'string' ? { path: m } : (m && typeof m === 'object' ? { ...m } : {});
    if (typeof m === 'object' && m !== null && !Array.isArray(m)) {
      problems.push(...unknownFields(m, ['path', 'preview', 'label', 'hold'], { prefix: `media[${i}]`, what: 'a media item' }));
    }
    if (item.preview !== undefined) {
      const out = { preview: item.preview };
      if (typeof item.preview !== 'string' || !/^v[0-9a-f]{16}$/.test(item.preview)) problems.push({ field: `media[${i}].preview`, fix: 'preview is the id the preview tool returned, e.g. "v0123456789abcdef".' });
      if (item.path !== undefined) problems.push({ field: `media[${i}].path`, fix: 'give path or preview, not both.' });
      if (item.hold !== undefined && item.hold !== null && item.hold !== false) problems.push({ field: `media[${i}].hold`, fix: 'a preview follows the owner\'s holds on its files: hold the file itself instead.' });
      if (item.label !== undefined && item.label !== null) out.label = String(item.label);
      return out;
    }
    if (!isStr(item.path)) {
      problems.push({ field: `media[${i}].path`, fix: 'add the absolute path of the file on this Mac, e.g. "/abs/path/renders/v2.mp4".' });
    } else if (!item.path.startsWith('/')) {
      problems.push({ field: `media[${i}].path`, fix: `"${item.path}" is relative: give the absolute path, starting with /.` });
    }
    const out = { path: item.path };
    if (item.label !== undefined && item.label !== null) out.label = String(item.label);
    if (item.hold !== undefined && item.hold !== null && item.hold !== false) {
      const okRanges = Array.isArray(item.hold) && item.hold.length > 0
        && item.hold.every((r) => Array.isArray(r) && r.length === 2 && isNum(r[0]) && isNum(r[1]) && r[0] >= 0 && r[1] > r[0]);
      if (item.hold === true) out.hold = true;
      else if (okRanges) out.hold = item.hold.map(([a, b]) => [a, b]).sort((x, y) => x[0] - y[0]);
      else problems.push({ field: `media[${i}].hold`, fix: 'hold is true (keep the whole file from being shown or served) or a list of [t, t_end] ranges in seconds with t_end after t, e.g. [[12.0, 15.5]].' });
    }
    return out;
  });
}

function checkMade(kind, made, problems) {
  const needsHonesty = kind === 'preview' || kind === 'comparison';
  const m = made && typeof made === 'object' && !Array.isArray(made) ? { ...made } : {};
  if (!made || typeof made !== 'object') {
    const need = needsHonesty ? 'how, basis, rough, silent and unseen' : 'how and basis';
    problems.push({
      field: 'made',
      fix: `made is missing: a ${kind} needs made.${need.replace(/, /g, ', made.').replace(' and ', ' and made.')}. `
        + (needsHonesty
          ? 'For example "made": {"how": "script", "basis": "judged", "rough": true, "silent": true, "unseen": "no sound; placeholder titles; not the final grade"}.'
          : 'For example "made": {"how": "written", "basis": "judged"}.'),
    });
    return m;
  }
  problems.push(...unknownFields(made, ['how', 'basis', 'rough', 'silent', 'unseen'], { prefix: 'made', what: 'made' }));
  if (!HOW.includes(m.how)) {
    problems.push({ field: 'made.how', fix: `made.how ${m.how === undefined ? 'is missing' : `"${m.how}" is not known`}: add how it was made, one of ${HOW.join(', ')}.` });
  }
  if (!BASIS.includes(m.basis)) {
    problems.push({ field: 'made.basis', fix: `made.basis ${m.basis === undefined ? 'is missing' : `"${m.basis}" is not known`}: add "measured" if numbers back it, or "judged" if it is your judgement.` });
  }
  if (needsHonesty) {
    if (!isBool(m.rough)) problems.push({ field: 'made.rough', fix: 'made.rough is missing: add true if this is rough or low quality, false if it is final quality.' });
    if (!isBool(m.silent)) problems.push({ field: 'made.silent', fix: 'made.silent is missing: add true if there is no sound, false if there is sound.' });
    if (!isStr(m.unseen)) problems.push({ field: 'made.unseen', fix: 'made.unseen is missing: add one line on what this does not show or let you hear, e.g. "silent; placeholder titles; not the final grade".' });
  }
  return m;
}

function checkDetail(kind, detail, media, body, problems) {
  const d = detail && typeof detail === 'object' && !Array.isArray(detail) ? structuredClone(detail) : {};
  if (detail !== undefined && detail !== null && (typeof detail !== 'object' || Array.isArray(detail))) {
    problems.push({ field: 'detail', fix: 'detail must be an object, e.g. "detail": {}.' });
  }
  const mediaIndex = (v, field) => {
    if (!Number.isInteger(v) || v < 0 || v >= media.length) {
      problems.push({ field, fix: `${field} must be the index of one of this post's media (0 to ${Math.max(0, media.length - 1)}); this post has ${media.length} media.` });
    }
  };
  switch (kind) {
    case 'preview':
      if (media.length < 1) problems.push({ field: 'media', fix: 'a preview needs media[0], the absolute path of the video or image, e.g. "media": [{"path": "/abs/path/file.mp4"}], or a preview cut0 made, e.g. "media": [{"preview": "v0123456789abcdef"}].' });
      break;
    case 'comparison': {
      if (d.items === undefined && media.length >= 2) {
        // Posting costs no more than writing a file: take the items from the media labels.
        d.items = media.map((m, i) => ({ media: i, label: m.label ?? String.fromCharCode(65 + i) }));
        d.items_from_media = true;
      }
      if (!Array.isArray(d.items) || d.items.length < 2) {
        problems.push({ field: 'detail.items', fix: 'a comparison needs at least two items, e.g. "detail": {"items": [{"media": 0, "label": "A"}, {"media": 1, "label": "B"}], "sync": "start"}, with both files in media.' });
      } else {
        d.items.forEach((it, i) => {
          mediaIndex(it?.media, `detail.items[${i}].media`);
          if (!isStr(it?.label)) problems.push({ field: `detail.items[${i}].label`, fix: 'add a short label, e.g. "A".' });
        });
      }
      if (d.sync === undefined) d.sync = 'start';
      if (d.sync !== 'start' && !(isNum(d.sync) && d.sync >= 0)) {
        problems.push({ field: 'detail.sync', fix: 'detail.sync must be "start" or a time in seconds, e.g. 3.2.' });
      }
      break;
    }
    case 'measurement': {
      if (!isStr(d.unit)) problems.push({ field: 'detail.unit', fix: 'add the unit, e.g. "detail": {"unit": "LUFS"}.' });
      if (!isStr(d.command)) problems.push({ field: 'detail.command', fix: 'add how it was measured: the exact command or tool, e.g. "ffmpeg -af ebur128=peak=true".' });
      if (d.series === undefined) d.series = [];
      if (d.marks === undefined) d.marks = [];
      if (d.about !== undefined && d.about !== null && !(typeof d.about === 'string' && /^p\d+$/.test(d.about))) {
        problems.push({ field: 'detail.about', fix: 'detail.about is the id of the post this measures, e.g. "p12".' });
      }
      if (!Array.isArray(d.series)) problems.push({ field: 'detail.series', fix: 'detail.series must be a list of {"name", "t0", "dt", "values"} or {"name", "points"}.' });
      else d.series.forEach((s, i) => {
        if (!isStr(s?.name)) problems.push({ field: `detail.series[${i}].name`, fix: 'add a name, e.g. "low".' });
        if (s?.bands !== undefined) {
          // Values logged over a span, drawn as shaded spans: [{ t, t_end, lo, hi, label }].
          if (!Array.isArray(s.bands)) problems.push({ field: `detail.series[${i}].bands`, fix: 'bands must be a list of {"t", "t_end", "lo", "hi", "label"}.' });
          else s.bands.forEach((b, j) => {
            const f = `detail.series[${i}].bands[${j}]`;
            if (!isNum(b?.t)) problems.push({ field: `${f}.t`, fix: 'add t, where the span starts, in seconds.' });
            if (!(isNum(b?.t_end) && isNum(b?.t) && b.t_end >= b.t)) problems.push({ field: `${f}.t_end`, fix: 'add t_end, where the span ends, at or after t.' });
            if (!isNum(b?.lo)) problems.push({ field: `${f}.lo`, fix: 'add lo, the lowest logged value in the span.' });
            if (!(isNum(b?.hi) && isNum(b?.lo) && b.hi >= b.lo)) problems.push({ field: `${f}.hi`, fix: 'add hi, the highest logged value in the span, at or above lo.' });
            if (b?.label !== undefined && !isStr(b.label)) problems.push({ field: `${f}.label`, fix: 'label is a short string.' });
          });
        }
        if (Array.isArray(s?.bands) && s.points === undefined && s.values === undefined) return; // a series of logged spans only
        if (s && s.points !== undefined) {
          // Logged points, drawn as dots and never joined: { name, points: [{ t, v, note }] }.
          if (!Array.isArray(s.points) || s.points.length === 0) problems.push({ field: `detail.series[${i}].points`, fix: 'points must be a non-empty list of {"t", "v", "note"}.' });
          else s.points.forEach((pt, j) => {
            if (!isNum(pt?.t)) problems.push({ field: `detail.series[${i}].points[${j}].t`, fix: 'add t, the time in seconds.' });
            if (!(pt?.v === null || isNum(pt?.v))) problems.push({ field: `detail.series[${i}].points[${j}].v`, fix: 'add v, the logged value (a number).' });
          });
          return;
        }
        if (!isNum(s?.t0)) problems.push({ field: `detail.series[${i}].t0`, fix: 'add t0, the time of the first value in seconds, e.g. 0 (or give "points" for logged points).' });
        if (!(isNum(s?.dt) && s.dt > 0)) problems.push({ field: `detail.series[${i}].dt`, fix: 'add dt, the seconds between values, e.g. 0.05.' });
        if (!Array.isArray(s?.values) || !s.values.every((v) => v === null || isNum(v))) {
          problems.push({ field: `detail.series[${i}].values`, fix: 'values must be a list of numbers (null for a gap).' });
        }
      });
      if (!Array.isArray(d.marks)) problems.push({ field: 'detail.marks', fix: 'detail.marks must be a list of {"t", "label"}.' });
      else d.marks.forEach((m, i) => {
        if (!isNum(m?.t)) problems.push({ field: `detail.marks[${i}].t`, fix: 'add t, the time in seconds.' });
        if (!isStr(m?.label)) problems.push({ field: `detail.marks[${i}].label`, fix: 'add a short label.' });
      });
      if (Array.isArray(d.series) && Array.isArray(d.marks) && d.series.length === 0 && d.marks.length === 0) {
        problems.push({ field: 'detail.series', fix: 'a measurement needs at least one series or one mark.' });
      }
      if (d.media === undefined) d.media = null;
      if (d.media !== null) mediaIndex(d.media, 'detail.media');
      break;
    }
    case 'decision': {
      if (d.permission !== undefined) {
        if (d.permission !== 'share.speech') {
          problems.push({ field: 'detail.permission', fix: 'agents can only ask for "share.speech" (never "share.private" or other settings).' });
        } else {
          if (d.type === undefined) d.type = 'logistics';
          else if (d.type !== 'logistics') problems.push({ field: 'detail.type', fix: 'a permission request uses detail.type "logistics".' });
          if (d.question === undefined) d.question = 'Allow Spoken Words for this film?';
          if (!Array.isArray(d.options) || d.options.length === 0) {
            d.options = [
              { id: 'this_film', label: 'This Film' },
              { id: 'all_films', label: 'All Films' },
              { id: 'not_now', label: 'Not Now' },
            ];
          }
          d.answer = 'pick';
        }
      }
      if (!DECISION_TYPES.includes(d.type)) {
        problems.push({ field: 'detail.type', fix: `detail.type ${d.type === undefined ? 'is missing' : `"${d.type}" is not known`}: add "taste" for a matter of taste (two or more options side by side, answer pick) or "logistics" for approve, save or go (yes-no allowed).` });
      }
      if (!isStr(d.question)) problems.push({ field: 'detail.question', fix: 'add the one question the owner answers, e.g. "Which background?".' });
      if (d.options === undefined) d.options = [];
      if (d.answer === undefined) d.answer = d.type === 'taste' || (Array.isArray(d.options) && d.options.length >= 2) ? 'pick' : 'yes-no';
      if (d.type === 'taste' && (d.answer !== 'pick' || !Array.isArray(d.options) || d.options.length < 2)) {
        problems.push({ field: 'detail.answer', fix: 'a taste call needs two or more options and "answer": "pick": put the options side by side. yes-no is for logistics only (approve, save, go).' });
      }
      if (!ANSWER_TYPES.includes(d.answer)) problems.push({ field: 'detail.answer', fix: `detail.answer must be one of ${ANSWER_TYPES.join(', ')}.` });
      if (!Array.isArray(d.options)) problems.push({ field: 'detail.options', fix: 'detail.options must be a list of {"id", "label"}.' });
      else {
        if (d.answer === 'pick' && d.options.length < 2) {
          problems.push({ field: 'detail.options', fix: 'a pick needs at least two options, e.g. [{"id": "A", "label": "warm"}, {"id": "B", "label": "cool"}]; for one proposal use "answer": "yes-no".' });
        }
        const ids = new Set();
        d.options.forEach((o, i) => {
          if (!isStr(o?.id)) problems.push({ field: `detail.options[${i}].id`, fix: 'add a short id, e.g. "A".' });
          else if (ids.has(o.id)) problems.push({ field: `detail.options[${i}].id`, fix: `id "${o.id}" is used twice: give each option its own id.` });
          else ids.add(o.id);
          if (!isStr(o?.label)) problems.push({ field: `detail.options[${i}].label`, fix: 'add a label the owner reads.' });
          if (o?.media !== undefined) {
            if (!Array.isArray(o.media)) problems.push({ field: `detail.options[${i}].media`, fix: 'media must be a list of indexes into this post\'s media, e.g. [0].' });
            else o.media.forEach((n, j) => mediaIndex(n, `detail.options[${i}].media[${j}]`));
          }
        });
        if (d.recommend !== undefined && d.recommend !== null && !ids.has(d.recommend)) {
          problems.push({ field: 'detail.recommend', fix: `recommend "${d.recommend}" is not one of the option ids (${[...ids].join(', ') || 'none'}).` });
        }
      }
      if (d.evidence !== undefined && !(Array.isArray(d.evidence) && d.evidence.every((x) => typeof x === 'string' && /^p\d+$/.test(x)))) {
        problems.push({ field: 'detail.evidence', fix: 'detail.evidence must be a list of post ids, e.g. ["p3", "p4"].' });
      }
      break;
    }
    case 'recipe':
      if (!isStr(d.editor)) problems.push({ field: 'detail.editor', fix: 'add the editor and version, e.g. "Final Cut Pro 13".' });
      if (!Array.isArray(d.steps) || d.steps.length < 1) problems.push({ field: 'detail.steps', fix: 'add at least one step, e.g. "steps": [{"do": "Transform, Scale 100% at 5:19", "why": "the face fills the frame for the line", "check": "no black edges at 5:19"}].' });
      else d.steps.forEach((s, i) => {
        if (!isStr(s?.do)) problems.push({ field: `detail.steps[${i}].do`, fix: 'add what to do, in the editor\'s own words.' });
        for (const [k, fix] of Object.entries(STEP_REQUIRED)) if (!isStr(s?.[k])) problems.push({ field: `detail.steps[${i}].${k}`, fix });
        if (s?.t !== undefined && s.t !== null && !(isNum(s.t) && s.t >= 0)) problems.push({ field: `detail.steps[${i}].t`, fix: 't is the timeline time in seconds this step acts at, 0 or more.' });
        if (s?.media !== undefined && s.media !== null) mediaIndex(s.media, `detail.steps[${i}].media`);
      });
      break;
    case 'design': {
      if (!Array.isArray(d.sections) || d.sections.length < 1) {
        problems.push({ field: 'detail.sections', fix: 'add at least one section, e.g. "sections": [{"name": "S1 Opening", "job": "set the place and the mood", "beats": [{"job": "...", "clip": {"media": 0, "in": 1.2, "out": 3.4}, "why": "..."}]}].' });
        break;
      }
      const clips = [];
      d.sections.forEach((sec, i) => {
        const f = `detail.sections[${i}]`;
        if (!isStr(sec?.name)) problems.push({ field: `${f}.name`, fix: 'add the section name.' });
        if (!isStr(sec?.job)) problems.push({ field: `${f}.job`, fix: 'add the story job of this section, in one line.' });
        if (sec?.song !== undefined && sec.song !== null) {
          if (sec.song.media !== undefined && sec.song.media !== null) mediaIndex(sec.song.media, `${f}.song.media`);
          if (sec.song.marks !== undefined && !(Array.isArray(sec.song.marks) && sec.song.marks.every((m) => isNum(m?.t) && isStr(m?.label)))) {
            problems.push({ field: `${f}.song.marks`, fix: 'marks must be a list of {"t": seconds, "label": "..."}.' });
          }
        }
        if (sec?.beats !== undefined && !Array.isArray(sec.beats)) problems.push({ field: `${f}.beats`, fix: 'beats must be a list.' });
        (Array.isArray(sec?.beats) ? sec.beats : []).forEach((b, j) => {
          const g = `${f}.beats[${j}]`;
          if (!isStr(b?.job)) problems.push({ field: `${g}.job`, fix: 'add what this beat does for the story.' });
          if (b?.clip !== undefined && b.clip !== null) {
            mediaIndex(b.clip.media, `${g}.clip.media`);
            if (!(isNum(b.clip.in) && b.clip.in >= 0)) problems.push({ field: `${g}.clip.in`, fix: 'add in, the source time in seconds.' });
            if (!(isNum(b.clip.out) && isNum(b.clip.in) && b.clip.out > b.clip.in)) problems.push({ field: `${g}.clip.out`, fix: 'add out, the source time in seconds, after in.' });
            if (!isStr(b.why)) problems.push({ field: `${g}.why`, fix: 'add why this clip earns its place.' });
            clips.push(b);
          }
        });
      });
      // Reuse is allowed and flagged: the same media with overlapping in and out.
      clips.forEach((a) => {
        if (clips.some((b) => b !== a && b.clip.media === a.clip.media && b.clip.in < a.clip.out && a.clip.in < b.clip.out)) a.reuse = true;
      });
      break;
    }
    case 'critique':
      if (!Array.isArray(d.issues) || d.issues.length < 1) problems.push({ field: 'detail.issues', fix: 'add at least one issue, e.g. "issues": [{"severity": "high", "text": "..."}].' });
      else d.issues.forEach((it, i) => {
        if (!SEVERITY.includes(it?.severity)) problems.push({ field: `detail.issues[${i}].severity`, fix: `add severity, one of ${SEVERITY.join(', ')}.` });
        if (!isStr(it?.text)) problems.push({ field: `detail.issues[${i}].text`, fix: 'add what is wrong, in a sentence or two.' });
      });
      break;
    case 'document':
      if (!isStr(body)) problems.push({ field: 'body', fix: 'a document needs its text in body (markdown).' });
      break;
    default:
      break;
  }
  checkKept(d, media, problems);
  return d;
}

// Validate and normalise. Throws a Refusal listing every problem at once.
export function validatePost(input) {
  const problems = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'post', fix: 'send one JSON object: {"project", "kind", "lane", "title", "made", ...}.' });
  }
  if ('author' in input) {
    problems.push({ field: 'author', fix: 'remove author: the door sets it to your lane. Only the owner, on the board, authors as owner.' });
  }
  problems.push(...unknownFields(input, ['project', 'kind', 'lane', 'title', 'body', 'media', 'made', 'detail', 'supersedes', 'where', 'key', 'scene', 'topics', 'answers_asks', 'model'], { what: 'board_post', skip: ['author', 'part'] }));
  if (input.model !== undefined && input.model !== null && !(typeof input.model === 'string' && input.model.trim().length > 0 && input.model.length <= 120)) {
    problems.push({ field: 'model', fix: 'model is the name of the model you run on, up to 120 characters.' });
  }
  const kind = input.kind;
  if (!KINDS.includes(kind)) {
    problems.push({ field: 'kind', fix: `kind ${kind === undefined ? 'is missing' : `"${kind}" is not known`}: use one of ${KINDS.join(', ')}.` });
  }
  try { checkLane(input.lane); } catch (e) { problems.push(...e.problems); }
  try { checkProjectId(input.project); } catch (e) { problems.push(...e.problems); }
  if (!isStr(input.title)) problems.push({ field: 'title', fix: 'title is missing: add the one line the owner reads in the queue, e.g. "Opening, rough preview v2".' });
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') problems.push({ field: 'body', fix: 'body must be markdown text.' });
  const media = normMedia(input.media, problems);
  const made = KINDS.includes(kind) ? checkMade(kind, input.made, problems) : {};
  const detail = KINDS.includes(kind) ? checkDetail(kind, input.detail, media, input.body, problems) : {};
  if (input.supersedes !== undefined && input.supersedes !== null && !(typeof input.supersedes === 'string' && /^p\d+$/.test(input.supersedes))) {
    problems.push({ field: 'supersedes', fix: 'supersedes must be the id of your earlier post, e.g. "p12".' });
  }
  if (input.key !== undefined && input.key !== null && !(typeof input.key === 'string' && input.key.length > 0 && input.key.length <= 200)) {
    problems.push({ field: 'key', fix: 'key must be a string of 1 to 200 characters, the same on every retry of this post.' });
  }
  let where;
  if (input.where !== undefined && input.where !== null) {
    const w = input.where;
    if (typeof w !== 'object' || Array.isArray(w)) problems.push({ field: 'where', fix: 'where is an object: {"section": "Opening", "film_t": 0, "film_t_end": 6}.' });
    else {
      problems.push(...unknownFields(w, ['section', 'film_t', 'film_t_end'], { prefix: 'where', what: 'where' }));
      if (!isStr(w.section)) problems.push({ field: 'where.section', fix: 'add the film section this belongs to, e.g. "Opening".' });
      const t = w.film_t ?? null;
      const te = w.film_t_end ?? null;
      if (!(t === null || (isNum(t) && t >= 0))) problems.push({ field: 'where.film_t', fix: 'film_t is where on the film this starts, in seconds, or null.' });
      if (!(te === null || (isNum(te) && (t === null || te >= t)))) problems.push({ field: 'where.film_t_end', fix: 'film_t_end is where on the film this ends, in seconds at or after film_t, or null.' });
      where = { section: w.section, film_t: t, film_t_end: te };
    }
  }
  if (problems.length) throw new Refusal(problems, problems.some((p) => p.field === 'lane' && /reserved/.test(p.fix)) ? 403 : 422);
  const post = {
    project: input.project, kind, lane: input.lane, title: input.title.trim(), body: input.body ?? '',
    media, made, detail,
  };
  if (input.supersedes) post.supersedes = input.supersedes;
  if (where) post.where = where;
  // Without a key, a retry of the same content still lands once: the key is the content's hash.
  post.key = input.key ?? `auto:${crypto.createHash('sha256').update(JSON.stringify([post.project, kind, post.title, post.body, media, made, detail, post.supersedes ?? null])).digest('hex').slice(0, 20)}`;
  return post;
}

function needPost(input, post) {
  if (typeof input?.post !== 'string' || !/^p\d+$/.test(input.post)) {
    throw new Refusal({ field: 'post', fix: 'post is the id of a post on the board, e.g. "p12".' }, 422);
  }
  if (!post) throw new Refusal({ field: 'post', fix: `post ${JSON.stringify(input.post)} does not exist.` }, 404);
}

// A question its asker took back is not answered any more.
function needAsked(input, post) {
  needPost(input, post);
  if (post.status === 'withdrawn') throw new Refusal({ field: 'post', fix: `${post.id} was taken back by the one who asked: nobody needs to answer it.` }, 409);
}

// The owner's answer: { post, option } | { post, yes } | { post, text }, optionally with text beside a pick.
export function validateAnswer(input, post) {
  const problems = [];
  needAsked(input, post);
  const d = post.detail || {};
  const has = (k) => input[k] !== undefined && input[k] !== null;
  if (!has('option') && !has('yes') && !has('text') && !has('step')) problems.push({ field: 'answer', fix: 'send one of "option", "yes", "text", or for a recipe "step" with "state".' });
  if (has('step') || has('state')) {
    const steps = post.kind === 'recipe' && Array.isArray(d.steps) ? d.steps : [];
    if (!(Number.isInteger(input.step) && input.step >= 0 && input.step < steps.length)) {
      problems.push({ field: 'step', fix: post.kind === 'recipe' ? `step must be a step index, 0 to ${steps.length - 1}.` : `step answers a recipe; this post is a ${post.kind}.` });
    }
    if (!STEP_STATES.includes(input.state)) problems.push({ field: 'state', fix: 'state must be "done" or "stuck".' });
  }
  if (has('option')) {
    if (post.kind !== 'decision' || !Array.isArray(d.options) || !d.options.some((o) => o.id === input.option)) {
      problems.push({ field: 'option', fix: `option ${JSON.stringify(input.option)} is not one of this post's options.` });
    }
  }
  if (has('yes') && typeof input.yes !== 'boolean') problems.push({ field: 'yes', fix: 'yes must be true or false.' });
  if (has('yes') && post.kind !== 'decision') problems.push({ field: 'yes', fix: 'yes or no answers a decision; this post is a ' + post.kind + '.' });
  if (has('text') && !isStr(input.text)) problems.push({ field: 'text', fix: 'text must be a non-empty string.' });
  if (problems.length) throw new Refusal(problems);
  const out = { post: input.post };
  for (const k of ['option', 'yes', 'text', 'step', 'state']) if (has(k)) out[k] = input[k];
  return out;
}

// The lead relays an answer the owner gave in chat: { post, text, option?, yes?, chat_time }. Authored
// relayed. The owner's verbatim words are always in "text", in every owner voice.
export function validateRelay(input, post) {
  const problems = [];
  needAsked(input, post);
  if ('author' in input) problems.push({ field: 'author', fix: 'remove author: relayed words are always authored "relayed".' });
  if ('words' in input) problems.push({ field: 'words', fix: 'put the owner\'s words in "text": every owner voice keeps its verbatim words there.' });
  if (!isStr(input.text)) problems.push({ field: 'text', fix: 'add the owner\'s chat words, verbatim, as text.' });
  if (!isStr(input.chat_time)) problems.push({ field: 'chat_time', fix: 'add when the owner said it in chat, e.g. "2026-01-31T16:34:00Z".' });
  if (problems.length) throw new Refusal(problems);
  const picked = {};
  if (input.option !== undefined || input.yes !== undefined) {
    const a = validateAnswer({ post: input.post, option: input.option, yes: input.yes }, post);
    if (a.option !== undefined) picked.option = a.option;
    if (a.yes !== undefined) picked.yes = a.yes;
  }
  return { post: input.post, ...picked, text: input.text, chat_time: input.chat_time };
}

export function validateComment(input, post) {
  const problems = [];
  needPost(input, post);
  if (!isStr(input.text)) problems.push({ field: 'text', fix: 'text is missing: what the owner wrote.' });
  const media = input.media ?? null;
  if (media !== null && !(Number.isInteger(media) && media >= 0 && media < post.media.length)) {
    problems.push({ field: 'media', fix: `media must be null or an index 0 to ${post.media.length - 1}.` });
  }
  const t = input.t ?? null;
  const tEnd = input.t_end ?? null;
  if (t !== null && !(isNum(t) && t >= 0)) problems.push({ field: 't', fix: 't must be a time in seconds, 0 or more.' });
  if (tEnd !== null && !(isNum(tEnd) && t !== null && tEnd >= t)) problems.push({ field: 't_end', fix: 't_end must be a time in seconds, not before t.' });
  if (problems.length) throw new Refusal(problems);
  const out = { post: input.post, media, t, t_end: tEnd, text: input.text };
  if (input.source !== undefined) out.source = String(input.source);
  return out;
}
