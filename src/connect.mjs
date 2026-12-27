// Connecting an agent chat to cut0 in one paste. The line is Claude Code's own `claude mcp add`
// with the HTTP transport, the daemon's /mcp address, the lane's token as its bearer header and the
// local scope (Claude Code's per-user config for the folder it runs in, nothing written into it).
// cut0 connect prints it on the owner's terminal; the board gets it from the owner's own action:
//   connect     {project, scene?}: the owner names a work; cut0 picks the next free lane name
//               (chat-1, chat-2, ...), and after the signed event is written mints the lane's token
//               as cut0 connect --lane <name> --project <id> [--scene <id>] does, so the lane writes
//               only in that project (or scene). The finish answers once with {lane, line}: the
//               token is in that line alone, never in an event, a log or a later read.
//               {project, lane, again: true} connects a chat of the project again: a new token for
//               the same lane, with the scopes, budget, scene, role and title it had, and an end to
//               the token it had if that one still worked. Its line takes the old entry out first,
//               since Claude Code adds no second server of one name to a folder.
//   disconnect  {lane}: revokes the lane's token, and the lanes minted under it, as cut0 disconnect.
//               {lane, refused: true} is for a chat whose token ended already and that still calls:
//               nothing is left to revoke, and its refused calls are told no more (chats.mjs).
//   chat_hears  {project, lane, all}: whether a connected chat hears of this film alone and writes in
//               it alone (all: false), or of all of them, as one connected with no project does (own-film.mjs).
//               The chat keeps its token: there is nothing to paste again. Kept to one film, the lanes it
//               minted are too.
import { Refusal, checkLane, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { requestMeta } from './store.mjs';
import { createOwnFilm } from './own-film.mjs';
import { isKey } from './own-keys.mjs';
import { workFor, writeScopeOf } from './scene-work.mjs';
import { checkNotSaid, checkRole, checkTitle } from './roles.mjs';
import { treesOf } from './trees.mjs';
import { foldersOf, readKey } from './agent-loop/connection.mjs';
import { addLine, removeLine } from './agent-loop/lines.mjs';

const PLAIN_ADDRESS = /^https?:\/\/(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?(?:\/[a-z0-9._~/-]*)?$/i;
// The line is pasted in a terminal, where a quote or a $ would be read: nothing goes into it but an
// address and a key of the shape cut0 makes.
export function claudeAdd(api, token) {
  if (!PLAIN_ADDRESS.test(api)) throw new Error('that is no address to put in a line for a terminal');
  if (!isKey(token)) throw new Error('that is no key of cut0\'s');
  const url = `${api.replace(/\/+$/, '')}/mcp`;
  return `claude mcp add --transport http --scope local cut0 ${url.includes('[') ? `"${url}"` : url} --header "Authorization: Bearer ${token}"`;
}
export const CLAUDE_REMOVE = 'claude mcp remove --scope local cut0';
// The one line the owner pastes: cut0's tools for the chat, then, once they say yes to what it shows
// them, what makes the chat hear cut0 by itself (claude-code/hook-settings.mjs). keyDir: where cut0 keeps
// the chat's key once they do (agent-loop/connection.mjs); null leaves the second half out. --tools: with that
// yes the entry with the address and the key in it gives way to cut0's own program for the chat, which holds
// no key and finds cut0 again by itself after it was stopped (mcp-stdio.mjs). With a no it stays.
export const connectLine = (api, { lane, token, keyDir, again = false }) => `${again ? `${CLAUDE_REMOVE}; ` : ''}${claudeAdd(api, token)}${keyDir ? ` && ${addLine(lane, keyDir)} --tools` : ''}`;
// A chat of another program holds nothing of Claude Code's: cut0 took its lines out as its key ended.
export const disconnectLine = (lane, keyDir) => (foldersOf(keyDir, lane).some((f) => f.program) ? removeLine(lane, keyDir) : `${CLAUDE_REMOVE}${keyDir ? `; ${removeLine(lane, keyDir)}` : ''}`);
const CHAT = /^chat-(\d+)$/;
const HEARS = 'chat-hears'; // the source of its event

// lead(): the lead's context ({lane, scopes, budget}). The owner's connect grants what the lead's
// would, and is the owner's doing: the token and its end name the owner's event, as the folders the
// owner adds do (ingest/owner.mjs), and the lane's role and work say the owner gave them.
export function createConnect({ store, door, chats, api, lead, keyDir = null, chatKeys = null }) {
  const live = (t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now());
  // A title from before one had to show something goes when the chat is connected again.
  const titleOrNone = (t) => { try { return checkTitle(t); } catch { return null; } };
  const isLive = (lane) => store.tokens().some((t) => t.lane === lane && live(t));
  const { filmsOf } = createOwnFilm({ store });
  // What a chat of the project is connected with, to connect it again as it was. all: it was made for no
  // film, so it is told of in each of them.
  const asItWas = (project, asked) => {
    const lane = checkLane(asked, 'lane');
    const token = store.tokens().filter((t) => t.lane === lane).pop();
    const chat = !!token && lane !== 'lead' && !/^run-/.test(lane) && treesOf(store).headOf(lane) === lane;
    const given = chat ? writeScopeOf(store, lane) : null;
    const all = chat && !given && filmsOf({ lane }) === null;
    const scope = all ? { project } : given;
    if (scope?.project !== project) throw new Refusal({ field: 'lane', fix: `${lane} is not a chat connected to ${project}: connect a new one.` }, 404);
    const work = store.workOfLane(lane);
    return { lane, all, scopes: token.scopes, budget: token.budget, scene: scope.scene ?? undefined, thread: scope.thread ?? undefined, role: work?.name ?? null, title: titleOrNone(work?.title) };
  };
  const connectLanes = store.db.prepare("SELECT json_extract(payload, '$.lane') AS lane FROM events WHERE kind = 'connect'");
  const hasConnectLane = store.db.prepare("SELECT 1 FROM events WHERE kind = 'connect' AND json_extract(payload, '$.lane') = ? LIMIT 1");
  // Monotonic reservation for in-flight connects so overlapping begins each get a distinct chat-<n>
  // name and finish cleanly in any order without mutating signed payloads or leaving orphan events.
  let reserved = 0;
  const nextLane = () => {
    let hi = reserved;
    for (const t of store.tokens()) { const m = CHAT.exec(t.lane); if (m) hi = Math.max(hi, Number(m[1])); }
    for (const r of connectLanes.all()) { const m = CHAT.exec(r.lane ?? ''); if (m) hi = Math.max(hi, Number(m[1])); }
    reserved = hi + 1;
    return reserved;
  };

  // fresh: the film is made by the same act (setup/offers.mjs), so nothing of it can be looked up yet.
  function connectDraft(input, request, { fresh = false } = {}) {
    const { project, lane: askedLane } = input ?? {};
    const again = input?.again === true;
    if (!isStr(project)) throw new Refusal({ field: 'project', fix: 'name the project the chat works on.' });
    if (!fresh) store.needProject(project);
    if (again && ['scene', 'thread', 'role', 'title'].some((k) => input[k] !== undefined && input[k] !== null)) throw new Refusal({ field: 'again', fix: 'a chat connected again keeps its scene, role and title: send project and lane alone.' });
    const { scene, thread, role, title, all } = again ? asItWas(project, askedLane) : { ...input, all: false };
    let work;
    try { work = fresh ? null : workFor(store, project, { scene, thread }); } catch (e) {
      if (again) throw new Refusal({ field: 'lane', fix: 'the part of the film this chat worked on is gone: connect a new chat.' }, 409);
      throw e;
    }
    const cleanRole = role !== undefined && role !== null ? checkRole(role, 'role') : null;
    const cleanTitle = title !== undefined && title !== null ? checkTitle(title, 'title') : null;
    if (!again) { if (cleanTitle) checkNotSaid(cleanTitle); if (cleanRole) checkNotSaid(cleanRole, 'role'); }
    let lane;
    if (again) lane = askedLane;
    else if (askedLane !== undefined && askedLane !== null) {
      lane = checkLane(askedLane, 'lane');
      if (lane === 'lead' || /^run-/.test(lane) || /^chat-\d+$/.test(lane)) {
        throw new Refusal({ field: 'lane', fix: `${lane} is reserved: omit lane to pick the next chat-<n>, or give another lane name.` }, 403);
      }
      if (store.tokens().some((t) => t.lane === lane && live(t))) {
        throw new Refusal({ field: 'lane', fix: `${lane} has a live token already: disconnect it first or pick another name.` }, 409);
      }
    } else {
      lane = `chat-${nextLane()}`;
    }
    return {
      kind: 'connect', project: all ? null : project, ref: null, about: null, class: 'D',
      payload: {
        lane,
        ...(again ? { again: true } : {}),
        ...(work?.scene ? { scene: work.scene } : {}),
        ...(work?.thread ? { thread: work.thread } : {}),
        ...(cleanRole ? { role: cleanRole } : {}),
        ...(cleanTitle ? { title: cleanTitle } : {}),
        request: requestMeta(request),
      },
      // One chat a touch, and check at write time that the reserved lane was not already taken.
      check: (before) => {
        if (before.some((d) => d.kind === 'connect')) throw new Refusal({ field: 'op', fix: 'connect one chat at a time.' });
        if (again) return;
        if (store.tokens().some((t) => t.lane === lane && live(t)) || (!askedLane && (store.tokens().some((t) => t.lane === lane) || hasConnectLane.get(lane)))) {
          throw new Refusal({ field: 'lane', fix: `${lane} was connected already: start connect again for the next chat name.` }, 409);
        }
      },
    };
  }
  store.ownerOp('connect', (input, request) => connectDraft(input, request));
  const disconnectDraft = (input, request) => {
    const lane = checkLane(input?.lane);
    if (lane === 'lead' || /^run-/.test(lane)) throw new Refusal({ field: 'lane', fix: `${lane} is cut0's own: it is not a connected chat.` }, 403);
    const refused = input?.refused === true;
    if (refused && !isLive(lane) && !chats.refusedOf(lane)) throw new Refusal({ field: 'lane', fix: `${lane} has no refused calls: it is disconnected.` }, 404);
    if (!refused && !isLive(lane)) throw new Refusal({ field: 'lane', fix: `${lane} has no live token: it is not connected.` }, 404);
    return {
      kind: 'disconnect', project: null, ref: null, about: null, class: 'D', payload: { lane, ...(refused ? { refused: true } : {}), request: requestMeta(request) },
      check: () => {
        if (!refused && !store.tokens().some((t) => t.lane === lane && live(t))) throw new Refusal({ field: 'lane', fix: `${lane} has no live token: it is already disconnected.` }, 409);
      },
    };
  };
  store.ownerOp('disconnect', disconnectDraft);

  store.ownerOp('chat_hears', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'lane', 'all'], { what: 'chat_hears' });
    if (bad.length) throw new Refusal(bad);
    const project = checkProjectId(input?.project, 'project');
    store.needProject(project);
    const lane = checkLane(input?.lane);
    if (typeof input.all !== 'boolean') throw new Refusal({ field: 'all', fix: 'all is false (the chat hears of this film alone) or true (it hears of all your films).' });
    const check = () => {
      const films = filmsOf({ lane });
      if (lane === 'lead' || /^run-/.test(lane) || !isLive(lane) || treesOf(store).headOf(lane) !== lane || (films && !films.includes(project))) throw new Refusal({ field: 'lane', fix: `${lane} is not a chat connected to ${project}.` }, 404);
    };
    check();
    return { kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: HEARS, lane, all: input.all, request: requestMeta(request) }, check };
  });

  const readEvent = store.db.prepare('SELECT kind, project, payload FROM events WHERE id = ?');
  return {
    draft: connectDraft, draftEnd: disconnectDraft,
    // A chat connected without a press of its own (setup/offers.mjs), under the owner's event that lets cut0 do
    // it. lane: the chat the folder had before, connected again as it was when that can be; else a new one.
    byItself(project, { lane: had = null, event }) {
      let was = null;
      if (had) try { was = asItWas(project, had); } catch (e) { if (!(e instanceof Refusal)) throw e; }
      const lane = was?.lane ?? `chat-${nextLane()}`;
      const minted = door.connect(lead(), {
        lane, project, note: 'connected by cut0, as the owner lets it',
        ...(was ? Object.fromEntries(['scopes', 'budget', 'scene', 'thread', 'role', 'title'].flatMap((k) => (was[k] ? [[k, was[k]]] : []))) : {}),
      }, event, { replace: !!was });
      chats.forget(lane);
      chatKeys?.made(lane, minted.token);
      return lane;
    },
    // After an owner action is written: mint or revoke for each connect or disconnect in it, and
    // give the line this once.
    written(list) {
      const out = {};
      for (const w of list) {
        const ev = readEvent.get(w.id);
        if (!['connect', 'disconnect', 'connector'].includes(ev?.kind)) continue;
        const p = JSON.parse(ev.payload);
        if (ev.kind === 'connector') {
          if (p.source !== HEARS) continue;
          door.putOn(p.lane, p.all ? null : ev.project);
          // Kept to one film, so are the agents it connected in turn, or it would hear of the others from them.
          const more = (lane) => filmsOf({ lane })?.some((film) => film !== ev.project) ?? true;
          if (!p.all) for (const lane of treesOf(store).under(p.lane)) if (isLive(lane) && more(lane)) door.putOn(lane, ev.project);
          continue;
        }
        // A mint or revoke refused after the event (another chat took the name meanwhile) says why.
        try {
          if (ev.kind === 'connect') {
            const was = p.again ? asItWas(ev.project, p.lane) : null;
            const minted = door.connect(lead(), {
              lane: p.lane, ...(ev.project ? { project: ev.project } : {}),
              ...(was ? { scopes: was.scopes, budget: was.budget } : {}),
              ...(p.scene ? { scene: p.scene } : {}),
              ...(p.thread ? { thread: p.thread } : {}),
              ...(p.role ? { role: p.role } : {}),
              ...(p.title ? { title: p.title } : {}),
              note: 'connected by the owner on the board',
            }, w.id, { replace: !!was });
            chats.forget(p.lane);
            chatKeys?.made(p.lane, minted.token);
            const url = `${String(api).replace(/\/+$/, '')}/mcp`;
            out.connect = {
              lane: p.lane, project: ev.project,
              // cut0 has put the new key where the chat reads it: there is nothing to paste.
              ...(keyDir && foldersOf(keyDir, p.lane).length && readKey(keyDir, p.lane)?.token === minted.token ? { kept: true } : {}),
              ...(p.scene ? { scene: p.scene } : {}),
              ...(p.thread ? { thread: p.thread } : {}),
              ...(p.role ? { role: p.role } : {}),
              ...(p.title ? { title: p.title } : {}),
              line: connectLine(api, { lane: p.lane, token: minted.token, keyDir, again: !!was }),
              mcp_json: { mcpServers: { cut0: { type: 'http', url, headers: { Authorization: `Bearer ${minted.token}` } } } },
            };
          } else {
            const ended = isLive(p.lane) ? door.disconnect(lead(), { lane: p.lane }, w.id).ended : 0;
            chats.forget(p.lane);
            chatKeys?.ended();
            out.disconnect = { lane: p.lane, ended, line: disconnectLine(p.lane, foldersOf(keyDir, p.lane).length ? keyDir : null) };
          }
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          out[ev.kind] = { lane: p.lane, refused: e.problems.map((x) => x.fix).join(' ') };
        }
      }
      return out;
    },
  };
}
