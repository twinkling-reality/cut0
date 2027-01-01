// Every cut0:// address an agent can read, with the names it takes after a ?, in one table: the door
// refuses what is not in it, each address's own reader checks its names against it, and a refusal says
// what is taken and which of it was most likely meant.
import { Refusal, nearestField } from './refusal.mjs';
import { asTyped } from './own-film.mjs';

const P = '<project>';
const of = (kind, forms, takes = '') => ({ forms: forms.map((f) => `cut0://${kind}${f ? `/${f}` : ''}`), takes: takes.split(' ').filter(Boolean) });
const table = {
  ask: of('ask', ['', '<tool>', '<tool>/<field>']),
  projects: of('projects', ['']),
  project: of('project', [P], 'limit'),
  footage: of('footage', [P], 'q people people_has unused dedupe_near place time_of_day view asset folder since person seen not_seen sound no_speech has_speech speech_q vlm_q vlm_backend visual_q faces camera_motion framing min_aesthetics max_aesthetics exclude_utility min_motion max_motion min_lufs max_lufs no_clipping has_stutter device day from to in_film concept analyzer analyzer_version min_duration_s max_duration_s window_s diff_camera include_inferred version sort limit'),
  moments: of('moments', [P], 'from to max_s in_film sort limit asset min_score'),
  turns: of('turns', [P], 'kind q asset limit by score'),
  pairs: of('pairs', [P, `${P}/<happening>`], 'limit kind'),
  links: of('links', [P], 'asset t kind limit'),
  seconds: of('seconds', [`${P}/<clip>`], 'long most limit after before'),
  facts: of('facts', [P], 'asset kind label q source checked from_s to_s include_measured analyzer version run include_history limit'),
  speech: of('speech', [P], 'q asset speaker takes partly limit'),
  'speech-meta': of('speech-meta', [P], 'asset delivery mentions_name limit'),
  fusion: of('fusion', [P, `${P}/<asset>`], 'asset song kind min_lead_s max_lead_s include_words limit'),
  'people-moments': of('people-moments', [P], 'asset person strangers me_alone limit'),
  happenings: of('happenings', [P, `${P}/<happening>`], 'day not_looked_at limit'),
  places: of('places', [P], 'asset place inferred_only max_gap_s limit'),
  faces: of('faces', [P], 'version end_s clip at_s person'),
  presence: of('presence', [P, `${P}/<version>`], 'version scene'),
  coverage: of('coverage', [P], 'prefix source missing_only layer'),
  copies: of('copies', [P], 'asset'),
  analyzers: of('analyzers', [P], 'asset layer extractor run_a run_b limit'),
  flags: of('flags', [P], 'kind asset limit'),
  // A song may be named by its path in the work folder.
  song: { ...of('song', [P, `${P}/<song>`], 'at for on long then in'), open: true },
  'song-maps': { ...of('song-maps', [P, `${P}/<song>`], 'song'), open: true },
  references: of('references', [P], 'asset version'),
  assemble: { ...of('assemble', [`${P}/<song>`], 'from to reference max_s in_film target_shot_s start_s end_s limit speech_aware split_edits split_s duck_music duck_db'), open: true },
  film: of('film', [P]),
  story: of('story', [P, `${P}/<scene>`]),
  'story-plan': of('story-plan', [P]),
  stories: of('stories', [P, `${P}/how`, `${P}/<story>`]),
  scene: of('scene', [`${P}/<scene>`], 'version'),
  shots: of('shots', [P, `${P}/<version>`], 'version part limit'),
  'edit-table': of('edit-table', [P, `${P}/<version>`], 'version part'),
  explain: of('explain', [P, `${P}/<version>`], 'version compare_to clip'),
  history: of('history', [`${P}/<part>`]),
  compare: of('compare', [`${P}/<a>/<b>`]),
  'sent-films': of('sent-films', [P]),
  'so-far': of('so-far', [P, ...['said', 'shots', 'tried', 'decided', 'left'].map((x) => `${P}/${x}`)], 'cut part about'),
  'sent-compare': of('sent-compare', [`${P}/<a>/<b>`]),
  repeats: of('repeats', [P]),
  'film-shape': of('film-shape', [P, `${P}/<cut>`]),
  fits: of('fits', [P, `${P}/<cut>`], 'after before instead_of need long_s most without'),
  'movie-compare': of('movie-compare', [`${P}/<version>`]),
  problems: of('problems', [`${P}/<version>`, `${P}/<cut>`], 'limit'),
  continuity: of('continuity', [P, `${P}/<scene>`], 'loudness_lu version limit'),
  critic: of('critic', [`${P}/<version>`], 'reference'),
  taste: of('taste', [P, `${P}/<version>`], 'version part'),
  'export-checks': of('export-checks', [P, `${P}/<export>`], 'export version scene'),
  readback: of('readback', [P, `${P}/<version>`], 'version sequence'),
  resolve: of('resolve', [`${P}/<sequence>`], 't'),
  ledger: of('ledger', [P], 'view version part min_score limit include_claimed'),
  batches: of('batches', [P, `${P}/<batch>`], 'status limit'),
  notes: of('notes', [P, `${P}/<scene>`], 'scene status'),
  heard: of('heard', [P]),
  acts: of('acts', [P], 'kind before limit'),
  learning: of('learning', [P], 'rule'),
  precedents: of('precedents', [P, `${P}/<scene>`]),
  checks: of('checks', [P]),
  levels: of('levels', [P]),
  md: of('md', [`${P}/<view>`, 'glossary']),
  asset: of('asset', ['<asset>', `${P}/<asset>`]),
  // The times of a range may hold a slash of their own.
  range: { ...of('range', ['<asset>/<in>-<out>'], 'view step'), open: true },
  ...Object.fromEntries(['observation', 'claim', 'post', 'run', 'export', 'decision', 'precedent', 'branch', 'step', 'guide', 'concept', 'fact', 'override', 'arc', 'series', 'setup', 'payoff', 'reference', 'lift', 'conflict'].map((kind) => [kind, of(kind, ['<id>'])])),
  concepts: of('concepts', ['']),
  vocabulary: of('vocabulary', ['']),
  limits: of('limits', ['']),
  skill: of('skill', ['', '<heading>']),
  skills: of('skills', ['']),
  identities: of('identities', ['']),
  identity: of('identity', ['<identity>']),
  outlet: of('outlet', ['<outlet>']),
  bible: of('bible', ['<identity>']),
  roles: of('roles', ['']),
  role: of('role', ['<role>']),
};
export const ADDRESSES = Object.freeze(table);

