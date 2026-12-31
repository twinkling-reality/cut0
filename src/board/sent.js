// Sent Cuts & Declared-Change Diff view.
// Backed by /api/board/sent-films and /api/board/sent-compare.
// Works cleanly on desktop (1280x800) and phone (390x844).
import { h, fill } from './view.js';
import { frameOf, frameLine, viewsRow } from './frame.js';
import { sheet } from './live.js';
import { notRead, readingLines } from './waiting.js';

let SN = null;
export const sentOpen = () => !!SN;

function fmtBytes(n) {
  if (!Number.isFinite(Number(n)) || Number(n) <= 0) return null;
  const mb = Number(n) / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(Number(n) / 1024)} KB`;
}

function fmtDuration(s) {
  if (!Number.isFinite(Number(s)) || Number(s) <= 0) return null;
  const sec = Math.round(Number(s));
  const m = Math.floor(sec / 60);
  return `${m}:${String(sec % 60).padStart(2, '0')}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export async function openSent({ api, project, title, onWatch = null, closed = () => {} }) {
  closeSent();
  SN = {
    api, project, title, onWatch, closed,
    el: null, top: null, body: null,
    ledger: null, selected: null, prev: null, cur: null,
    diff: null, diffLoading: false, err: '', unread: '',
  };
  const me = SN;
  await sheet('sent');
  if (SN !== me) return;
  const top = h('div', { class: 'sn-top' });
  const body = h('div', { class: 'sn-scroll' });
  const el = h('section', { class: 'sn-view', 'aria-label': 'Sent cuts' }, top, body);
  me.el = el;
  me.top = top;
  me.body = body;
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  addEventListener('resize', draw);
  addEventListener('keydown', onKey, true);
  draw();
  await loadLedger(me);
}

export function closeSent() {
  if (!SN) return;
  removeEventListener('resize', draw);
  removeEventListener('keydown', onKey, true);
  SN.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = SN;
  SN = null;
  was.closed();
}

async function loadLedger(me) {
  const q = new URLSearchParams({ project: me.project }).toString();
  try {
    const ledger = await me.api.read(`/api/board/sent-films?${q}`);
    if (SN !== me) return;
    Object.assign(me, { ledger, unread: '' });
    const films = ledger?.films ?? [];
    const curFilm = films.find((f) => f.current) ?? films.at(-1) ?? null;
    me.selected = curFilm?.name ?? null;
    if (curFilm) {
      me.cur = curFilm.name;
      me.prev = curFilm.parent || (films.length >= 2 ? films[films.length - 2].name : null);
    }
    draw();
    if (me.prev && me.cur) await loadDiff(me, me.prev, me.cur);
  } catch (e) {
    if (SN !== me) return;
    me.unread = e?.line || 'The sent cuts could not be read.';
    draw();
  }
}

async function loadDiff(me, prev, cur) {
  if (!prev || !cur) {
    me.diff = null;
    draw();
    return;
  }
  me.prev = prev;
  me.cur = cur;
  me.diffLoading = true;
  me.err = '';
  draw();
  const q = new URLSearchParams({ project: me.project, prev, cur }).toString();
  try {
    const diff = await me.api.read(`/api/board/sent-compare?${q}`);
    if (SN !== me || me.prev !== prev || me.cur !== cur) return;
    me.diff = diff;
    me.diffLoading = false;
    draw();
  } catch (e) {
    if (SN !== me || me.prev !== prev || me.cur !== cur) return;
    me.diff = null;
    me.diffLoading = false;
    me.err = e?.line || 'Those cuts could not be compared.';
    draw();
  }
}

