// The short brief an agent starts with: who it is here, the rulings of the owner's that stand, the shots
// and parts that have to stay, what they wait for, and where the rest is. A few lines that fit whatever
// the film holds: what is nearest to the work goes first, the rest is counted, with one address to read
// it all at. What it says is what the brief tool says, as the same key may read it.
import { FILM } from '../scenes.mjs';
import { MEASURES, KEPT, checkWordsClass } from '../learning.mjs';
import { keepsOf } from '../keeps.mjs';
import { filmSaid } from '../presence.mjs';
import { versionPicked } from './news.mjs';
import { RUN_LINE } from './ask.mjs';
import { MOST_TITLE, clock, plural, round2, safeWords } from './words.mjs';

// The most words a brief holds, and what each kind of line may take of them. A helper's is the part that
// holds for whatever it makes.
export const MOST_BRIEF = 320;
const SHARE = { rules: 130, stays: 60, asks: 45, news: 60 };
const HELPER = { rules: 90, stays: 45, asks: 0, news: 0 };
const RULING = 150;
const RULES = new Set(['rule', 'rejection', 'correction']);
export const wordsIn = (text) => (String(text).match(/\S+/g) ?? []).length;

// The first lines that fit in so many words, one at least.
function within(lines, words) {
  let left = words;
  let n = 0;
  for (const l of lines) { left -= wordsIn(l); if (n && left < 0) break; n++; }
  return lines.slice(0, n);
}

