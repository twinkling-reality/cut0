// What ingest needs of this Mac, named once: `cut0 doctor` (doctor.mjs) lists these needs and says
// these fixes, and a step of ingest that one of them stopped says the same (ingest/why.mjs). Only
// words here and no import, so it loads on an older Node too.
//
//   name   the need as the doctor lists it
//   when   each way it is not there: `say` a few words with no path in them, `fix` the exact command
//          or step that fixes it, `row` fewer words still where `say` is too long for a folder's row
//   now    said of steps it stopped, once it is there
const UPDATE_MACOS = 'Update macOS: System Settings > General > Software Update.';
const UPDATE_TOOLS = 'Update Xcode or the Command Line Tools: System Settings > General > Software Update.';
const program = (name) => ({
  name,
  when: { missing: { say: `${name} is missing`, fix: 'brew install ffmpeg' }, broken: { say: `${name} does not run`, fix: 'brew reinstall ffmpeg' } },
  now: `${name} is here now`,
});

const unbuilt = { say: 'cut0\'s footage reader is not built', row: 'Footage reader not built' };

export const NEEDS = Object.freeze({
  ffmpeg: program('ffmpeg'),
  ffprobe: program('ffprobe'),
  disk: {
    name: 'Free space',
    when: { missing: { say: 'The disk is almost full', fix: 'Free some space on that disk, or keep the data on a bigger one: --data <folder>.' } },
    now: 'the disk has space now',
  },
  macos: {
    name: 'macOS',
    when: { missing: { say: 'macOS is too old', fix: UPDATE_MACOS }, other: { say: 'This is not a Mac', fix: 'Run cut0 on a Mac.' }, unread: { say: 'macOS version unknown', fix: 'Run sw_vers -productVersion by hand to see why.' } },
    now: 'macOS is new enough now',
  },
  tools: {
    name: 'Developer tools',
    when: { missing: { say: 'No developer tools', fix: 'xcode-select --install' }, old: { say: 'Developer tools too old', fix: UPDATE_TOOLS }, other: { say: 'No Swift compiler', fix: 'Run cut0 on a Mac.' } },
    now: 'the developer tools are here now',
  },
  extractor: {
    name: 'Footage reader',
    when: { missing: { ...unbuilt, fix: 'Fix macOS and Developer tools above, then run cut0 doctor again.' }, broken: { ...unbuilt, fix: UPDATE_TOOLS }, slow: { ...unbuilt, fix: 'Building it took more than 20 minutes, as this Mac has much to do: try again when it has less.' } },
    now: 'the footage reader is built now',
  },
});
export const STEP_NEEDS = Object.freeze(Object.keys(NEEDS));
// What a need says when it is not there, the first way unless another is named.
export const needSaid = (id, how = 'missing') => NEEDS[id].when[how] ?? NEEDS[id].when.missing;