function renderDiffPanel(me, films) {
  if (!films.length) return h('section', { class: 'sn-panel' }, h('p', { class: 'sn-muted', text: 'Send a cut to see diffs here.' }));
  const names = films.map((f) => f.name);
  const prevSelect = h('select', {
    class: 'sn-select',
    'aria-label': 'Previous sent cut',
    onchange: (ev) => loadDiff(me, ev.target.value, me.cur),
  }, ...names.map((n) => h('option', { value: n, text: n, selected: n === me.prev })));
  const curOptions = [...names, 'working'];
  const curSelect = h('select', {
    class: 'sn-select',
    'aria-label': 'Compared cut',
    onchange: (ev) => loadDiff(me, me.prev, ev.target.value),
  }, ...curOptions.map((n) => h('option', { value: n, text: n === 'working' ? 'Working cut' : n, selected: n === me.cur })));

  const kids = [
    h('div', { class: 'sn-panel-head' },
      h('h2', { class: 'sn-h2', text: 'Declared-change diff' }),
      h('div', { class: 'sn-compare-pick' },
        prevSelect,
        h('span', { class: 'sn-arrow', text: '->' }),
        curSelect,
      ),
    ),
  ];

  if (me.diffLoading) {
    kids.push(readingLines());
  } else if (me.err) {
    kids.push(notRead(me.err, () => loadDiff(me, me.prev, me.cur)));
  } else if (!me.diff) {
    kids.push(h('p', { class: 'sn-muted', text: 'Pick two cuts to compare shots and credits photos.' }));
  } else {
    const d = me.diff;
    const undeclaredCount = d.undeclared_changes?.length ?? d.counts?.undeclared ?? 0;
    const ok = d.declared_ok !== false && undeclaredCount === 0;
    kids.push(
      h('div', { class: `sn-status-banner${ok ? ' ok' : ' warn'}`, 'data-testid': 'declared-status' },
        h('strong', { text: ok ? 'Declared changes match' : `${undeclaredCount} undeclared change${undeclaredCount === 1 ? '' : 's'} found` }),
        d.line ? h('span', { class: 'sn-banner-line', text: d.line }) : null,
      ),
    );

    const c = d.counts || {};
    kids.push(h('div', { class: 'sn-stats' },
      h('span', { class: 'sn-stat', text: `${c.shot_changes ?? 0} shot changes` }),
      h('span', { class: 'sn-stat', text: `${c.credits_photo_changes ?? 0} credits photo changes` }),
      d.measurements_diff?.repeats ? h('span', { class: 'sn-stat', text: `${d.measurements_diff.repeats.counts?.new ?? 0} new repeats` }) : null,
    ));

    const undeclaredSet = new Set((d.undeclared_changes ?? []).map((u) => `${u.part ?? ''}:${u.row ?? u.slot ?? ''}:${u.change ?? ''}`));
    const shotChanges = d.shot_changes ?? [];
    if (shotChanges.length) {
      kids.push(h('h3', { class: 'sn-h3', text: 'Shot Changes' }));
      kids.push(h('div', { class: 'sn-change-list' }, ...shotChanges.map((sc) => {
        const isUndec = undeclaredSet.has(`${sc.part ?? ''}:${sc.row ?? ''}:${sc.change ?? ''}`);
        return h('div', { class: `sn-change-row${isUndec ? ' undeclared' : ''}`, 'data-change': sc.change || 'changed' },
          h('div', { class: 'sn-change-top' },
            h('span', { class: `sn-tag sn-tag-${sc.change || 'adjusted'}`, text: sc.change || 'changed' }),
            h('strong', { text: [sc.part, sc.row ? `Row ${sc.row}` : null, sc.clock].filter(Boolean).join(' · ') }),
            isUndec ? h('span', { class: 'sn-undec-pill', text: 'Undeclared' }) : null,
          ),
          sc.note || sc.media ? h('p', { class: 'sn-change-note', text: [sc.media, sc.note].filter(Boolean).join(' · ') }) : null,
        );
      })));
    } else {
      kids.push(h('p', { class: 'sn-muted', text: 'No shot differences between these two cuts.' }));
    }

    const photoChanges = d.credits_photo_changes ?? [];
    if (photoChanges.length) {
      kids.push(h('h3', { class: 'sn-h3', text: 'Credits photo changes' }));
      kids.push(h('div', { class: 'sn-change-list' }, ...photoChanges.map((pc) => h('div', { class: 'sn-change-row' },
        h('div', { class: 'sn-change-top' },
          h('span', { class: 'sn-tag sn-tag-photo', text: `Slot ${pc.slot}` }),
          h('span', { class: 'sn-change-note', text: `${pc.before || 'none'} -> ${pc.after || 'none'}` }),
        ),
      ))));
    }
  }

  return h('section', { class: 'sn-panel', 'data-testid': 'sent-diff-panel' }, ...kids);
}

