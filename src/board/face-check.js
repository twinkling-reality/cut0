// 20-card "Real stranger or one of us?" local eye-check screen.
// Wired to GET /api/board/faces/precision-sample and signed owner op `face_precision`.
import { h, fill } from './view.js';
import { frameOf, frameLine, viewsRow } from './frame.js';
import { sheet } from './live.js';

let FC = null;
export const faceCheckOpen = () => !!FC;

export function computeLocalPrecision(verdicts) {
  let tp = 0;
  let gm = 0;
  let ff = 0;
  for (const v of verdicts) {
    if (v.verdict === 'stranger') tp++;
    else if (v.verdict === 'group_member') gm++;
    else if (v.verdict === 'false_face') ff++;
  }
  const reviewed = tp + gm + ff;
  const precision = reviewed > 0 ? Math.round((tp / reviewed) * 1000) / 1000 : null;
  const recommend = reviewed >= 10 && precision !== null && precision >= 0.85;
  return { reviewed, tp, gm, ff, precision, recommend };
}

export async function openFaceCheck({ api, project, title, closed = () => {} }) {
  closeFaceCheck();
  FC = {
    api, project, title, closed,
    el: null, top: null, body: null,
    data: null, idx: 0, verdicts: new Map(), stills: new Map(),
    saving: false, saved: null, err: '',
  };
  const me = FC;
  await sheet('face-check');
  if (FC !== me) return;
  const top = h('div', { class: 'fc-top' });
  const body = h('div', { class: 'fc-scroll' });
  const el = h('section', { class: 'fc-view', 'aria-label': 'Face precision check' }, top, body);
  me.el = el;
  me.top = top;
  me.body = body;
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  addEventListener('resize', draw);
  addEventListener('keydown', onKey, true);
  draw();
  await loadSamples(me);
}

export function closeFaceCheck() {
  if (!FC) return;
  removeEventListener('resize', draw);
  removeEventListener('keydown', onKey, true);
  FC.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = FC;
  FC = null;
  was.closed();
}

async function loadSamples(me) {
  const q = new URLSearchParams({ project: me.project, limit: '20' }).toString();
  try {
    const data = await me.api.read(`/api/board/faces/precision-sample?${q}`);
    if (FC !== me) return;
    me.data = data;
    me.saved = data?.measured_precision ?? null;
    draw();
    // Ask stills for samples that carry sample_still requests.
    const asks = (data?.samples ?? []).filter((s) => s.sample_still).map((s) => s.sample_still);
    if (asks.length) {
      const got = await me.api.post('/api/board/stills', { stills: asks.slice(0, 24) }).catch(() => null);
      if (FC !== me) return;
      const urls = got?.stills ?? [];
      let k = 0;
      for (const s of data.samples) {
        if (!s.sample_still) continue;
        const u = urls[k++];
        if (u?.url) me.stills.set(s.id, u.url);
      }
      draw();
    }
  } catch (e) {
    if (FC !== me) return;
    me.err = e?.line || 'Could not load face samples.';
    draw();
  }
}

function recordVote(me, verdict) {
  const samples = me.data?.samples ?? [];
  const cur = samples[me.idx];
  if (!cur) return;
  me.verdicts.set(cur.id, { id: cur.id, person: cur.person, asset: cur.asset, t_s: cur.t_s, verdict });
  if (me.idx < samples.length - 1) me.idx += 1;
  draw();
}

async function savePrecision(me) {
  const list = [...me.verdicts.values()];
  if (!list.length || me.saving) return;
  me.saving = true;
  me.err = '';
  draw();
  try {
    await me.api.act([{ op: 'face_precision', project: me.project, verdicts: list }]);
    if (FC !== me) return;
    me.saving = false;
    await loadSamples(me);
  } catch (e) {
    if (FC !== me) return;
    me.saving = false;
    me.err = e?.line || 'Could not save face precision.';
    draw();
  }
}