export function createBrief({ store, graph, follows, news, carries, aside }) {
  const { plain, quoted } = safeWords(carries);
  const db = store.db;
  const keeps = keepsOf(store);
  const q = {
    pick: db.prepare("SELECT id, scene, max(event) AS event FROM precedents WHERE project = ? AND kind = 'pick' AND status = 'standing' AND author = 'owner' AND scene IS NOT NULL AND decision IS NULL GROUP BY scene ORDER BY event DESC LIMIT 20"),
    video: db.prepare("SELECT 1 FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type = 'video' LIMIT 1"),
    waits: db.prepare("SELECT p.id FROM posts p WHERE p.lane = ? AND p.project = ? AND p.kind = 'decision' AND p.superseded_by IS NULL AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.post = p.id) ORDER BY p.event DESC LIMIT 21"),
  };

  // One ruling as a line: what it is, and the words it stands on.
  function rulingLine(r) {
    const p = store.getPrecedent(r.id);
    const by = r.voice === 'owner' ? '' : `reported by the agent ${plain(p?.relayed_by ?? 'of another chat')}, not confirmed; `;
    const what = r.kind === 'rejection' ? (r.scope === 'kind' ? `no to ${quoted(r.kind_of, MOST_TITLE)}` : r.scope === 'rule' ? 'a no' : `no to ${p?.rejected?.map((x) => plain(x.id ?? 'one item')).slice(0, 3).join(', ') || 'one item'}`) : r.kind === 'correction' ? 'a correction' : 'a rule';
    return `- ${r.id} (${by}${what}${r.scene && r.scene !== FILM ? `, for part ${r.scene}` : ''})${r.words ? `: ${quoted(r.words.text, RULING)}` : ''}`;
  }

  function rulings(project, scene) {
    const { list, left } = graph.rulingsFor(project, scene);
    const mine = list.filter((r) => RULES.has(r.kind) && r.status === 'standing' && !r.overridden_here);
    // A no stands first, then what is said of this part, of this film, and of everything they make.
    const near = (r) => (r.kind === 'rejection' ? 0 : scene && r.scene === scene ? 1 : (r.level ?? 'work') === 'work' ? 2 : 3);
    const at = (r) => Number(r.id.slice(1)) || 0;
    mine.sort((a, b) => near(a) - near(b) || at(b) - at(a));
    const told = new Set(mine.map((r) => plain(r.words?.text).toLowerCase()).filter(Boolean));
    const reader = graph.reader();
    const ids = new Set(list.map((r) => r.id));
    // A rule taken as a check alone: cut0's own words for it, when no ruling above says it.
    const checks = store.checksFor(project).filter((c) => !c.overridden_here).map((c) => {
      const d = db.prepare('SELECT * FROM checks WHERE id = ?').get(c.id);
      const text = d && reader.ruleSeen(d.project, checkWordsClass(db, d)) ? JSON.parse(d.data).text : undefined;
      const from = d?.precedent ? store.getPrecedent(d.precedent) : null;
      if (from && (ids.has(from.id) || !reader.ruleSeen(from.project, from.class))) return null;
      if (text && told.has(plain(text).toLowerCase())) return null;
      return `- ${c.id} (a rule cut0 measures): ${text ? quoted(text, RULING) : plain(MEASURES[c.measure]?.says(c.condition) ?? c.measure)}`;
    }).filter(Boolean);
    const lines = [...mine.map(rulingLine), ...checks];
    return { lines, left: left?.count ?? 0 };
  }

  function stays(project, scene, say, reader) {
    const under = scene ? new Set([...store.scenesUnder(project, scene), ...store.scenesAround(project, scene)]) : null;
    const on = (c) => !under || !c.scene || c.scene === FILM || under.has(c.scene);
    const near = (c) => (scene && c.scene === scene ? 0 : c.scene && c.scene !== FILM ? 1 : 2);
    const all = keeps.standing(project).filter(on).sort((a, b) => near(a) - near(b) || b.event - a.event);
    const words = (c) => (c.text && (!c.private || reader.seen(project, 'P')) ? ` ${quoted(c.text, 80)}` : '');
    const kept = all.filter((c) => c.measure === KEPT);
    const locked = all.filter((c) => c.measure !== KEPT);
    // A part, then a shot: a film with both says both.
    const line = (c) => (c.measure === KEPT
      ? `- ${c.id} (keep this shot whole): ${say.clip(c) ?? 'a shot of a clip they hold back from agents'}, ${c.scene ? `in part ${c.scene}` : 'anywhere in the film'}.${words(c)}`
      : `- ${c.id} (locked): ${say.part(c.scene)}, as it stands in ${c.version}.${words(c)}`);
    const lines = [];
    for (let i = 0; i < Math.max(locked.length, kept.length) && lines.length < 12; i++) lines.push(...[locked[i], kept[i]].filter(Boolean).map(line));
    return { lines, kept: kept.length, locked: locked.length };
  }

  function counted(project, reader, scenes) {
    return aside(project, 'Who and what is seen', () => filmSaid(store, project, reader, { safe: plain, scenes })) ?? [];
  }

  // { text, told }: told, the owner's decisions it puts in words ({ ref, event }).
  function of({ project, lane, scene = null, scope = null, helper = false, fresh = [] }) {
    const share = helper ? HELPER : SHARE;
    const reader = graph.reader();
    const say = news.names(project, reader);
    const p = store.getProject(project);
    const on = scope?.scene ?? scene;
    const told = [];
    let left = []; // of what was decided since, what has no room here
    const note = (lines) => { for (const l of lines) { const id = /^- ([a-z]+\d+) /.exec(l)?.[1]; if (id) told.push({ ref: id, event: Number(id.replace(/\D/g, '')) }); } return lines; };
    const out = [`cut0 keeps the record of this film, ${project}, titled ${quoted(p?.title ?? project, MOST_TITLE)}. ${helper ? `The chat that started you is ${lane} there` : `This chat is ${lane} there`}${on ? `, on ${say.part(on)}` : scope?.thread ? `, on the thread ${scope.thread}` : ''}.`];
    const everything = `cut0://md/${project}/brief`;

    const r = rulings(project, on);
    if (r.lines.length) {
      const shown = note(within(r.lines, share.rules));
      const rest = r.lines.length - shown.length + r.left;
      out.push(`The owner's standing rulings, nearest to this work first:`, ...shown);
      if (rest) out.push(`${rest} more ${rest === 1 ? 'is' : 'are'} at cut0://precedents/${project}.`);
    } else out.push(graph.notShared(['records'], project) ? 'No rule of the owner\'s that this chat may read stands for it yet.' : 'The owner has set no rule for it yet.');

    const s = stays(project, on, say, reader);
    if (s.lines.length) {
      const shown = note(within(s.lines, share.stays));
      const rest = s.kept + s.locked - shown.length;
      out.push(`What has to stay (${[s.kept ? plural(s.kept, 'shot') : null, s.locked ? plural(s.locked, 'part') : null].filter(Boolean).join(', ')}):`, ...shown);
      if (rest) out.push(`${rest} more ${rest === 1 ? 'is' : 'are'} at ${everything}.`);
    }
    // What the owner keeps to themselves is said to be kept, never what it is or whether there is any.
    const unshared = graph.notShared(['speech', 'records'], project);
    if (unshared) out.push(unshared);
    // Where there is video to cut: how a heavy command keeps to what this Mac can stand, and what needs none.
    const heavy = q.video.get(project) ? [RUN_LINE] : [];
    if (helper) return { text: [...out, ...heavy].join('\n'), told, left };

    const asks = graph.openAsks(project, { lane, scene: on });
    if (asks.length) {
      const first = note(within(asks.map((a) => `- ${a.id} (${clock(a.time)}): ${a.shot_back ? news.asking(a, say, 'the owner').replace(/^the owner asks for /, '') : `${quoted(a.text, RULING)}${a.means ? ` ${a.means}` : ''}`}`), share.asks));
      out.push(`The owner waits for ${plural(asks.length, 'answer')} (answers_asks with its id, in propose or board_post):`, ...first);
      if (asks.length > first.length) out.push(`${asks.length - first.length} more are in lane_resume.`);
    }
    // What was decided since the chat last heard, and not said above, then the picks before that.
    const have = new Set(told.map((x) => x.ref));
    const late = fresh.filter((x) => (x.many ? [x, ...x.also].some((y) => !have.has(y.ref)) : !have.has(x.ref)));
    const shown = within(late.map((x) => `- ${x.text}`), share.news);
    const now = new Set(late.slice(0, shown.length).map((x) => x.ref));
    const picks = q.pick.all(project).filter((x) => !scope?.scenes || scope.scenes.has(x.scene)).map((x) => store.getPrecedent(x.id)).filter((x) => x && reader.seen(project, x.class) && versionPicked(x.pick) && !now.has(x.id));
    if (picks.length) out.push(`Picked by the owner: ${picks.slice(0, 6).map((x) => `${versionPicked(x.pick)} for ${x.scene === FILM ? 'the film' : x.scene}`).join(', ')}${picks.length > 6 ? ` and ${picks.length - 6} more` : ''}.`);

    if (late.length) {
      out.push('Decided since this chat last heard:', ...shown);
      told.push(...late.slice(0, shown.length).flatMap(({ ref, event, also }) => [{ ref, event }, ...also]));
      left = late.slice(shown.length);
      if (late.length > shown.length) out.push(`${late.length - shown.length} more are in board_inbox and at cut0://precedents/${project}.`);
    }
    const waits = q.waits.all(lane, project).map((x) => x.id);
    if (waits.length) out.push(`Your own questions the owner has not answered: ${waits.slice(0, 5).join(', ')}${waits.length > 5 ? ' and more' : ''}.`);
    const last = store.lastCheckpoint(lane);
    if (last?.next) out.push(`This chat's own last note, ${clock(last.time)}: next, ${quoted(typeof last.next === 'string' ? last.next : JSON.stringify(last.next), 120)}`);
    const where = `${follows?.follows?.(project) ? 'A version file saved in a folder cut0 follows is measured against all this as it is saved. ' : 'cut0 follows no folder of this film: a version reaches it through the propose tool. '}The film's parts and versions: cut0://story/${project}. Everything above in full: ${everything}.`;
    // How much of everybody and everything is in the film as it is now, in what room is left: as long as
    // fits, or not at all.
    const room = MOST_BRIEF - wordsIn([...out, where, ...heavy].join('\n'));
    const seen = counted(project, reader, scope?.scenes ?? null).find((l) => wordsIn(l) <= room);
    return { text: [...out, ...(seen ? [seen] : []), where, ...heavy].join('\n'), told, left };
  }
  return { of };
}