function draw() {
  if (!SN?.el) return;
  const fr = frameOf(innerWidth, innerHeight);
  frameLine(SN.top, fr, [h('span', { class: 'frame-title', text: SN.title || SN.project })], viewsRow('film', true));
  const films = [...(SN.ledger?.films ?? [])].reverse();

  const timelineKids = [
    h('div', { class: 'sn-panel-head' },
      h('h2', { class: 'sn-h2', text: SN.ledger ? `Sent cuts (${films.length})` : 'Sent cuts' }),
      SN.ledger?.current ? h('span', { class: 'sn-pill', text: `Current: ${SN.ledger.current}` }) : null,
    ),
  ];

  if (!SN.ledger) {
    timelineKids.push(SN.unread ? notRead(SN.unread, () => loadLedger(SN)) : readingLines());
  } else if (!films.length) {
    timelineKids.push(h('p', { class: 'sn-muted', text: 'No sent cuts recorded for this film yet.' }));
  } else {
    for (const f of films) {
      const sizeStr = fmtBytes(f.phone_size_bytes);
      const durStr = fmtDuration(f.total_duration_s);
      const under30 = !f.phone_size_bytes || f.phone_size_bytes < 30 * 1024 * 1024;
      const active = SN.selected === f.name;
      timelineKids.push(h('article', {
        class: `sn-card${active ? ' active' : ''}`,
        'data-sent-name': f.name,
        onclick: () => {
          SN.selected = f.name;
          if (f.parent) loadDiff(SN, f.parent, f.name);
          else draw();
        },
      },
        h('div', { class: 'sn-card-head' },
          h('div', { class: 'sn-card-title' },
            h('strong', { text: f.name }),
            f.current ? h('span', { class: 'sn-pill', text: 'Current' }) : null,
          ),
          h('span', { class: 'sn-meta', text: [fmtDate(f.date), durStr].filter(Boolean).join(' · ') }),
        ),
        f.told ? h('p', { class: 'sn-told', text: f.told }) : h('p', { class: 'sn-muted', text: 'No --told summary recorded.' }),
        h('div', { class: 'sn-card-foot' },
          sizeStr ? h('span', { class: `sn-size${under30 ? '' : ' over'}`, text: `Phone MP4: ${sizeStr}` })
            : f.has_phone ? h('span', { class: 'sn-size', text: 'Phone MP4 ready' }) : h('span', { class: 'sn-meta', text: `${f.table_count ?? 0} part tables` }),
          h('div', { class: 'sn-card-actions' },
            f.video_url ? h('a', {
              class: 'sn-btn sn-btn-ghost',
              href: f.video_url,
              download: `${f.name}.mp4`,
              text: 'Phone File',
              // A cut they took away is watched elsewhere: kept as in watch.js, so that no other is put in its place.
              onclick: (ev) => { ev.stopPropagation(); SN.api.post('/api/board/film-cut/opened', { project: SN.project, name: f.name }).catch(() => {}); },
            }) : null,
            SN.onWatch ? h('button', {
              class: 'sn-btn sn-btn-primary',
              type: 'button',
              'data-watch-sent': f.name,
              text: 'Watch and Note',
              onclick: (ev) => {
                ev.stopPropagation();
                SN.onWatch(f.name);
              },
            }) : null,
            f.parent ? h('button', {
              class: 'sn-btn sn-btn-secondary',
              type: 'button',
              'data-compare-sent': f.name,
              text: `Diff vs ${f.parent}`,
              onclick: (ev) => {
                ev.stopPropagation();
                SN.selected = f.name;
                loadDiff(SN, f.parent, f.name);
              },
            }) : null,
          ),
        ),
      ));
    }
  }

  fill(SN.body, [
    h('div', { class: 'sn-grid' },
      h('section', { class: 'sn-panel sn-timeline', 'data-testid': 'sent-timeline' }, ...timelineKids),
      SN.ledger ? renderDiffPanel(SN, SN.ledger.films ?? []) : null,
    ),
  ]);
}

function onKey(ev) {
  if (!SN) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    closeSent();
  }
}
