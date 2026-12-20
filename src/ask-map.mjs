// What an agent can ask cut0, by what it wants to do: the one list the read tool's text, the start
// instructions and cut0://ask are all made from. A new kind of address is added here, or the test
// (ask-map.test.mjs) fails: an address nobody is told of is an answer nobody gets.
// Each line: the call, then what it answers. <p> is the project, <v> a version, <s> a scene or part.
export const ASK = Object.freeze([
  { want: 'start, or go on', ask: [
    ['lane_resume', 'who you are here, your work, and what the owner said since'],
    ['brief', 'the rules to follow, what must stay as it is, open questions; with scene: for one part'],
    ['cut0://projects', 'the projects'],
    ['cut0://project/<p>', 'its clips, ingest and exports: long'],
    ['cut0://skill', 'how to work with cut0'],
    ['cut0://ask/<tool>', 'all a tool takes and what it does with it; /<field> for the exact shape of one field, such as cut0://ask/propose/branches'],
  ] },
  { want: 'see the film as it stands', ask: [
    ['cut0://story/<p>', 'every part in order, its versions, how many things are wrong with each; /<s> for one part'],
    ['cut0://explain/<p>/<v>', 'what the film or a version is doing and why'],
    ['cut0://scene/<p>/<s>', 'one part laid out item by item'],
    ['cut0://film/<p>', 'the Final Cut projects last read'],
    ['cut0://branch/<v>', 'one version whole'],
  ] },
  { want: 'find footage', ask: [
    ['cut0://footage/<p>?q=&people=none&time_of_day=&place=', 'shots by the words they are described with, how many people are in them (none, one, two, more; faces=true), when and where; also seen=, sound=, camera_motion=, no_speech=true; view=beats or people; folder=<name> or since=<time>: only clips of that folder, or read in since'],
    ['cut0://footage/<p>?view=laughs', 'the lines that end in a laugh, the cleanest first, with the seconds of both'],
    ['cut0://footage/<p>?view=angles', 'what shows a shot of the film from another side: clips of other cameras at the same moment; version=<v>,<v> for versions, asset=<id> for one clip'],
    ['cut0://footage/<p>?view=takes', 'what two cameras filmed together, and how far each camera\'s clock was off; view=retakes: what one camera filmed again, and what differs'],
    ['cut0://moments/<p>?limit=10', 'the best moments not yet in the film, with setup, peak and payoff; in_film=true for those in it'],
    ['find', 'the shots that fit what you say in 3 to 5 ways (phrasings), with the owner\'s rules beside them'],
    ['cut0://speech/<p>?q=', 'what is said, where the owner shares it'],
    ['cut0://ledger/<p>?view=unused', 'what each version already uses, and what none does'],
    ['cut0://people-moments/<p>', 'who is in each moment'],
    ['cut0://places/<p>', 'where each clip was shot'],
    ['cut0://asset/<id>', 'one clip'],
    ['cut0://range/<asset>/<in>-<out>', 'what was measured in a range of it'],
  ] },
  { want: 'show or see footage', ask: [
    ['show_footage', 'clips that play for the person in the chat, with your reasons: in place of any contact sheet'],
    ['preview', 'a short clip for a post on the board'],
    ['look_at_frames', 'a few still pictures for your own eyes, where the owner allows it'],
    ['frame_lookup', 'which clip and time a screenshot or a photo of the screen shows'],
  ] },
  { want: 'cut to music', ask: [
    ['cut0://song-maps/<p>', 'real starts, beats, sections, vocal entries, and the joins between parts'],
    ['cut0://assemble/<p>/<song>', 'a first cut on the beat, to start from'],
    ['cut0://references/<p>', 'shot lengths and beat share of the reference videos'],
  ] },
  { want: 'check a version', ask: [
    ['cut0://problems/<p>/<v>', 'everything wrong with it: what blocks first, each with its source'],
    ['cut0://shots/<p>/<v>', 'its shots in order, with the crop for upright clips'],
    ['cut0://compare/<p>/<a>/<b>', 'what changed between two versions'],
    ['cut0://edit-table/<p>/<v>', 'its rows, as they go to Final Cut'],
    ['cut0://continuity/<p>?version=<v>', 'the cut checks, with the clips on both sides'],
    ['cut0://critic/<p>/<v>', 'the same held against a reference'],
    ['cut0://taste/<p>/<v>', 'the owner\'s taste checks'],
    ['cut0://export-checks/<p>?version=<v>', 'the finished movie: silence, black, loudness'],
    ['cut0://movie-compare/<p>/<v>', 'what really changed in the movie'],
    ['cut0://readback/<p>/<v>', 'what Final Cut kept of it'],
    ['cut0://presence/<p>/<v>', 'seconds on screen of each person, place and thing'],
    ['cut0://checks/<p>', 'the owner\'s measured rules'],
    ['cut0://resolve/<p>/<v>?t=', 'which clip plays at a time'],
  ] },
  { want: 'hand it over', ask: [
    ['deliver', 'the film as one movie file to watch, its joins checked'],
    ['export_fcpxml', 'a version as a file to open in Final Cut Pro'],
  ] },
  { want: 'hear the owner', ask: [
    ['board_inbox', 'answers, comments and verdicts since you last asked'],
    ['cut0://notes/<p>', 'the notes on the film, open and answered'],
    ['cut0://precedents/<p>', 'every rule, pick and no; /<s> for one part'],
    ['cut0://history/<p>/<s>', 'each version of a part, what the owner said of it and which rules it broke'],
    ['cut0://acts/<p>', 'what the owner did: shots kept, parts locked, versions picked, each with its numbers, and how long the shots they keep are'],
    ['cut0://learning/<p>', 'whether their rules are broken less often, version by version, and what they had to say twice'],
    ['cut0://heard/<p>', 'what the owner typed in a followed chat, where they allow it'],
    ['cut0://vocabulary', 'the owner\'s words, for phrasings'],
  ] },
  { want: 'know more of a clip or a film', ask: [
    ['cut0://facts/<p>?asset=', 'every time-ranged fact, measured or told'],
    ['cut0://speech-meta/<p>', 'when someone speaks, and to whom, without the words'],
    ['cut0://flags/<p>', 'number plates, signs, private talk, strangers: proposals'],
    ['cut0://faces/<p>?clip=', 'who is in a clip, and where else they are: surely, or only likely; ?person= for somebody known'],
    ['cut0://levels/<p>', 'the identity, outlet and person the work belongs to'],
  ] },
  { want: 'mend what was measured', ask: [
    ['cut0://coverage/<p>', 'what was analysed and what is missing'],
    ['cut0://analyzers/<p>', 'which analyser measured what'],
    ['cut0://copies/<p>', 'copies of the same clip'],
    ['cut0://batches/<p>', 'long jobs and how far they are'],
    ['cut0://limits', 'how much one proposal or export carries'],
  ] },
  { want: 'open a record by its id', ask: [
    ['cut0://<kind>/<id>', 'observation, claim, post, run, export, decision, precedent, concept, step, guide, identity, outlet, bible, role, arc, series, setup, payoff, fact, override, reference, lift, conflict'],
    ['cut0://concepts', 'the editing concepts; as Markdown: cut0://md/glossary'],
    ['cut0://identities', 'the identities films belong to'],
    ['cut0://roles', 'the agent roles known so far'],
    ['cut0://skills', 'the skills the owner keeps'],
    ['cut0://md/<p>/brief', 'as Markdown; also /precedents, /decisions, /bible'],
  ] },
]);