function draw() {
  const me = FC;
  if (!me?.el) return;
  const fr = frameOf(innerWidth, innerHeight);
  frameLine(me.top, fr, [h('span', { class: 'frame-title', text: me.title || me.project })], viewsRow('settings', true));

  const kids = [
    h('div', { class: 'fc-head' },
      h('h2', { class: 'fc-h2', text: 'Real stranger or one of us?' }),
      h('button', { class: 'fc-btn', type: 'button', text: 'Back', onclick: closeFaceCheck }),
    ),
    h('p', { class: 'fc-sub', text: 'Check up to 20 outside-group face hits on this Mac. cut0 hides outside_group_face counts until measured precision is saved.' }),
  ];

  if (me.saved) {
    kids.push(h('div', { class: `fc-banner${me.saved.recommend_rule ? ' ok' : ''}`, 'data-testid': 'saved-precision' },
      h('strong', { text: me.saved.line || `Measured precision: ${Math.round((me.saved.precision ?? 0) * 100)}%` }),
      h('span', { class: 'fc-meta', text: `${me.saved.true_positives} strangers, ${me.saved.false_group_member} group members, ${me.saved.false_face} not a face` }),
    ));
  }

  if (me.err) kids.push(h('p', { class: 'fc-err', text: me.err }));

  const samples = me.data?.samples ?? [];
  if (!me.data) {
    kids.push(h('p', { class: 'fc-sub', text: 'Loading face samples...' }));
  } else if (!me.data.enabled) {
    kids.push(h('p', { class: 'fc-sub', text: me.data.line || 'Find Faces is off for this film.' }));
  } else if (!samples.length) {
    kids.push(h('p', { class: 'fc-sub', text: 'No unlabelled passing face samples found.' }));
  } else {
    const cur = samples[me.idx] ?? samples[0];
    const picked = me.verdicts.get(cur.id)?.verdict ?? null;
    const stillUrl = me.stills.get(cur.id);
    const live = computeLocalPrecision([...me.verdicts.values()]);

    const frameKids = [];
    if (stillUrl) {
      frameKids.push(h('img', { class: 'fc-img', src: stillUrl, alt: 'Sample face frame' }));
    } else {
      frameKids.push(h('div', { class: 'fc-placeholder', text: `${cur.person} at ${cur.t_s}s` }));
    }
    if (Array.isArray(cur.box) && cur.box.length === 4) {
      const boxEl = h('div', { class: 'fc-box' });
      boxEl.style.left = `${cur.box[0] * 100}%`;
      boxEl.style.top = `${cur.box[1] * 100}%`;
      boxEl.style.width = `${cur.box[2] * 100}%`;
      boxEl.style.height = `${cur.box[3] * 100}%`;
      frameKids.push(boxEl);
    }

    kids.push(h('article', { class: 'fc-card', 'data-testid': 'face-sample-card', 'data-sample-id': cur.id },
      h('div', { class: 'fc-card-head' },
        h('strong', { text: `Card ${me.idx + 1} of ${samples.length}` }),
        h('span', { class: 'fc-meta', text: `${cur.person} · ${cur.t_s}s · ${cur.clip_count} clip${cur.clip_count === 1 ? '' : 's'}` }),
      ),
      h('div', { class: 'fc-frame' }, ...frameKids),
      h('div', { class: 'fc-votes' },
        h('button', { class: `fc-btn fc-vote${picked === 'stranger' ? ' on' : ''}`, type: 'button', 'data-vote': 'stranger', text: '1 · Real stranger', onclick: () => recordVote(me, 'stranger') }),
        h('button', { class: `fc-btn fc-vote${picked === 'group_member' ? ' on' : ''}`, type: 'button', 'data-vote': 'group_member', text: '2 · One of us', onclick: () => recordVote(me, 'group_member') }),
        h('button', { class: `fc-btn fc-vote${picked === 'false_face' ? ' on' : ''}`, type: 'button', 'data-vote': 'false_face', text: '3 · Not a face', onclick: () => recordVote(me, 'false_face') }),
      ),
      h('div', { class: 'fc-nav' },
        h('button', { class: 'fc-btn', type: 'button', disabled: me.idx <= 0, text: 'Previous', onclick: () => { me.idx = Math.max(0, me.idx - 1); draw(); } }),
        h('span', { class: 'fc-meta', 'data-testid': 'face-live-score', text: live.reviewed ? `Reviewed ${live.reviewed}/${samples.length} · ${Math.round(live.precision * 100)}% strangers` : `0/${samples.length} reviewed` }),
        h('button', { class: 'fc-btn', type: 'button', disabled: me.idx >= samples.length - 1, text: 'Next', onclick: () => { me.idx = Math.min(samples.length - 1, me.idx + 1); draw(); } }),
      ),
      live.reviewed > 0 ? h('button', {
        class: 'fc-btn fc-btn-primary',
        type: 'button',
        'data-testid': 'save-face-precision',
        disabled: me.saving,
        text: me.saving ? 'Saving precision...' : `Save measured precision (${live.reviewed} checked)`,
        onclick: () => savePrecision(me),
      }) : null,
    ));
  }

  fill(me.body, [h('div', { class: 'fc-wrap' }, ...kids)]);
}

function onKey(ev) {
  if (!FC) return;
  if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeFaceCheck(); }
  else if (ev.key === '1') { ev.preventDefault(); recordVote(FC, 'stranger'); }
  else if (ev.key === '2') { ev.preventDefault(); recordVote(FC, 'group_member'); }
  else if (ev.key === '3') { ev.preventDefault(); recordVote(FC, 'false_face'); }
}
