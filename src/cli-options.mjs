// The options each command takes, in one place, and the one check of them, made before any command does
// anything: an option a command does not know, one with no value, a value after one that takes none, or
// a word too many is said with what to do, and nothing is done. `--name=value` is `--name value`.
// Only cli-said.mjs is imported: a Node too old for the engine gets its line too.
import { unknownOption } from './cli-said.mjs';

const words = (s) => s.split(' ').filter(Boolean);
// values: with a value; lists: given more than once; flags: with no value; maybe: with one or without.
// words: how many words it takes beyond its name. sub: the commands within it.
const takes = ({ values = '', lists = '', flags = '', maybe = '', count = 0, sub = null } = {}) => ({ values: words(values), lists: words(lists), flags: words(flags), maybe: words(maybe), count, sub });
// What every command takes that asks the daemon.
const asks = ({ values = '', flags = '', ...rest } = {}) => takes({ values: `${values} api port token data keys`, flags: `${flags} json`, ...rest });

const SERVE = { values: 'data port keys board cache backups claude-projects claude-skip claude-config separate load-limit qos agent-model max-runs separate-device agent profile', lists: 'footage notes', flags: 'remux-hevc accept-log verify-full new' };
const MINT = 'lane scopes model role title goal project scene thread';
export const COMMANDS = {
  serve: takes(SERVE),
  demo: takes({ values: 'port data keys board cache clips', flags: 'no-serve' }),
  doctor: takes({ values: 'data keys port cache separate separate-device agent claude-projects agents backups', flags: 'json' }),
  service: takes({
    sub: {
      install: takes({ ...SERVE, values: `${SERVE.values} agents loader` }),
      uninstall: takes({ values: 'agents loader' }),
      status: takes({ values: 'agents loader data port', flags: 'json' }),
    },
  }),
  'listen-check': takes({ values: 'url start seconds browser app pid separate separate-device' }),
  backup: asks(),
  'import-board': asks({ values: 'project from' }),
  'import-fcp': asks({ values: 'project library backups-root bundle copy', flags: 'watch off' }),
  'board-link': takes({ values: 'data keys' }),
  passkeys: takes({ sub: { verify: takes({ values: 'data', lists: 'pin', flags: 'json' }) } }),
  'lost-key': takes({ values: 'data keys', flags: 'start-new-chain' }),
  restore: takes({ values: 'data keys backups', flags: 'replace', count: 1 }),
  token: takes({ sub: { mint: asks({ values: MINT }), revoke: asks({ values: 'lane' }) } }),
  // Turning cut0 on in a folder with one yes of the person's, and a tool of cut0's as the chat there.
  use: asks({ values: 'project title for lane', lists: 'footage', flags: 'wait again show', count: 1 }),
  // All films, and changes over any of them put to the person as one question.
  films: asks({ values: 'file', flags: 'again wait', count: 2 }),
  call: takes({ values: 'lane keys data file', flags: 'about', count: 2 }),
  mcp: takes({ values: 'lane keys' }),
  connect: asks({ values: MINT }),
  disconnect: asks({ values: 'lane' }),
  profile: takes({
    sub: {
      list: takes({ values: 'keys data', flags: 'json' }),
      set: takes({ values: 'keys data claude-config agent model routing note', flags: 'activate json', count: 1 }),
      use: takes({ values: 'keys data', flags: 'json', count: 1 }),
      remove: takes({ values: 'keys data', flags: 'json', count: 1 }),
    },
  }),
  ingest: asks({ values: 'project folder title skip', flags: 'reference derived', maybe: 'retry-failed' }),
  status: asks({ values: 'project' }),
  // --part is from before scenes: it is sent on, and the daemon says what to give instead.
  find: asks({ values: 'project type scene topics part', lists: 'phrasing', count: Infinity }),
  brief: asks({ values: 'project scene topics part lane session', maybe: 'helper', flags: 'wait' }),
  read: asks({ count: 1 }),
  md: takes({ values: 'project out api port token data keys' }),
  propose: asks({ values: 'project file' }),
  post: asks({ values: 'file' }),
  withdraw: asks({ values: 'project', lists: 'why', count: Infinity }),
  inbox: asks({ values: 'after lane session helper' }),
  check: asks({ values: 'lane session helper at', flags: 'wait', count: Infinity }),
  // What Claude Code runs for a connected chat, and the owner putting it in a project's settings.
  hook: takes({ values: 'keys data as', flags: 'wait again', count: 1 }),
  hooks: takes({ sub: { show: takes({ values: 'keys data', count: 1 }), add: takes({ values: 'keys data folder', flags: 'yes tools', count: 1 }), remove: takes({ values: 'keys data folder', flags: 'yes', count: 1 }) } }),
  checkpoint: asks({ values: 'done next cursor' }),
  // What follows its own options is another program's command (commandOf).
  run: takes({ values: 'keys data' }),
  resume: asks(),
  export: asks({ values: 'project name ranges rate' }),
  relay: asks({ values: 'post text option chat-time' }),
  kit: takes({
    sub: {
      begin: takes({ values: 'asked day data keys project', flags: 'json wait', count: 1 }),
      init: takes({ values: 'title project fps parts parts-dir width height loud data keys', flags: 'force json', count: 1 }),
      columns: takes({ count: 0 }),
      clips: takes({ values: 'data keys project', flags: 'json', count: 1 }),
      footage: takes({ values: 'sheets day happening limit data keys project', flags: 'json', count: 1 }),
      look: takes({ values: 'write shares from to pages happening file stills data keys project', lists: 'clip', flags: 'lift json', count: 1 }),
      watched: takes({ values: 'how data keys project', flags: 'json', count: Infinity }),
      'keep-out': takes({ values: 'data keys project', flags: 'json', count: Infinity }),
      places: takes({ values: 'data keys project', flags: 'json', count: Infinity }),
      compare: takes({ values: 'made data keys project', lists: 'real', flags: 'json', count: 1 }),
      song: takes({ values: 'song length within big-at big ends start data keys project', lists: 'keep without use', flags: 'json names', count: 1 }),
      stories: takes({ values: 'data keys project', flags: 'json', count: 2 }),
      room: takes({ values: 'data keys project', flags: 'json', count: 1 }),
      taste: takes({ values: 'data keys', flags: 'json', count: 1 }),
      lay: takes({ values: 'name told replies set-ups encoder data keys project', lists: 'say why happens', flags: 'story make instead first-minute whole no-clock json', count: 2 }),
      voices: takes({ values: 'data keys project since', flags: 'json', count: 1 }),
      preview: takes({ values: 'name declared told replies set-ups encoder data keys project', lists: 'why happens', flags: 'sent first-minute whole no-clock force json', count: 1 }),
      send: takes({ values: 'name declared told replies set-ups encoder data keys project', lists: 'why happens', flags: 'instead first-minute whole no-clock force json', count: 1 }),
      used: takes({ values: 'name list songs replies file data keys project', flags: 'json', count: 1 }),
      shown: takes({ values: 'try part idea answer after like chat data keys project', flags: 'json', count: 1 }),
      try: takes({ values: 'part name asked from list encoder data keys project', lists: 'why', flags: 'force json', count: 1 }),
      audition: takes({ values: 'part on from asked encoder data keys project', lists: 'with', flags: 'json', count: 1 }),
      next: takes({ values: 'from name told encoder data keys project', lists: 'use', flags: 'no-clock json', count: 1 }),
      export: takes({ values: 'name res color codec encoder preview to data keys project', flags: 'no-verify force json', count: 1 }),
      inspect: takes({ values: 'prev cur declared data keys project', flags: 'json', count: 1 }),
      helpers: takes({ values: 'in out much strength smoothing zoom encoder compare start end width height cols rows sheet data keys project asset', flags: 'loudnorm json', count: Infinity }),
    },
  }),
  help: takes({ count: Infinity }),
};
const all = Object.values(COMMANDS).flatMap((c) => (c.sub ? Object.values(c.sub) : [c]));
const LISTS = [...new Set(all.flatMap((c) => c.lists))];
const FLAGS = new Set([...all.flatMap((c) => c.flags), 'help']);
export const optionsOf = (c) => [...c.values, ...c.lists, ...c.flags, ...c.maybe];