// Every kind of address named above.
export function kindsAsked() {
  const out = new Set();
  for (const { ask } of ASK) {
    for (const [call, what] of ask) {
      for (const m of `${call} ${what}`.matchAll(/cut0:\/\/([a-z][a-z-]*)/g)) out.add(m[1]);
      if (call === 'cut0://<kind>/<id>') for (const k of what.split(', ')) out.add(k);
    }
  }
  return out;
}

// The read tool's text: the addresses by what they are for, without what each answers.
const short = (call) => call.replace('cut0://', '').replace(/\?.*$/, '');
export const ASK_LINE = ASK.map(({ want, ask }) => {
  const named = ask.filter(([c]) => c.startsWith('cut0://'));
  return named.length ? `${want}: ${[...new Set(named.map(([c, what]) => (c === 'cut0://<kind>/<id>' ? `<kind>/<id> (${what})` : short(c))))].join(', ')}` : null;
}).filter(Boolean).join('. ');

export const askMap = () => ({
  uri: 'cut0://ask',
  ask: ASK.map(({ want, ask }) => ({ want, ask: Object.fromEntries(ask) })),
  line: 'What you can ask, by what you want to do. <p> is the project, <v> a version (branch id), <s> a scene or part. A name without cut0:// is a tool; the rest are addresses for read.',
});
