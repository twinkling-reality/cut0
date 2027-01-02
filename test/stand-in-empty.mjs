// What the stand-in daemons answer to the newer reads a view asks at opening when a test gives them
// nothing: the read's own empty answer (as the backend gives it on a film with none), never 404, so
// that a test counting answers of 400 or more counts only what it means to.
//   rules/waiting               what the board asks with every read of the story: no rule suggested
//   faces, places, song-maps   Footage's people's keys, places and songs
//   ledger, copies, speech-meta Footage's best unused, copies, to camera and background
//   shots                       the film screen's Shots fact (and Review's exact pictures)
//   shots/against               the film screen's versions, each against the one in the film
//   findings, notes             Review's checks and notes, read by the Film page too (nothing ran, none written)
//   export-checks, taste, flags Review's Export, Taste and Flags
//   readback, edit-table        Review's Final Cut (no readback: no heading)
//   coverage                    Settings' share of each analysed layer
//   stills-sent                 Settings' stills of clips that went to Claude (none, and off)
//   work-folders                Settings' folders followed for versions (none followed)
//   techniques, concepts        where each technique stands (nothing cut yet), and what each is
//   asks                        what he asked an agent for (nothing)
//   rules                       Techniques' rules of his and what waits for his answer (none)
//   chats                       Settings' chats connected to the film (none connected)
//   told                        Settings' what each chat was told (nothing)
//   frames-sent                 Settings' stills that went to a chat (none, and off)
//   deliver                     the film's Movie row (no movie file made yet)
//   agent-work                  the chats in the panel of the one button (none has worked on the film)
//   film-cut                    the cut on the Film page, and its story (none was sent)
//   setup                       what an agent asked to turn on and waits there (nothing)
//   claude                      whether one press connects every chat (no Claude on this Mac)
//   learned                     what he learned from his notes (nothing)
//   marks                       the moments he liked and turned down (none)
//   loved                       what he keeps for all his films (nothing)
//   clip-questions              what cut0 asks about his clips (nothing)
//   film-places                 Taste: what they liked and turned down in their films (nothing)
//   said                        what he said in words, at its part, its shot or the film (nothing)
//   run-cost                    the ask box's line and Settings' limit (as cut0 sets it, no run yet)
import { paidBy } from '../src/run-cost.mjs';

export const EMPTY_READS = Object.freeze({
  '/api/board/film-cut': { project: 'film', cut: null, cuts: [] },
  '/api/board/film-cut/story': { project: 'film', name: null, premise: null, parts: [], shots: [], techniques: [] },
  '/api/board/setup': { offers: [] },
  '/api/board/claude': { program: 'Claude', there: false, can: false, on: false, folders: 0 },
  '/api/board/said': { said: [] },
  '/api/board/links': { project: 'film', asset: null, links: [] },
  '/api/board/clip-questions': { project: 'film', questions: [], waiting: 0 },
  '/api/board/learned': { entries: [] },
  '/api/board/marks': { project: 'film', lists: [] },
  '/api/board/loved': { items: [] },
  '/api/board/rules/waiting': { waiting: 0, since: null, next: null },
  '/api/board/faces': { clusters: [] },
  '/api/board/faces/precision-sample': { project: 'film', enabled: false, samples: [] },
  '/api/board/places': { places: [] },
  '/api/board/film-places': { films: [], liked: [], turned_down: [], loose: [] },
  '/api/board/song-maps': { songs: [], joins: [] },
  '/api/board/ledger': { view: 'unused', summary: { unused_high_score_total: 0 }, unused_moments: [] },
  '/api/board/copies': { group_count: 0, groups: [] },
  '/api/board/speech-meta': { words_withheld: true, total_lines: 0, to_camera_count: 0, background_count: 0, lines: [] },
  '/api/board/shots': { total_shots: 0, total_frames: 0, portrait_shots: 0, shots: [] },
  '/api/board/shots/against': { in_film: null, film: null, versions: [] },
  '/api/board/findings': { project: 'film', any: false, checks: [], measured_notes: [], suggestions: [], findings: [], fine: 0, exempted_count: 0 },
  '/api/board/notes': { project: 'film', counts: { open: 0, answered: 0, verified: 0, total: 0 }, notes: [] },
  '/api/board/export-checks': { findings: [], black_frames: [], silent_stretches: [], loudness: [] },
  '/api/board/taste': { advisory_only: true, counts: {}, warnings: [] },
  '/api/board/flags': { total: 0, counts: {}, proposals: [] },
  '/api/board/readback': { missing_in_fcp: [], extra_in_fcp: [], frame_drifts: [], level_mismatches: [], speed_mismatches: [] },
  '/api/board/edit-table': { rows: [], checks: { faults: [], warnings: [], notes: [] } },
  '/api/board/coverage': { layers: {} },
  '/api/board/stills-sent': {
    on: false, stills: 0, clips: 0, cost_usd: 0, unknown_costs: 0, last: null, max_px: 768, cap_usd: 60, stills_max: 6, model: 'claude-sonnet-5-6', models: [{ id: 'claude-sonnet-5-6', keeps: false }], route: 'claude', pays: { by: null }, going: null, last_start: null,
    plan: { only_new: { clips: 0, stills: 0, usd: 0 }, all: { clips: 0, stills: 0, usd: 0 }, described: 0, room: true, left_out: { held: 0, not_here: 0, unread: 0, declined: 0, photos: 0 } },
  },
  '/api/board/work-folders': { folders: [], versions: [], no_why: 0, problems: [], line: '0 folders are followed, 0 versions found, 0 problems.' },
  '/api/board/techniques': { project: 'film', film: [], other: [], versions: 0, line: 'No technique was found yet.' },
  '/api/board/concepts': { concepts: [], links: [] },
  '/api/board/asks': { asks: [] },
  '/api/board/films': { films: [] },
  '/api/board/rules': { rules: [], suggested: [], waiting: { waiting: 0, since: null, next: null }, line: '0 standing rules; 0 suggestions waiting.' },
  '/api/board/agent-work': { project: 'film', time: '2026-01-05T12:00:00.000Z', since: '2026-01-05T00:00:00.000Z', chats: [], asked: {} },
  '/api/board/chats': { chats: [], elsewhere: [], unknown_keys: { times: 0, last: null } },
  '/api/board/told': { decisions: [], chats: [] },
  '/api/board/frames-sent': { on: false, a_call: 12, a_day: 120, today: 0, total: 0, sends: [] },
  '/api/board/deliver': { project: 'film', status: 'none', film: null, phone: null, settings: {}, line: 'No film file was made yet.' },
  '/api/board/run-cost': { limit: { setting: 'run.cost_max_usd', usd: 5, by: 'cut0', default_usd: 5, min_usd: 1, max_usd: 100 }, can_start: true, paid: paidBy({ program: 'claude', limit_usd: 5 }), so_far: null },
});

// The empty answer for a path, leaving out those named in `but`; null for any other path.
export function emptyRead(p, but = []) {
  return Object.hasOwn(EMPTY_READS, p) && !but.includes(p) ? EMPTY_READS[p] : null;
}
