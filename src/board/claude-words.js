// The words of connecting Claude once, and of what cut0 took in by itself (claude-once.js). Nothing here draws.
const n = (many, one) => `${many.toLocaleString('en-US')} ${one}${many === 1 ? '' : 's'}`;
const listed = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
// Versions here are of the film's parts; a whole film is a cut.
const counts = (x) => listed([x.versions && `${n(x.versions, 'version')} of ${x.versions === 1 ? 'a part' : 'its parts'}`, x.clips && n(x.clips, 'clip'), x.stills && n(x.stills, 'picture')].filter(Boolean));

export const ONCE = {
  title: 'Connect Claude to cut0', line: 'One press, for every chat and every film from now on.', yes: 'Connect Claude', busy: 'Connecting', other: 'Add footage without Claude',
  done: 'Claude is connected', say: 'Say "use cut0" in a chat of Claude Code. Its film opens here by itself.',
  among: 'One press connects every chat of Claude Code, now and later.', then: 'Its film then opens here by itself.',
  failed: 'cut0 could not be reached. Nothing was changed.',
};
export const TOOK = {
  head: (x) => (x.made ? 'Your chat is connected' : 'Your chat is connected again'),
  line: (x) => {
    const [c, versions, footage] = [counts(x), counts({ versions: x.versions }), counts({ ...x, versions: 0 })];
    if (x.reading && footage) return `cut0 ${versions && `read ${versions} and `}is reading ${footage} from ${x.folder}.`;
    return c ? `cut0 read ${c} from ${x.folder}.` : `Versions your chat saves in ${x.folder} appear here.`;
  },
  // How far it is, under the line that says what is being read.
  reading: (line) => line.replace(/^Reading in, /, ''), outside: (a) => `${counts(a).replace(' ', ' more ')} ${a.clips + a.stills === 1 ? 'is' : 'are'} in ${listed(a.from)}, outside this folder.`,
  readIn: (a) => `Add ${counts(a)} from ${listed(a.from)}`, undo: 'Undo', keep: 'Close', undoing: 'Undoing', busy: 'Adding',
};
