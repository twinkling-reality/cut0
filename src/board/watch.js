// Phone-First Tap-to-Note Watch Player.
// Plays any sent MP4, delivered phone MP4, or preview MP4.
// Tap the video or big thumb button to pause, resolve the exact shot/clip/source range,
// pick a one-tap chip (Keep shot, Cut / No, Note, Rule), type or dictate, and submit
// directly as a signed owner record with live saved pins on the scrubber.
import { h, fill } from './view.js';
import { frameOf, frameLine, viewsRow } from './frame.js';
import { sheet } from './live.js';

let WP = null;
export const watchOpen = () => !!WP;

const CHIPS = Object.freeze([
  { id: 'keep', label: 'Keep Shot', placeholder: 'Why keep this shot? (optional)' },
  { id: 'cut', label: 'Cut / No', placeholder: 'What should go or change? (optional)' },
  { id: 'note', label: 'Note', placeholder: 'Say or type what you noticed...' },
  { id: 'rule', label: 'Rule', placeholder: 'Write the rule for this film...' },
]);

// The second it is in, as the film's own clock says it, never the one it is nearest to.
function fmtClock(sec) {
  const s = Math.max(0, Math.floor((Number(sec) || 0) + 1e-3));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function fmtExact(sec) {
  const v = Number(sec);
  if (!Number.isFinite(v) || v < 0) return '0:00';
  const m = Math.floor(v / 60);
  const rem = (Math.floor((v - m * 60) * 10 + 1e-6) / 10).toFixed(1).padStart(4, '0');
  return `${m}:${rem}`;
}

function fmtMb(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return null;
  return `${(Number(bytes) / (1024 * 1024)).toFixed(1)} MB`;
}

export async function openWatch({ api, project, title, version = null, closed = () => {} }) {
  closeWatch();
  WP = {
    api, project, title, closed,
    requestedVersion: version,
    el: null, top: null, body: null, video: null,
    sources: [],
    active: null,
    timeline: null,
    duration: 0,
    currentTime: 0,
    playing: false,
    pausedAt: null,
    resolved: null,
    chip: 'note',
    draftText: '',
    pins: [],
    keeps: null, // of a sent film: the shots of it they keep, and the ones it lost
    activePin: null,
    saving: false,
    toast: '',
    err: '',
  };
  const me = WP;
  await sheet('watch');
  if (WP !== me) return;
  const top = h('div', { class: 'wp-top' });
  const body = h('div', { class: 'wp-scroll' });
  const el = h('section', { class: 'wp-view', 'aria-label': 'Watch and Note' }, top, body);
  me.el = el;
  me.top = top;
  me.body = body;
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  addEventListener('resize', drawTop);
  addEventListener('keydown', onKey, true);
  drawAll();
  await loadSources(me);
}

export function closeWatch() {
  if (!WP) return;
  if (WP.video) {
    try { WP.video.pause(); } catch { /* ignore */ }
  }
  removeEventListener('resize', drawTop);
  removeEventListener('keydown', onKey, true);
  WP.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = WP;
  WP = null;
  was.closed();
}

async function loadSources(me) {
  const q = new URLSearchParams({ project: me.project }).toString();
  const [sent, deliver, story] = await Promise.all([
    me.api.read(`/api/board/sent-films?${q}`).catch(() => null),
    me.api.read(`/api/board/deliver?${q}`).catch(() => null),
    me.api.read(`/api/board/story?${q}`).catch(() => null),
  ]);
  if (WP !== me) return;

  const sources = [];
  for (const f of [...(sent?.films ?? [])].reverse()) {
    sources.push({
      id: `sent:${f.name}`,
      kind: 'sent',
      name: f.name,
      label: `${f.name}${f.current ? ' (current)' : ''}`,
      videoUrl: f.video_url || null,
      sizeBytes: f.phone_size_bytes || null,
      told: f.told || null,
      sequence: `sent:${f.name}`,
    });
  }
  if (deliver?.phone?.exists || deliver?.movie?.exists) {
    const isPhone = Boolean(deliver?.phone?.exists);
    sources.push({
      id: 'deliver:film',
      kind: 'deliver',
      name: 'Delivered film',
      label: isPhone ? 'Delivered phone film' : 'Delivered film',
      videoUrl: `/api/board/deliver/file?project=${encodeURIComponent(me.project)}${isPhone ? '&phone=1' : ''}&inline=1`,
      sizeBytes: isPhone ? deliver?.phone?.bytes : deliver?.movie?.bytes,
      told: null,
      sequence: 'film',
    });
  }
  // Any preview MP4 from story parts/versions.
  const seenBranch = new Set();
  for (const part of story?.parts ?? []) {
    for (const v of part.versions ?? []) {
      const url = v?.preview?.url;
      if (!url || !url.startsWith('/') || seenBranch.has(v.branch)) continue;
      seenBranch.add(v.branch);
      sources.push({
        id: `branch:${v.branch}`,
        kind: 'preview',
        name: v.label || v.branch,
        label: `${part.name || 'Part'}: ${v.label || v.branch}`,
        videoUrl: url,
        sizeBytes: null,
        told: null,
        sequence: v.branch,
        branch: v.branch,
      });
    }
  }

  me.sources = sources;
  let pick = null;
  if (me.requestedVersion) {
    pick = sources.find((s) => s.name === me.requestedVersion || s.id === me.requestedVersion || s.id === `sent:${me.requestedVersion}` || s.branch === me.requestedVersion) ?? null;
  }
  if (!pick) pick = sources.find((s) => s.videoUrl) ?? sources[0] ?? null;
  await selectSource(me, pick);
}

async function selectSource(me, src) {
  me.active = src;
  me.timeline = null;
  me.resolved = null;
  me.pausedAt = null;
  me.activePin = null;
  me.pins = [];
  me.keeps = null;
  me.currentTime = 0;
  me.duration = 0;
  try { me.video?.pause(); } catch { /* ignore */ }
  me.video = null;
  me.playing = false;
  me.toast = '';
  me.err = '';

  if (src?.kind === 'sent') {
    const q = new URLSearchParams({ project: me.project, name: src.name }).toString();
    const tl = await me.api.read(`/api/board/sent-films/timeline?${q}`).catch(() => null);
    if (WP !== me || me.active !== src) return;
    me.timeline = tl;
    me.duration = Number(tl?.duration_s) || 0;
    me.pins = Array.isArray(tl?.pins) ? [...tl.pins] : [];
    me.keeps = tl?.keeps ?? null;
  } else if (src?.kind === 'preview' && src.branch) {
    const q = new URLSearchParams({ project: me.project, version: src.branch, limit: '2000' }).toString();
    const sh = await me.api.read(`/api/board/shots?${q}`).catch(() => null);
    if (WP !== me || me.active !== src) return;
    const shots = (sh?.shots ?? []).map((s, i) => ({
      index: i + 1,
      part: s.scene_name || src.name,
      row: String(s.row ?? i + 1),
      media: s.clip_label || s.asset || 'shot',
      asset: s.asset || null,
      src_in_s: Number.isFinite(Number(s.in_s)) ? Number(s.in_s) : null,
      src_out_s: Number.isFinite(Number(s.out_s)) ? Number(s.out_s) : null,
      film_in_s: Number.isFinite(Number(s.movie_in_s)) ? Number(s.movie_in_s) : Number(s.film_in_s) || 0,
      film_out_s: Number.isFinite(Number(s.movie_out_s)) ? Number(s.movie_out_s) : Number(s.film_out_s) || 0,
      note: s.why || '',
    }));
    me.timeline = { shots, duration_s: Number(sh?.duration_s) || (shots.at(-1)?.film_out_s ?? 0) };
    me.duration = me.timeline.duration_s;
  }

  drawAll();
}

function resolveShotLocal(me, tS) {
  const shots = me.timeline?.shots ?? [];
  if (!shots.length) return null;
  const hit = shots.find((s) => tS >= s.film_in_s - 1e-3 && tS < s.film_out_s - 1e-3)
    ?? (tS >= shots.at(-1).film_in_s && tS <= shots.at(-1).film_out_s + 0.1 ? shots.at(-1) : null);
  if (!hit) return null;
  const offset = Math.max(0, tS - hit.film_in_s);
  const srcAt = hit.src_in_s !== null
    ? Math.round(Math.min(hit.src_out_s ?? (hit.src_in_s + offset), hit.src_in_s + offset) * 1000) / 1000
    : null;
  return { ...hit, t_s: Math.round(tS * 1000) / 1000, source_at_s: srcAt };
}

// Neither is rounded up: a moment just before a cut would be the shot after it. The time a note is kept at is to the
// hundredth, and never before the shot it is of.
const msOf = (t) => Math.floor((Number(t) || 0) * 1000 + 1e-3) / 1000;
const keptAt = (t, shot) => Math.max(Math.floor(t * 100 + 1e-6), shot ? Math.ceil(shot.film_in_s * 100 - 1e-6) : 0) / 100;

async function tapToNote(me, explicitTime = null) {
  const tS = explicitTime !== null
    ? Number(explicitTime)
    : Number.isFinite(me.video?.currentTime)
      ? me.video.currentTime
      : me.currentTime;
  if (me.video && !me.video.paused) {
    try { me.video.pause(); } catch { /* ignore */ }
  }
  me.playing = false;
  me.currentTime = Math.max(0, Number.isFinite(tS) ? tS : 0);
  const at = me.pausedAt = msOf(me.currentTime);
  me.toast = '';
  me.err = '';

  // Immediate local lookup from loaded timeline map.
  me.resolved = resolveShotLocal(me, me.pausedAt);
  drawControls();

  // Also query backend timeline/resolve endpoint for authoritative clip/source mapping.
  const src = me.active;
  if (src?.sequence) {
    const q = new URLSearchParams({ project: me.project, sequence: src.sequence, t: String(at) }).toString();
    const res = await me.api.read(`/api/board/resolve?${q}`).catch(() => null);
    // At another place by now, or on another cut: this is not the shot there.
    if (WP !== me || me.pausedAt !== at || me.active !== src) return;
    if (res?.shot) {
      me.resolved = {
        index: me.resolved?.index ?? null,
        part: res.shot.part || res.scene || me.resolved?.part || '',
        row: res.shot.row || res.row || me.resolved?.row || '',
        media: res.shot.media || res.clip || me.resolved?.media || '',
        asset: res.asset || me.resolved?.asset || null,
        src_in_s: res.source_in_s ?? me.resolved?.src_in_s ?? null,
        src_out_s: res.source_out_s ?? me.resolved?.src_out_s ?? null,
        source_at_s: res.source_at_s ?? me.resolved?.source_at_s ?? null,
        film_in_s: res.clip_in_s ?? me.resolved?.film_in_s ?? me.pausedAt,
        film_out_s: res.clip_out_s ?? me.resolved?.film_out_s ?? me.pausedAt,
        note: res.shot.note || me.resolved?.note || '',
        t_s: me.pausedAt,
      };
      drawControls();
    }
  }
}

// That they watch a cut that was sent is kept, as on the Film page (cut.js): no other is put in its place then.
function opened(me) {
  if (me.active?.kind === 'sent') me.api.post('/api/board/film-cut/opened', { project: me.project, name: me.active.name }).catch(() => {});
}

// The range of the clip a shot plays, for cut0 to watch over; null where it has no clip or no range.
const rangeOf = (shot) => (shot?.asset && Number.isFinite(shot.src_in_s) && Number.isFinite(shot.src_out_s) && shot.src_out_s > shot.src_in_s ? { asset: shot.asset, in: shot.src_in_s, out: shot.src_out_s } : null);

async function readKeeps(me) {
  if (me.active?.kind !== 'sent') return;
  const src = me.active;
  const q = new URLSearchParams({ project: me.project, name: src.name }).toString();
  const tl = await me.api.read(`/api/board/sent-films/timeline?${q}`).catch(() => null);
  if (WP !== me || me.active !== src || !tl) return;
  me.keeps = tl.keeps ?? null;
}

async function letGo(me, kept) {
  if (me.saving) return;
  me.saving = true;
  me.err = '';
  me.toast = '';
  drawControls();
  try {
    // Kept by a press, by what they said in the chat, or both: all of it is taken back at once.
    const said = kept.said ?? [];
    await me.api.act([
      ...(said.includes(kept.id) ? [] : [{ op: 'keep', project: me.project, let_go: kept.id }]),
      ...(said.length ? [{ op: 'precedent', project: me.project, kind: 'reversal', scope: 'item', supersedes: said, text: 'Not kept any more.' }] : []),
    ]);
    await readKeeps(me);
    if (WP !== me) return;
    me.toast = 'Not kept any more: a later cut may drop it.';
  } catch (e) {
    if (WP !== me) return;
    me.err = e?.line || 'Nothing was changed.';
  }
  me.saving = false;
  drawLost(me);
  drawControls();
}

// Keeping a shot is two records: their words, and the range of the clip that every later cut is checked for.
async function saveKeep(me, op, shot, words) {
  const range = rangeOf(shot);
  const watchOver = range ? { op: 'keep', project: me.project, ...range, ...(words ? { text: words } : {}) } : null;
  if (!watchOver) return { res: await me.api.act([op]), said: 'Saved your words. cut0 cannot watch over this shot: its clip is not in cut0.' };
  try {
    return { res: await me.api.act([op, watchOver]), said: 'Kept. You are told if a later cut loses it.' };
  } catch (e) {
    const about = (e?.problems ?? []).filter((p) => ['asset', 'in', 'out'].includes(p.field));
    if (!about.length) throw e;
    return { res: await me.api.act([op]), said: about.some((p) => /kept already/.test(p.fix)) ? 'Saved. This shot was kept already.' : `Saved your words, but cut0 cannot watch over this shot. ${e.line ?? ''}`.trim() };
  }
}

async function submitWatchNote(me, chipOverride = null) {
  if (me.saving || !me.active) return;
  const chip = chipOverride || me.chip;
  const src = me.active;
  const t = me.pausedAt ?? msOf(me.video?.currentTime ?? me.currentTime);
  const shot = me.resolved ?? resolveShotLocal(me, t);
  const box = me.el?.querySelector('[data-testid=watch-note-input]');
  const rawText = (box?.value ?? me.draftText).trim();
  const shotSummary = shot
    ? [shot.part, shot.row ? `row ${shot.row}` : null, shot.media].filter(Boolean).join(' ')
    : `${me.active.name} at ${fmtClock(t)}`;
  const text = rawText
    || (chip === 'keep' ? `Keep shot: ${shotSummary} at ${fmtClock(t)}`
      : chip === 'cut' ? `Cut / no: ${shotSummary} at ${fmtClock(t)}`
        : chip === 'rule' ? `Rule from ${fmtClock(t)}: ${shotSummary}`
          : `Note at ${fmtClock(t)}: ${shotSummary}`);

  const seqKey = me.active.name || me.active.sequence || 'film';
  const origin = `watch:${seqKey}:${keptAt(t, shot).toFixed(2)}`;
  const optionLabel = shot
    ? [shot.part, shot.row ? `row ${shot.row}` : null, shot.media, shot.src_in_s !== null && shot.src_out_s !== null ? `${shot.src_in_s.toFixed(1)}-${shot.src_out_s.toFixed(1)}s` : null].filter(Boolean).join(' · ').slice(0, 280)
    : `${seqKey} at ${fmtClock(t)}`;
  let op;
  if (chip === 'note' && me.active.sequence) {
    op = { op: 'note', project: me.project, sequence: me.active.sequence, t, text };
  } else if (chip === 'keep') {
    op = {
      op: 'precedent',
      project: me.project,
      kind: 'pick',
      scope: 'item',
      pick: optionLabel,
      text,
      origin,
    };
  } else if (chip === 'cut') {
    op = {
      op: 'precedent',
      project: me.project,
      kind: 'rejection',
      scope: 'item',
      rejected: [{ option: optionLabel, reason: text }],
      text,
      origin,
    };
  } else if (chip === 'rule') {
    op = {
      op: 'precedent',
      project: me.project,
      kind: 'rule',
      scope: 'rule',
      text,
      origin,
    };
  } else {
    op = {
      op: 'precedent',
      project: me.project,
      kind: 'note',
      scope: 'item',
      text,
      origin,
    };
  }

  me.saving = true;
  me.err = '';
  me.toast = '';
  drawControls();
  try {
    const kept = chip === 'keep' ? await saveKeep(me, op, shot, rawText) : null;
    const res = kept ? kept.res : await me.api.act([op]);
    if (kept) await readKeeps(me);
    if (WP !== me) return;
    const savedPin = {
      id: res?.id || `pin-${Date.now()}`,
      kind: chip === 'keep' ? 'pick' : chip === 'cut' ? 'rejection' : chip,
      t,
      clock: fmtClock(t),
      text,
      resolution: shot,
    };
    if (me.active === src) {
      me.pins = [...me.pins, savedPin].sort((a, b) => a.t - b.t);
      me.activePin = savedPin;
    }
    // Said, so the field is empty for the next one; what was typed in it meanwhile stays.
    if (!box || box.value.trim() === rawText) { me.draftText = ''; if (box) box.value = ''; }
    me.saving = false;
    me.toast = kept ? kept.said : `Saved ${CHIPS.find((c) => c.id === chip)?.label ?? 'note'} at ${fmtClock(t)}`;
    drawControls();
  } catch (e) {
    if (WP !== me) return;
    me.saving = false;
    me.err = e?.line || 'Could not save note.';
    drawControls();
  }
}

function seekTo(me, tS) {
  const dur = Math.max(me.duration || 0, Number.isFinite(me.video?.duration) ? me.video.duration : 0);
  const clamped = Math.max(0, dur > 0 ? Math.min(dur, tS) : tS);
  me.currentTime = clamped;
  if (me.video && Number.isFinite(clamped)) {
    try { me.video.currentTime = clamped; } catch { /* ignore */ }
  }
  drawScrubberOnly(me);
}

function drawTop() {
  if (!WP?.top) return;
  const fr = frameOf(innerWidth, innerHeight);
  frameLine(WP.top, fr, [h('span', { class: 'frame-title', text: WP.title || WP.project })], viewsRow('film', true));
}

function drawScrubberOnly(me) {
  if (!me?.el) return;
  const dur = Math.max(me.duration || 0, Number.isFinite(me.video?.duration) ? me.video.duration : 0, 1);
  const pct = Math.max(0, Math.min(100, (me.currentTime / dur) * 100));
  const fillEl = me.el.querySelector('.wp-scrub-fill');
  if (fillEl) fillEl.style.width = `${pct}%`;
  const clockEl = me.el.querySelector('.wp-time');
  if (clockEl) clockEl.textContent = `${fmtClock(me.currentTime)} / ${fmtClock(dur)}`;
  const thumbBtn = me.el.querySelector('.wp-thumb-btn');
  if (thumbBtn) thumbBtn.textContent = `Tap to note at ${fmtClock(me.currentTime)}`;
}

function renderScrubber(me) {
  const dur = Math.max(me.duration || 0, Number.isFinite(me.video?.duration) ? me.video.duration : 0, 1);
  const pct = Math.max(0, Math.min(100, (me.currentTime / dur) * 100));
  const barFill = h('div', { class: 'wp-scrub-fill' });
  barFill.style.width = `${pct}%`;

  const pinEls = me.pins.map((pin) => {
    const leftPct = Math.max(0, Math.min(100, (pin.t / dur) * 100));
    const btn = h('button', {
      class: `wp-pin wp-pin-${pin.kind || 'note'}${me.activePin?.id === pin.id ? ' active' : ''}`,
      type: 'button',
      'data-pin-id': pin.id,
      'data-pin-t': String(pin.t),
      title: `${pin.clock}: ${pin.text}`,
      'aria-label': `Saved ${pin.kind} at ${pin.clock}`,
      onclick: (ev) => {
        ev.stopPropagation();
        me.activePin = pin;
        seekTo(me, pin.t);
        tapToNote(me, pin.t);
      },
    });
    btn.style.left = `${leftPct}%`;
    return btn;
  });

  const track = h('div', {
    class: 'wp-scrubber',
    'data-testid': 'watch-scrubber',
    onclick: (ev) => {
      // The line that stands: drawn again, this one takes what the new one does (view.js fill).
      const rect = ev.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      seekTo(me, ratio * dur);
      tapToNote(me, ratio * dur);
    },
  },
    h('div', { class: 'wp-scrub-track' }, barFill),
    ...pinEls,
  );

  return h('div', { class: 'wp-scrub-wrap' },
    track,
    h('div', { class: 'wp-scrub-meta' },
      h('span', { class: 'wp-time', text: `${fmtClock(me.currentTime)} / ${fmtClock(dur)}` }),
      h('span', { class: 'wp-pin-count', 'data-testid': 'watch-pin-count', text: `${me.pins.length} saved pin${me.pins.length === 1 ? '' : 's'}` }),
    ),
  );
}

function renderNoteComposer(me) {
  const t = me.pausedAt ?? me.currentTime;
  const shot = me.resolved;
  const chipInfo = CHIPS.find((c) => c.id === me.chip) ?? CHIPS[2];

  const kept = shot?.index ? me.keeps?.kept.find((k) => k.shot === shot.index) : null;
  const shotCard = shot
    ? h('div', { class: 'wp-shot-pill', 'data-testid': 'resolved-shot' },
        kept ? h('span', { class: 'wp-kept', 'data-testid': 'shot-kept' },
          h('span', { text: 'You keep this shot' }),
          h('button', { class: 'wp-letgo', type: 'button', 'data-let-go': kept.id, text: 'Stop Keeping It', disabled: me.saving, onclick: () => letGo(me, kept) })) : null,
        h('strong', { text: [shot.part, shot.row ? `Row ${shot.row}` : null, fmtExact(t)].filter(Boolean).join(' · ') }),
        h('span', { class: 'wp-shot-sub', text: [
          shot.media,
          shot.src_in_s !== null && shot.src_out_s !== null ? `source ${shot.src_in_s.toFixed(1)}s to ${shot.src_out_s.toFixed(1)}s` : null,
          shot.note || null,
        ].filter(Boolean).join(' · ') }),
      )
    : h('div', { class: 'wp-shot-pill', 'data-testid': 'resolved-shot' },
        h('strong', { text: `${me.active?.name || 'Film'} · ${fmtExact(t)}` }),
        h('span', { class: 'wp-shot-sub', text: 'Tap Save or a quick chip to pin this timestamp.' }),
      );

  const chipRow = h('div', { class: 'wp-chips', role: 'group', 'aria-label': 'Note type' },
    ...CHIPS.map((c) => h('button', {
      class: `wp-chip${me.chip === c.id ? ' on' : ''}`,
      type: 'button',
      'data-chip': c.id,
      text: c.label,
      onclick: () => {
        me.chip = c.id;
        drawControls();
      },
    })),
  );

  const box = h('textarea', {
    class: 'wp-textarea',
    rows: '2',
    'data-testid': 'watch-note-input',
    placeholder: chipInfo.placeholder,
    'aria-label': 'Note or rule text',
    oninput: (ev) => { me.draftText = ev.target.value; },
  });
  box.value = me.draftText;

  const saveBtn = h('button', {
    class: 'wp-btn wp-btn-primary',
    type: 'button',
    'data-testid': 'watch-save-btn',
    disabled: me.saving,
    text: me.saving ? 'Saving...' : `Save ${chipInfo.label}`,
    onclick: () => submitWatchNote(me),
  });

  return h('section', { class: 'wp-composer', 'data-testid': 'watch-composer' },
    shotCard,
    chipRow,
    box,
    h('div', { class: 'wp-composer-actions' },
      saveBtn,
      me.toast ? h('span', { class: 'wp-toast', 'data-testid': 'watch-toast', text: me.toast }) : null,
      me.err ? h('span', { class: 'wp-err', text: me.err }) : null,
    ),
  );
}

function renderPinsList(me) {
  if (!me.pins.length) return h('p', { class: 'wp-empty', text: 'Tap the video or the big button below to drop a timestamped note.' });
  return h('div', { class: 'wp-pins-list', 'data-testid': 'watch-pins-list' },
    ...me.pins.map((pin) => h('button', {
      class: `wp-pin-row${me.activePin?.id === pin.id ? ' active' : ''}`,
      type: 'button',
      onclick: () => {
        me.activePin = pin;
        seekTo(me, pin.t);
        tapToNote(me, pin.t);
      },
    },
      h('span', { class: `wp-pin-tag wp-pin-${pin.kind || 'note'}`, text: pin.clock }),
      h('span', { class: 'wp-pin-kind', text: pin.kind }),
      h('span', { class: 'wp-pin-text', text: pin.text }),
    )),
  );
}

function drawControls() {
  const me = WP;
  if (!me?.el) return;
  const host = me.el.querySelector('.wp-controls-host');
  if (!host) return drawAll();
  const thumbBtn = h('button', {
    class: 'wp-thumb-btn',
    type: 'button',
    'data-testid': 'tap-to-note-btn',
    text: `Tap to note at ${fmtClock(me.currentTime)}`,
    onclick: () => tapToNote(me),
  });
  const playToggle = h('button', {
    class: 'wp-btn',
    type: 'button',
    'data-testid': 'watch-play-btn',
    text: me.playing ? 'Pause' : 'Play',
    onclick: () => {
      // Its movie is on its way: it plays once it is there, unless pressed again.
      if (!me.video) { if (!me.active?.videoUrl) return; me.playing = !me.playing; } else if (me.video.paused) {
        me.video.play().catch(() => {});
        me.playing = true;
      } else {
        me.video.pause();
        me.playing = false;
      }
      drawControls();
    },
  });
  fill(host, [
    renderScrubber(me),
    h('div', { class: 'wp-thumb-row' }, playToggle, thumbBtn),
    renderNoteComposer(me),
    h('section', { class: 'wp-pins-panel' },
      h('h3', { class: 'wp-h3', text: 'Saved pins on this cut' }),
      renderPinsList(me),
    ),
  ]);
}

// What this cut lost of what they keep: said before the film, each with the way to let it go.
function renderLost(me) {
  const lost = me.keeps?.lost ?? [];
  if (!lost.length) return h('div', { class: 'wp-lost-none', hidden: true });
  return h('section', { class: 'wp-lost', 'data-testid': 'watch-lost' },
    h('strong', { text: lost.length === 1 ? 'This cut loses a shot you keep' : `This cut loses ${lost.length} shots you keep` }),
    ...lost.map((x) => h('div', { class: 'wp-lost-row' },
      h('span', { text: [
        x.was ? `Shot ${x.was.shot} in ${x.was.part}, from ${x.was.clock} in ${x.was.film}` : 'A shot of another cut',
        x.state === 'gone' ? 'gone' : `${x.lost_s.toFixed(1)} s shorter`,
        x.text ? `"${x.text}"` : null,
      ].filter(Boolean).join(' · ') }),
      h('button', { class: 'wp-letgo', type: 'button', 'data-let-go': x.id, text: 'Stop Keeping It', disabled: me.saving, onclick: () => letGo(me, x) }))),
  );
}

function drawLost(me) {
  me.el?.querySelector('.wp-lost, .wp-lost-none')?.replaceWith(renderLost(me));
}

function drawAll() {
  const me = WP;
  if (!me?.el) return;
  drawTop();

  if (!me.sources.length) {
    fill(me.body, [h('div', { class: 'wp-wrap' },
      h('p', { class: 'wp-empty', text: 'No sent cuts or preview videos found for this film yet.' }),
    )]);
    return;
  }

  const picker = h('select', {
    class: 'wp-select',
    'aria-label': 'Cut to watch',
    onchange: (ev) => {
      const next = me.sources.find((s) => s.id === ev.target.value);
      if (next) selectSource(me, next);
    },
  }, ...me.sources.map((s) => h('option', { value: s.id, text: s.label, selected: s.id === me.active?.id })));

  const sizeMb = fmtMb(me.active?.sizeBytes);
  const headBar = h('div', { class: 'wp-head' },
    picker,
    sizeMb ? h('span', { class: 'wp-pill', text: sizeMb }) : null,
  );

  let stage;
  if (me.active?.videoUrl) {
    stage = h('div', { class: 'wp-stage' }, h('video', {
      class: 'wp-video',
      src: me.active.videoUrl,
      playsinline: '',
      preload: 'metadata',
      'data-testid': 'watch-video',
      onclick: () => tapToNote(me),
      onloadedmetadata: (ev) => {
        if (Number.isFinite(ev.target.duration) && ev.target.duration > 0) {
          me.duration = Math.max(me.duration, ev.target.duration);
          drawControls();
        }
      },
      ontimeupdate: (ev) => {
        me.currentTime = ev.target.currentTime;
        drawScrubberOnly(me);
      },
      onplay: () => { me.playing = true; opened(me); drawControls(); },
      onpause: (ev) => { if (ev.target !== me.video) return; me.playing = false; drawControls(); },
    }), h('span', { class: 'wp-stage-hint', text: 'Tap video to pause and note' }));
  } else {
    stage = h('div', { class: 'wp-stage wp-stage-empty', onclick: () => tapToNote(me) },
      h('p', { class: 'wp-empty', text: 'No MP4 file attached to this version yet. Tap the timeline or button below to pin a note.' }),
    );
  }

  const controlsHost = h('div', { class: 'wp-controls-host' });
  fill(me.body, [
    h('div', { class: 'wp-wrap' },
      headBar,
      me.active?.told ? h('p', { class: 'wp-told', text: me.active.told }) : null,
      renderLost(me),
      stage,
      controlsHost,
    ),
  ]);
  // The one that stands on the page, which another cut's movie is put in too.
  me.video = me.body.querySelector('.wp-video');
  if (me.playing) me.video?.play().catch(() => {});
  drawControls();
}

function onKey(ev) {
  if (!WP) return;
  if (ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLInputElement) {
    if (ev.key === 'Escape') { ev.target.blur(); }
    return;
  }
  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    closeWatch();
  } else if (ev.key === ' ') {
    ev.preventDefault();
    if (WP.video) {
      if (WP.video.paused) WP.video.play().catch(() => {});
      else tapToNote(WP);
    }
  }
}