// What an agent calls an address that has another name here.
const KINDS_MEANT = {
  __proto__: null,
  clips: 'footage', clip: 'asset', media: 'footage', assets: 'footage', videos: 'footage', files: 'footage', shot: 'footage', search: 'footage', query: 'footage', descriptions: 'footage', labels: 'footage',
  transcript: 'speech', transcripts: 'speech', words: 'speech', dialogue: 'speech', timeline: 'shots', cut: 'shots', cuts: 'shots', sequence: 'shots', versions: 'story', branches: 'story', scenes: 'story', parts: 'story',
  people: 'people-moments', persons: 'people-moments', events: 'happenings', happening: 'happenings', days: 'happenings', location: 'places', locations: 'places', map: 'places', songs: 'song-maps', music: 'song-maps', beats: 'song-maps', rules: 'precedents', feedback: 'notes', comments: 'notes',
  warnings: 'problems', errors: 'problems', issues: 'problems', diff: 'compare', exports: 'export-checks', films: 'projects', help: 'ask', index: 'ask', list: 'ask', tools: 'ask', docs: 'skill', glossary: 'md', duplicates: 'copies', state: 'so-far', status: 'so-far', progress: 'so-far', tries: 'so-far',
};
const listed = (xs, last) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${last} ${xs.at(-1)}`);
const formsOf = (kind) => listed(ADDRESSES[kind].forms, 'or');
// Names that only narrow or size a read are no reason to send an agent to another address.
const PLAIN = new Set(['limit', 'version', 'asset', 'part', 'scene', 'view', 'sort', 'status', 'kind', 'run']);

// Refuses a name an address does not take: with the one most likely meant, every name it takes, and
// where the name tried is taken. also: what only the board's own route of the same reader takes.
export function onlyTakes(query, kind, also = []) {
  const { takes } = ADDRESSES[kind];
  const strangers = [...new Set(query.keys())].filter((k) => k !== 'project' && !takes.includes(k) && !also.includes(k));
  if (!strangers.length) return;
  throw new Refusal(strangers.map((k) => {
    const near = nearestField(k, takes);
    const there = near || PLAIN.has(k) ? [] : Object.keys(ADDRESSES).filter((x) => ADDRESSES[x].takes.includes(k)).slice(0, 3);
    return {
      field: k,
      fix: `unknown query parameter ${JSON.stringify(asTyped(k).slice(0, 60))} on ${kind}.${near ? ` Did you mean ${near}?` : ''} ${takes.length ? `It takes ${takes.join(', ')}.` : `It takes nothing after a ?: read ${formsOf(kind)}.`}${there.length ? ` ${k} is taken by ${listed(there.map((x) => ADDRESSES[x].forms[0]), 'and')}.` : ''}`,
    };
  }));
}

// Refuses an address that is none, before anything is looked up: what it is most likely meant to be,
// and what there is. tools: the names of the tools, for a tool asked as an address.
export function checkAddress(uri, tools = []) {
  if (typeof uri !== 'string' || !uri.startsWith('cut0://')) {
    const bare = typeof uri === 'string' ? /^(?:\w+:)?\/*([a-z-]+)(?=\/|\?|$)/.exec(uri)?.[1] : null;
    throw new Refusal({ field: 'uri', fix: `uri is a cut0:// address, e.g. "cut0://projects", "cut0://project/<id>", "cut0://asset/<id>", "cut0://range/<asset>/<in>-<out>", "cut0://claim/<id>".${bare && Object.hasOwn(ADDRESSES, bare) ? ` Did you mean ${ADDRESSES[bare].forms[0]}?` : ''}` });
  }
  const cut = uri.indexOf('?');
  const [kind, ...pieces] = (cut < 0 ? uri : uri.slice(0, cut)).slice(7).split('/');
  if (!Object.hasOwn(ADDRESSES, kind)) {
    const tool = tools.includes(kind) ? kind : null;
    const meant = tool ? null : KINDS_MEANT[kind.toLowerCase()] ?? nearestField(kind, Object.keys(ADDRESSES));
    throw new Refusal({ field: 'uri', fix: `${asTyped(uri).slice(0, 200)} is not a cut0 address this door knows.${tool ? ` ${tool} is a tool: call it.` : meant ? ` Did you mean ${ADDRESSES[meant].forms[0]}?` : ''} cut0://ask says which answers what. There are ${Object.keys(ADDRESSES).join(', ')}.` }, 404);
  }
  const { forms, open } = ADDRESSES[kind];
  const sizes = forms.map((f) => f.slice(7).split('/').length - 1);
  if (pieces.some((p) => p === '') || !(sizes.includes(pieces.length) || (open && pieces.length > sizes[0]))) {
    throw new Refusal({ field: 'uri', fix: `${kind} address is ${formsOf(kind)}.${ADDRESSES[kind].takes.length ? ` After a ? it takes ${ADDRESSES[kind].takes.join(', ')}.` : ''}` });
  }
  if (cut >= 0) onlyTakes(new URLSearchParams(uri.slice(cut + 1)), kind);
}
