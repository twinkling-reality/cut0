// What an agent is asked about a moment found in Footage (library.js). The one panel (one-place.js) sends it: the
// question that goes at one press, where in the film the moment could go, or his own words. The moment goes with them by
// its name, its seconds and its address. What came of it stands under the clip, and there alone: what he asked with who
// hears it, what the agent said, the button that has it put where the agent said it could go, which goes to that agent
// with its answer's own address, and the version once it is made, in a line that opens it.
//
// Reads /api/board/asks, /api/board/lanes, the runs the main screen has (an ask of cut0's own agent is one) and, of a version made for an ask, /api/board/shots; its one owner action is
// `ask_agent`.
import { h } from './view.js';
import { foundAt } from './found.js';
import { answerWords, clockOf, hearerOf, refusalLine, upper, waitsWords } from './kept.js';
import { currentOf } from './model.js';
import { nameNow } from './one-place.js';
import { FIELD, whom } from './place-words.js';
import { shortName } from './version-words.js';

const r3 = (x) => Math.round(Number(x) * 1000) / 1000;
const WHERE = 'Where in the film could this go?';
const PUT = 'Put it there';
const firstWords = (s, n = 200) => { const x = String(s).replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n).replace(/\s+\S*$/, '')}…` : x; };
const OWN = FIELD.own.replace(/^to /, '');
const ends = (s) => (/[.?!…]$/.test(s) ? s : `${s}.`);

// An ask of a moment, read back: { asset, address, head: its name and seconds, at: the seconds or null, words: his own
// words }, or null of any other. The head stands first, as it was sent (tell).
function momentOf(text) {
  const [, before, address, asset, a, b] = /^(.*?)\s*(cut0:\/\/range\/([^/\s]+)\/([\d.]+)-([\d.]+))$/s.exec(String(text ?? '')) ?? [];
  if (!address) return null;
  const at = foundAt({ in_s: Number(a), out_s: Number(b) });
  const timed = before.indexOf(`, ${at}: `);
  const cut = timed < 0 ? before.indexOf(': ') : timed + at.length + 2;
  const head = before.slice(0, cut);
  return { asset, address, head, at: timed < 0 ? null : at, words: before.slice(cut + 2).replace(new RegExp(`^(${PUT}), as you answered: .*$`, 's'), '$1') };
}

// moment(): the one in hand, { asset, files, name, at: { in_s, out_s } or null, says: its seconds as they stand under
// its name, or null }, or null. film() and runs(): the main screen's. see(thing) goes to a thing on the film.
export function momentAsk({ page, api, project, film = () => null, runs = () => [], see = () => {}, nameOf = () => null, moment }) {
  // `sending`: the answer whose button was pressed, until its ask is read; `wrong`: what one was refused with, { id, line }; `holds`: of
  // each version made for an ask, the clips it has.
  const S = { asks: null, lanes: null, reading: false, gone: false, sending: null, wrong: null, holds: new Map() };
  const spanOf = (m) => (m.at ? { in_s: r3(m.at.in_s), out_s: r3(Math.max(m.at.out_s, m.at.in_s + 0.1)) } : null);
  const addressOf = (m) => { const at = spanOf(m) ?? { in_s: 0, out_s: 1 }; return `cut0://range/${m.asset}/${at.in_s}-${at.out_s}`; };
  const tell = (m, text) => `${m.name}${m.at ? `, ${foundAt(spanOf(m))}` : ''}: ${text} ${addressOf(m)}`;
  // A chat is called here what the panel calls it.
  const nameHere = (lane) => nameNow(lane) ?? nameOf(lane);

  // Read once a clip is in hand, and never while another list of Footage is.
  function read() {
    S.asks ??= [];
    return api.read(`/api/board/asks?${new URLSearchParams({ project, status: 'all', limit: '200' })}`).then((r) => { if (!S.gone && Array.isArray(r?.asks)) { S.asks = r.asks; page.drawSoon(); } }, () => {});
  }
  function readLanes() {
    if (S.reading) return;
    S.reading = true;
    api.read('/api/board/lanes').then((r) => { if (!S.gone && Array.isArray(r?.lanes)) { S.lanes = r.lanes; S.reading = false; page.drawSoon(); } }, () => {});
  }
  // Whether a version has the clip, by its own shots; null until they are read, undefined where they could not be.
  function has(version, files) {
    if (!S.holds.has(version)) {
      S.holds.set(version, null);
      const take = (clips) => { if (S.gone) return; S.holds.set(version, clips); page.drawSoon(); };
      api.read(`/api/board/shots?${new URLSearchParams({ project, version })}`).then((r) => take(Array.isArray(r?.shots) ? new Set(r.shots.map((s) => s.clip)) : undefined), () => take(undefined));
    }
    const clips = S.holds.get(version);
    return clips && files.some((id) => clips.has(id));
  }

  // Every ask of a moment, { a, m }: of the agents, and of cut0's own agent as its runs tell of it.
  const ownAsk = (r) => ({ id: r.run, own: true, text: r.request, time: r.time, status: r.reply_line ? 'answered' : r.status === 'running' ? 'open' : 'ended', answers: r.reply_line ? [{ text: r.reply_line }] : [] });
  const asks = () => [...S.asks ?? [], ...runs().filter((r) => r.mode === 'ask').map(ownAsk)].map((a) => ({ a, m: momentOf(a.text) })).filter((x) => x.m);

  // ---------- one ask under the clip ----------

  // What he asked, and until it is answered when and who hears it. One of other seconds of the clip says which.
  function asked(a, m, own) {
    const words = `${m.at && m.address !== own ? `${m.at}: ` : ''}${m.words}`;
    if (a.status === 'ended') return `${ends(words)} ${FIELD.ended}.`;
    if (a.status !== 'open') return words;
    if (a.own) return `${ends(words)} Asked at ${clockOf(a.time)}. ${FIELD.waits(OWN)}.`;
    if (!S.lanes) readLanes();
    const to = S.lanes && hearerOf(a, { lanes: S.lanes, project, nameOf: (lane) => whom(nameHere(lane)) });
    return `${ends(words)} Asked at ${clockOf(a.time)}.${to ? ` ${waitsWords(to)}${to.name ? ' will hear it' : ''}.` : ''}`;
  }
  const answersOf = (a) => (a.answers?.length ? a.answers : a.status === 'answered' ? [{ by: a.answered_by, ref: a.answered_ref, text: a.answer_text }] : []);
  const isVersion = (x) => /^b\d+$/.test(x.ref ?? '');
  const who = (lane, own = false) => (own ? OWN : upper(whom(nameHere(lane) ?? 'the agent')));
  // The answer in words, and the version it made, each the last of its kind.
  const saidIn = (a) => answersOf(a).findLast((x) => !isVersion(x) && x.text?.trim());
  const madeIn = (a) => answersOf(a).findLast(isVersion);
  // The version made for an ask, by its part and its name, whether it has the clip, and whether the film plays it; said
  // once all of that is known.
  function madeLine({ ref, by }, files) {
    for (const part of film()?.byId?.values() ?? []) {
      const v = part.versions.find((x) => x.branch === ref);
      if (!v) continue;
      const name = shortName(v, part.name);
      const called = /^v\d+$/i.test(name) ? `${part.name} ${name}` : `"${name}", a version of ${part.name}`;
      const holds = has(ref, files);
      if (holds === null) return null;
      const plays = currentOf(part)?.branch === ref;
      const text = holds ? `${who(by)} put it in ${called}, ${plays ? 'in the film now' : 'not in the film yet'}.` : `${who(by)} made ${called}${holds === false ? ', without this clip' : ''}.`;
      return h('button', { class: 'lib-part lib-made', type: 'button', 'data-version': ref, text, onclick: () => see({ kind: 'version', id: ref, scene: part.id }) });
    }
    return h('p', { class: 'lib-asked', text: `${who(by)} made a version for it.` });
  }
  // The one press on an answer: sent once, to who answered.
  async function put(a, m, got) {
    if (S.sending) return;
    Object.assign(S, { sending: a.id, wrong: null });
    page.drawSoon();
    try {
      await api.act([{ op: 'ask_agent', project, text: `${m.head}: ${PUT}, as you answered: "${firstWords(got.text)}" cut0://post/${got.ref} ${m.address}`, lane: got.by }]);
      await read();
    } catch (e) { S.wrong = { id: a.id, line: refusalLine(e) }; }
    S.sending = null;
    if (!S.gone) page.drawSoon();
  }

  return {
    read,
    // For the panel: what it is about, the question that goes as it stands while nothing was asked of this very moment, his
    // own words with the moment they are about, and that one was sent.
    about() {
      const m = moment();
      if (!m) return null;
      const address = addressOf(m);
      return { where: {}, alone: true, name: m.name, at: m.says, field: 'Tell your agent', asks: asks().some((x) => x.m.address === address) ? null : WHERE, tell: (text) => tell(m, text), sent: read };
    },
    // The log moved on: an ask of a clip can have been answered, and one that was answered can have a version by now.
    changed() { if (S.asks?.some((a) => momentOf(a.text))) read(); },
    // Whether any stands here, so that what the main screen read again is drawn.
    any: () => asks().length > 0,
    // Under the clip: what was asked last about where it could go and what came of that, and what he asked since.
    under(files) {
      if (!S.asks) read();
      const all = asks().filter((x) => files.includes(x.m.asset)).sort((x, y) => Date.parse(x.a.time) - Date.parse(y.a.time));
      if (!all.length) return [];
      const own = moment();
      const from = Math.max(0, all.findLastIndex((x) => x.m.words === WHERE));
      const since = all.slice(from);
      const first = since[0].m.words === WHERE ? since[0] : null;
      const done = since.find((x) => x.m.words === PUT);
      const shown = since.filter((x) => x === first || x === done || x === since.at(-1));
      return shown.flatMap(({ a, m }) => {
        const said = saidIn(a);
        const made = madeIn(a);
        // Only an answer in words, with an address of its own, says where; a version has put it somewhere already.
        const line = made && madeLine(made, files);
        const press = a === first?.a && !done && !made && /^p\d+$/.test(said?.ref ?? '');
        return [
          // That it was put there says itself that he asked for it.
          line && !said && m.words === PUT ? null : h('p', { class: 'lib-asked lib-mine', text: asked(a, m, own && addressOf(own)) }),
          said ? h('p', { class: 'lib-asked', text: `${who(said.by, a.own)}: ${said.text.trim()}` }) : null,
          !said && !made && a.status === 'answered' ? h('p', { class: 'lib-asked', text: `${who(a.answered_by)}: ${answerWords(a)}` }) : null,
          line,
          press && S.wrong?.id === a.id ? h('p', { class: 'lib-asked lib-wrong', text: S.wrong.line }) : null,
          press ? h('button', { class: 'lib-do', type: 'button', text: PUT, disabled: S.sending === a.id, onclick: () => put(a, m, said) }) : null,
        ].filter(Boolean);
      });
    },
    end() { S.gone = true; },
  };
}
