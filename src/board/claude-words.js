// The words of connecting Claude once, and of what cut0 took in by itself (claude-once.js). Nothing here draws.
const n = (many, one) => `${many.toLocaleString('en-US')} ${one}${many === 1 ? '' : 's'}`;
const listed = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const counts = (x) => listed([x.versions && n(x.versions, 'version'), x.clips && n(x.clips, 'clip'), x.stills && n(x.stills, 'picture')].filter(Boolean));

export const ONCE = {
  title: 'Connect Claude to cut0', line: 'One press, for every chat and every film from now on.', yes: 'Connect Claude', busy: 'Connecting', other: 'Add footage without Claude',
  done: 'Claude is connected', say: 'Say "use cut0" in a chat of Claude Code. Its film opens here by itself.',
  among: 'One press connects every chat of Claude Code, now and later.', then: 'Its film then opens here by itself.',
  failed: 'cut0 could not be reached. Nothing was changed.',
};
export const TOOK = {
  head: (x) => (x.made ? 'Your chat is connected' : 'Your chat is connected again'),
  line: (x) => { const c = counts(x); return c ? `cut0 took in ${c} from ${x.folder}.` : `What it makes in ${x.folder} appears here.`; },
  reading: (line) => `${line}.`, outside: (a) => `${counts(a)} ${a.clips + a.stills === 1 ? 'is' : 'are'} in ${listed(a.from)}, outside that folder.`,
  readIn: (a) => `Read in ${counts(a)} from ${listed(a.from)}`, undo: 'Undo', keep: 'Close', undoing: 'Undoing', busy: 'Adding',
};
