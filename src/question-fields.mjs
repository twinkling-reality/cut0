// The fields of a question that say what it plays (docs/reference/story.md, "What a question plays"),
// and the words that send an agent to the right one. What they play: question-media.mjs.

// The most ranges a question names as what it is about.
export const MOST_ABOUT = 4;

const ANSWER = 'An answer says what it plays with media: [{"asset", "in", "out"}], or with song: {"asset", "song_in", "at"} to hear a song under the pictures the question is about (song_in: seconds into the song; at: seconds into those pictures where it starts).';
const RIGHT = {
  decision: `What the question itself is about goes in about: [{"asset", "in", "out"}]. ${ANSWER} Both go inside the answer's own entry in options.`,
  option: ANSWER,
  version: `What the question a version waits on is about goes in held_about: [{"asset", "in", "out"}], beside held. ${ANSWER} Both go inside the answer's own entry in held_options.`,
};
const PLAYED = /^(media|medias|clip|clips|shot|shots|range|preview|previews|song|songs|sound|audio|video|play|plays|asset|about|held_about|held_media|held_song)$/;
// The problems of one record, those about a field that plays something put in the wrong place saying
// the right one. kind: 'decision', 'option' or 'version'.
export const pointedRight = (problems, kind) => problems.map((p) => (p.code === 'unknown-field' && PLAYED.test(p.field.split('.').at(-1)) ? { ...p, fix: `${p.fix.split('. Accepted')[0]}. ${RIGHT[kind]}` } : p));
