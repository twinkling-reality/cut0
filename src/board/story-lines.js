// The story as its owner writes it (before-cut.js): what the film is about, its parts in order with what each is for,
// and its songs, each with the part it is for. It reads as the story of a cut does (cut-story.js), and every line of it
// is typed where it stands: Return goes to the next one, and what was typed is saved as its line is left.
//
// What is typed is kept in this browser until cut0 has it, so that a reload, a closed page or a cut0 that does not
// answer loses nothing. A story read again takes the place of what stands here only where it was not changed here.
//
// The facts: /api/board/story-plan (story-plan.mjs). The one sentence is the film's own as well (project_premise), so
// that the story of a cut and the agents say the same; until there is a part or a song beside it, it is that alone, and an agent
// may still propose the rest.
import { h } from './view.js';
import { icon } from './icons.js';
import { calledBy } from './chat-words.js';
import { calmNow, OUT } from './motion.js';

const MOST = { premise: 400, name: 120, role: 240, feel: 160, title: 160 };
const FOUND_MOST = 6;
// The page does not become another one under his hands: so long after the last letter he may still be at it.
const TYPING_MS = 3000;

const tidy = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const said = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clock = (s) => (s > 0 ? `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : null);
const SECTIONS = ['premise', 'parts', 'songs'];
// What is saved of the lines: nothing empty, and nothing that is only this page's.
const cleaned = (x) => ({
  premise: tidy(x.premise),
  parts: x.parts.map((p) => said({ name: tidy(p.name), role: tidy(p.role), feel: tidy(p.feel) })).filter((p) => p.name),
  songs: x.songs.map((s) => said({ asset: s.asset, title: tidy(s.title), part: tidy(s.part), role: tidy(s.role), feel: tidy(s.feel) })).filter((s) => s.asset || s.title),
});

let keys = 0;
const newKey = () => String(++keys);

// `premise()`: the film's own sentence; `film()`: the parts the film has, for a film that has some and no plan;
// `changed()`: it is to be drawn again; `rested()`: he has not typed for a while; `box()`: where it stands.
export function createStoryLines({ api, project, premise, film, changed, rested, box }) {
  const S = {
    premise: '', parts: [], songs: [], // as they stand, each part and song with a key of its own
    typed: { part: '', song: '' }, // the part and the song being added
    base: cleaned({ premise: '', parts: [], songs: [] }), heard: false, // what cut0 had when it was last read or written, and whether it was read at all
    status: null, by: null, // whether it is agreed, and who proposed it
    known: new Map(), offered: [], // the songs in the footage
    want: null, saving: false, agree: false, refused: false, wrong: null,
    out: null, // the last thing taken out: { list, i, it }
    finding: false, pick: null, // the songs stand under the field, and the one the arrows are on
    own: null, seen: null, // the film's own sentence, as it was read and as it was written since
    turn: 0, at: -Infinity, moving: false,
  };
  const key = `cut0.story.${project}`;
  const kept = () => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  function keep() {
    const all = !S.typed.part && !S.typed.song && same(cleaned(S), S.base);
    try { if (all) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify({ base: S.base, lines: { premise: S.premise, parts: S.parts, songs: S.songs }, typed: S.typed })); } catch { /* it is there for as long as the page is open */ }
  }

  // ---------- read and written ----------

  function theirs(r) {
    const { plan } = r;
    const own = tidy(premise());
    if (own !== S.seen) { S.seen = own; S.own = own; }
    return {
      premise: (r.status === 'confirmed' && plan.premise) || S.own || (plan?.premise ?? ''),
      parts: (plan?.parts ?? film()).map((p) => ({ name: p.name ?? '', role: p.role ?? '', feel: p.feel ?? '' })),
      // A plan made before songs had their names here has the song's id in the title's place.
      songs: (plan?.songs ?? []).map((s) => ({ asset: s.asset ?? '', title: s.title && s.title !== s.asset ? s.title : '', part: s.part ?? '', role: s.role ?? '', feel: s.feel ?? '' })),
    };
  }
  async function read() {
    const mine = ++S.turn;
    const r = await api.read(`/api/board/story-plan?${new URLSearchParams({ project })}`).catch(() => null);
    // Written since, it is read again after that.
    if (!r || mine !== S.turn || S.saving) return;
    S.status = r.status;
    S.by = r.status === 'proposed' && r.plan.by?.lane ? calledBy(r.plan.by.lane, r.plan.by.lane) : null;
    S.offered = r.available_songs ?? [];
    S.known = new Map([...(r.plan?.songs ?? []).filter((s) => s.asset).map((s) => [s.asset, { asset: s.asset, name: s.name, ...s.map }]), ...S.offered.map((s) => [s.asset, s])]);
    const first = !S.heard;
    S.heard = true;
    const was = first && same(cleaned(S), S.base) ? kept() : null;
    if (was?.base && was.lines) {
      S.base = was.base;
      S.premise = was.lines.premise ?? '';
      S.parts = (was.lines.parts ?? []).map((p) => ({ ...p, k: newKey() }));
      S.songs = (was.lines.songs ?? []).map((s) => ({ ...s, k: newKey() }));
      Object.assign(S.typed, was.typed);
    }
    const now = theirs(r);
    const mineNow = cleaned(S);
    for (const x of SECTIONS) {
      if (!same(mineNow[x], S.base[x])) continue;
      // What he came into a line with (`was`, `songs`) stays: he may be in it.
      S[x] = x === 'premise' ? now.premise : now[x].map((it, i) => ({ ...S[x][i], ...it, k: S[x][i]?.k ?? newKey() }));
    }
    S.base = cleaned(now);
    changed();
    if (first || (S.want && !S.refused)) commit();
  }
  // What stands in the lines is his word now.
  function commit() {
    const now = cleaned(S);
    if (S.agree || !same(now, S.base)) { S.want = now; S.refused = false; save(); }
    keep();
  }
  function ops(want) {
    const out = want.premise === S.own ? [] : [{ op: 'project_premise', project, premise: want.premise || null }];
    if (want.parts.length || want.songs.length || S.status === 'confirmed' || S.agree) out.push({ op: 'story_plan', project, ...said({ premise: want.premise }), parts: want.parts.map((p, i) => ({ order: i + 1, ...p })), songs: want.songs });
    return out;
  }
  async function save() {
    if (S.saving || !S.want || !S.heard) return;
    const { want } = S;
    const list = ops(want);
    S.want = null;
    S.saving = true;
    S.turn++;
    let wrong = null;
    try { if (list.length) await api.act(list, { shown: true }); } catch (e) {
      S.refused = !!e?.line;
      wrong = !e?.line ? 'Not saved yet: cut0 is not there.' : /lyrics/.test(e.line) ? 'Not saved: song lyrics are not kept.' : `Not saved. ${e.line}`;
    }
    S.saving = false;
    S.wrong = wrong;
    if (wrong) S.want ??= want; else { S.base = want; S.own = want.premise; S.agree = false; if (list.at(-1)?.op === 'story_plan') S.status = 'confirmed'; }
    keep();
    if (wrong) return changed();
    if (S.want) return save();
    changed();
    return read();
  }

  // ---------- one line after another ----------

  const fieldOf = (id) => box()?.querySelector(`.line-field[data-line="${id}"]`) ?? null;
  // A part shows its empty lines while he is in it, so he comes into it by its name.
  function goTo(id) {
    const k = id.split(':')[1];
    if (k) (fieldOf(`name:${k}`) ?? fieldOf(`title:${k}`))?.focus({ preventScroll: true });
    const f = fieldOf(id);
    f?.focus();
    f?.setSelectionRange(f.value.length, f.value.length);
    f?.scrollIntoView({ block: 'nearest' });
  }
  function after(id) {
    const all = [...box().querySelectorAll('.line-field')];
    const at = all.findIndex((f) => f.dataset.line === id);
    // How it should feel is there to be said, and not asked for at every part.
    const next = all.slice(at + 1).find((f) => f.value || !f.dataset.line.startsWith('feel'));
    if (next) goTo(next.dataset.line); else all[at].blur();
  }
  function addPart(go) {
    const name = tidy(S.typed.part);
    if (!name) return;
    const p = { k: newKey(), name, role: '', feel: '' };
    S.parts.push(p);
    S.typed.part = '';
    S.out = null;
    changed();
    if (go) goTo(`role:${p.k}`);
    commit();
  }
  const free = () => S.offered.filter((s) => !S.songs.some((x) => x.asset === s.asset));
  function found() {
    const text = tidy(S.typed.song).toLowerCase();
    return free().filter((s) => !text || nameOf({ asset: s.asset }).toLowerCase().includes(text)).slice(0, FOUND_MOST);
  }
  // The one Return takes: where the arrows are, else the first that begins with what was typed.
  function picked(list = found()) {
    const text = tidy(S.typed.song).toLowerCase();
    return list.find((s) => s.asset === S.pick) ?? (text ? list.find((s) => nameOf({ asset: s.asset }).toLowerCase().startsWith(text)) : null) ?? null;
  }
  function addSong(asset) {
    const title = asset ? '' : tidy(S.typed.song);
    if (!asset && !title) return;
    S.songs.push({ k: newKey(), asset: asset ?? '', title, part: '', role: '', feel: '' });
    S.typed.song = '';
    S.pick = null;
    S.out = null;
    changed();
    commit();
  }
  const nameOf = (s) => s.title || S.known.get(s.asset)?.name || '';
  const listOf = (what) => (what === 'part' ? S.parts : S.songs);
  function takeOut(what, k, back = null) {
    const list = listOf(what);
    const i = list.findIndex((x) => x.k === k);
    if (i < 0) return;
    const [it] = list.splice(i, 1);
    S.out = tidy(it.name ?? nameOf(it)) ? { what, i, it } : null;
    changed();
    if (back) goTo(back);
    commit();
  }
  function putBack() {
    const { what, i, it } = S.out;
    listOf(what).splice(i, 0, it);
    S.out = null;
    changed();
    commit();
  }
  function move(k, to) {
    const at = S.parts.findIndex((p) => p.k === k);
    if (at < 0 || to < 0 || to >= S.parts.length || to === at) return;
    S.parts.splice(to, 0, ...S.parts.splice(at, 1));
    changed();
    commit();
  }

  // A line left: what it says is saved. One left with no name has the one it had, or goes where it says nothing else.
  function left(id) {
    const [what, k] = id.split(':');
    if (id === 'new:part') return addPart(false);
    if (id === 'new:song') { S.finding = false; S.pick = null; keep(); return changed(); }
    const p = what === 'name' ? S.parts.find((x) => x.k === k) : null;
    if (p) {
      if (!tidy(p.name)) p.name = p.was ?? '';
      delete p.was;
      delete p.songs;
      if (!tidy(p.name)) return takeOut('part', k);
      changed();
    }
    const s = what === 'title' ? S.songs.find((x) => x.k === k) : null;
    if (s && !s.asset && !tidy(s.title)) { s.title = s.was ?? ''; if (!s.title) return takeOut('song', k); changed(); }
    return commit();
  }
  function entered(id) {
    const [what, k] = id.split(':');
    if (id === 'new:song') { S.finding = true; changed(); fieldOf(id)?.closest('.line-songs').scrollIntoView({ block: 'nearest' }); }
    if (what === 'name') { const p = S.parts.find((x) => x.k === k); p.was = p.name; p.songs = S.songs.filter((s) => s.part && s.part === p.name).map((s) => s.k); }
    if (what === 'title') { const s = S.songs.find((x) => x.k === k); s.was = s.title; }
  }
  function typed(id, value) {
    const [what, k] = id.split(':');
    S.at = Date.now();
    clearTimeout(S.over);
    S.over = setTimeout(rested, TYPING_MS + 50);
    if (what === 'premise') S.premise = value;
    else if (what === 'new') { S.typed[k] = value; S.pick = null; } else {
      const it = [...S.parts, ...S.songs].find((x) => x.k === k);
      if (what === 'title') it.title = it.asset && value === S.known.get(it.asset)?.name ? '' : value; else it[what] = value;
      // The songs of a part go by its name.
      if (what === 'name') for (const s of S.songs) if (it.songs?.includes(s.k)) s.part = value;
    }
    keep();
    if (S.out || id === 'new:song' || what === 'name') { S.out = null; changed(); }
  }
  function onKey(ev) {
    const f = ev.target.closest?.('.line-field');
    if (!f || ev.isComposing || ev.metaKey || ev.ctrlKey) return;
    const id = f.dataset.line;
    const [what, k] = id.split(':');
    const own = (go) => { ev.preventDefault(); ev.stopPropagation(); go(); };
    if (ev.key === 'Enter') {
      return own(() => {
        if (id === 'new:part' && tidy(S.typed.part)) return addPart(true);
        if (id === 'new:song' && (picked() || tidy(S.typed.song))) return addSong(picked()?.asset);
        after(id);
      });
    }
    if (ev.key === 'Escape') return own(() => f.blur());
    if (ev.altKey && ['ArrowUp', 'ArrowDown'].includes(ev.key) && S.parts.some((p) => p.k === k)) return own(() => { move(k, S.parts.findIndex((p) => p.k === k) + (ev.key === 'ArrowUp' ? -1 : 1)); goTo(id); });
    if (id === 'new:song' && ['ArrowUp', 'ArrowDown'].includes(ev.key)) {
      const list = found();
      if (list.length) own(() => { const i = list.indexOf(picked(list)) + (ev.key === 'ArrowUp' ? -1 : 1); S.pick = list[Math.min(list.length - 1, Math.max(0, i))].asset; changed(); });
      return;
    }
    // An empty name taken back once more takes the whole line out, and he is on the one before it.
    if (ev.key === 'Backspace' && !f.value && (what === 'name' || what === 'title')) {
      own(() => {
        const list = listOf(what === 'name' ? 'part' : 'song');
        const i = list.findIndex((x) => x.k === k);
        // Taken back, it comes with the name it had.
        if (what === 'name') list[i].name = list[i].was ?? ''; else list[i].title = list[i].was ?? '';
        const back = i > 0 ? `${what}:${list[i - 1].k}` : what === 'name' ? 'premise' : 'new:part';
        takeOut(what === 'name' ? 'part' : 'song', k, back);
      });
    }
  }

  // ---------- drawn ----------

  // A line that is typed: it is read as words, and looks like a field while he is in it. `holds` is what it is to hold,
  // for put(): one that stands goes on standing as the page is drawn again (view.js fill), with its own words in it.
  const line = (id, value, cls, hint, label = hint) => {
    const el = h('textarea', { class: `line-field ${cls}`, 'data-line': id, rows: '1', placeholder: hint, 'aria-label': label, maxlength: String(MOST[id.startsWith('new') ? (id === 'new:part' ? 'name' : 'title') : id.split(':')[0]]), enterkeyhint: 'next',
      onfocus: () => entered(id), onblur: () => left(id), oninput: (ev) => { typed(id, ev.currentTarget.value); high(ev.currentTarget); } });
    el.holds = value;
    return el;
  };
  const out = (what, it) => h('button', { class: 'line-out', type: 'button', 'aria-label': `Take out ${it.name ?? (nameOf(it) || 'this song')}`, title: 'Take Out', onmousedown: (ev) => ev.preventDefault(), onclick: () => takeOut(what, it.k) }, icon('remove'));
  const backRow = () => h('div', { class: 'story-part line-back' }, h('button', { class: 'story-head', type: 'button', onclick: putBack }, h('span', { class: 'story-name', text: `Put back ${tidy(S.out.it.name ?? nameOf(S.out.it))}` })));
  const withBack = (what, rows) => { if (S.out?.what === what) rows.splice(S.out.i, 0, backRow()); return rows; };
  const part = (p) => h('div', { class: 'story-part', 'data-part': p.k },
    h('button', { class: 'line-move', type: 'button', 'aria-label': `Move ${p.name}`, title: 'Drag to move', onpointerdown: (ev) => grab(ev, p.k), onmousedown: (ev) => ev.preventDefault(), onkeydown: (ev) => { const d = { ArrowUp: -1, ArrowDown: 1 }[ev.key]; if (d) { ev.preventDefault(); ev.stopPropagation(); move(p.k, S.parts.indexOf(p) + d); } } }, h('i', { class: 'story-dot' }), icon('grip')),
    h('div', { class: 'line-head' }, line(`name:${p.k}`, p.name, 'story-name', 'Name'), out('part', p)),
    line(`role:${p.k}`, p.role, 'story-line', 'What is it for?', `What ${p.name} is for`),
    line(`feel:${p.k}`, p.feel, 'line-feel', 'How should it feel?', `How ${p.name} should feel`));
  const facts = (s) => { const m = S.known.get(s.asset); return [s.title && m?.name !== s.title ? m?.name : null, clock(m?.duration_s), m?.bpm ? `${Math.round(m.bpm)} BPM` : null].filter(Boolean).join(', '); };
  function whichPart(s) {
    const names = [...new Set([...S.parts.map((p) => tidy(p.name)).filter(Boolean), ...(s.part ? [s.part] : [])])];
    const el = h('select', { class: `line-of${s.part ? '' : ' none'}`, 'data-line': `part:${s.k}`, 'aria-label': `The part ${nameOf(s) || 'this song'} is for`, onchange: (ev) => { s.part = ev.currentTarget.value; changed(); commit(); } },
      h('option', { value: '', text: 'Which part?' }), ...names.map((n) => h('option', { value: n, text: n })));
    el.holds = s.part;
    return el;
  }
  const song = (s) => h('div', { class: 'line-song', 'data-song': s.k }, icon('song'),
    h('div', { class: 'line-head' }, line(`title:${s.k}`, nameOf(s), 'line-title', 'Untitled', 'Song'), whichPart(s), out('song', s)),
    facts(s) ? h('p', { class: 'line-facts', text: facts(s) }) : null,
    line(`feel:${s.k}`, s.feel, 'line-feel', 'How should it feel?', `How ${nameOf(s) || 'this song'} should feel`));
  function songsFound() {
    const list = S.finding ? found() : [];
    const on = picked(list);
    return list.length ? h('div', { class: 'line-found', role: 'listbox', 'aria-label': 'Songs in the Footage' }, ...list.map((s) => h('button', { class: `cut-comment${s === on ? ' now' : ''}`, type: 'button', role: 'option', 'aria-selected': String(s === on), 'data-add-song': s.asset, tabindex: '-1', onmousedown: (ev) => ev.preventDefault(), onclick: () => addSong(s.asset) },
      h('span', { class: 'cut-words', text: nameOf({ asset: s.asset }) || 'Untitled' }), h('span', { class: 'story-role', text: facts({ asset: s.asset }) })))) : null;
  }

  // Dragged by its dot: it goes with the pointer, and the others make room for it.
  function grab(ev, k) {
    if (ev.button !== 0) return;
    const el = ev.currentTarget;
    const row = el.closest('.story-part');
    const rows = [...row.parentNode.querySelectorAll('.story-part[data-part]')];
    const at = rows.indexOf(row);
    if (rows.length < 2) return;
    const tops = rows.map((r) => r.offsetTop);
    const highs = rows.map((r) => r.offsetHeight);
    const from = ev.clientY;
    let to = at;
    S.moving = true;
    el.setPointerCapture(ev.pointerId);
    row.classList.add('moving');
    el.onpointermove = (e) => {
      const d = Math.min(tops.at(-1) + highs.at(-1) - tops[at] - highs[at], Math.max(tops[0] - tops[at], e.clientY - from));
      // It is past another once its edge that goes first is over the middle of that one.
      const edge = tops[at] + d + (d > 0 ? highs[at] : 0);
      to = rows.filter((r, i) => i !== at && tops[i] + highs[i] / 2 < edge).length;
      rows.forEach((r, i) => { r.style.translate = `0 ${i === at ? d : i > at && i <= to ? -highs[at] : i < at && i >= to ? highs[at] : 0}px`; });
    };
    el.onpointerup = el.onpointercancel = (e) => {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      const was = row.getBoundingClientRect().top;
      S.moving = false;
      row.classList.remove('moving');
      for (const r of rows) r.style.translate = '';
      if (e.type === 'pointerup' && to !== at) move(k, to); else changed();
      // Let go, it settles in its place.
      const d = was - row.getBoundingClientRect().top;
      if (Math.abs(d) > 1 && !calmNow()) row.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], { duration: 160, easing: OUT });
    };
  }

  return {
    read,
    // All of it saved, also a part that was typed and not yet put there.
    commit() { if (tidy(S.typed.part)) addPart(false); else commit(); },
    // A proposal taken as it stands, with what was changed in it.
    agree() { S.agree = true; commit(); },
    get proposed() { return S.status === 'proposed' ? { by: S.by } : null; },
    get wrong() { return S.wrong; },
    get there() { return S.heard; },
    get empty() { return !tidy(S.premise); },
    get moving() { return S.moving; },
    get typing() { return Date.now() - S.at < TYPING_MS; },
    goTo,
    node: () => h('div', { class: 'story whole lines', onkeydown: onKey },
      h('p', { class: 'story-premise' }, line('premise', S.premise, '', 'What is it about?')),
      h('div', { class: 'line-parts' }, ...withBack('part', S.parts.map(part)),
        h('div', { class: 'story-part line-new' }, h('i', { class: 'story-dot' }), h('div', { class: 'line-head' }, line('new:part', S.typed.part, '', 'Add Part')))),
      h('div', { class: 'line-songs' }, ...withBack('song', S.songs.map(song)),
        h('div', { class: 'line-song line-new' }, icon('song'), h('div', { class: 'line-head' }, line('new:song', S.typed.song, '', 'Add Song')), songsFound()))),
    // What each line holds, once they are drawn.
    put(el) {
      for (const f of el.querySelectorAll('.line-field, .line-of')) if (f.value !== f.holds) f.value = f.holds;
      for (const f of el.querySelectorAll('.line-field')) high(f);
    },
  };
}
// As high as its words, where the browser does not do that by itself.
const byItself = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
function high(el) { if (!byItself) { el.style.height = ''; el.style.height = `${el.scrollHeight}px`; } }