// The command line as { _: [words], <option>: value }, with true for one given bare or with nothing in
// it (`--data "$DIR"` of a DIR that is not set), and a list for those that can be given more than once.
// Under AFTER is which option with no value a word came after.
const AFTER = Symbol('after');
export function parse(argv) {
  const out = Object.assign(Object.create(null), { _: [], ...Object.fromEntries(LISTS.map((k) => [k, []])) });
  const after = new Map();
  Object.defineProperty(out, AFTER, { value: after });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] === '-h' ? '--help' : argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const key = a.slice(2, eq < 0 ? undefined : eq);
    if (key === '_') { out._.push(a); continue; }
    const next = argv[i + 1];
    let v = true;
    if (eq >= 0) v = a.slice(eq + 1) || true;
    else if (next !== undefined && !next.startsWith('--')) {
      if (FLAGS.has(key)) after.set(next, key);
      else { v = next || true; i++; }
    }
    if (LISTS.includes(key)) out[key].push(v);
    else out[key] = v;
  }
  return out;
}

// `cut0 run` is followed by the command of another program, whose options are not cut0's: the words of
// cut0, to be parsed, and that command; null for every other.
export function commandOf(argv) {
  // Which cut0 is meant may stand before the command: `cut0 --keys <folder> run ffmpeg ...`.
  let i = 0;
  while (argv[i] === '--keys' || argv[i] === '--data') i += 2;
  if (argv[i++] !== 'run') return { own: argv, command: null };
  while (i < argv.length && argv[i].startsWith('-') && argv[i] !== '--') i += COMMANDS.run.values.includes(argv[i].slice(2)) ? 2 : 1;
  return { own: argv.slice(0, i), command: argv.slice(argv[i] === '--' ? i + 1 : i) };
}

// What is wrong with what a command was given, in one line, or null. A word that is no command is not
// said here, nor is what `service`, `token` or `passkeys` is to do: the command itself does.
export function optionsLine(a) {
  const [cmd, ...rest] = a._;
  const top = Object.hasOwn(COMMANDS, cmd ?? '') ? COMMANDS[cmd] : null;
  const c = top?.sub ? (Object.hasOwn(top.sub, rest[0] ?? '') ? top.sub[rest[0]] : null) : top;
  if (!c) return null;
  const command = top.sub ? `${cmd} ${rest[0]}` : cmd;
  const more = rest.slice((top.sub ? 1 : 0) + c.count);
  if (more.length && a[AFTER].has(more[0])) return `--${a[AFTER].get(more[0])} takes no value, and ${more[0]} was given after it. Nothing was done.`;
  const bad = unknownOption(a, { command, known: optionsOf(c), flags: c.flags, words: more });
  if (bad) return bad;
  const bare = c.values.find((k) => a[k] === true) ?? c.lists.find((k) => a[k].includes(true));
  if (bare) return `--${bare} needs a value.`;
  if (a.port !== undefined && !(/^\d+$/.test(a.port) && Number(a.port) <= 65535)) return `--port ${a.port} is not a port: give a number from 1 to 65535.`;
  if (a.port !== undefined && a.api !== undefined) return '--api and --port both say where cut0 is. Give one of them.';
  return null;
}
