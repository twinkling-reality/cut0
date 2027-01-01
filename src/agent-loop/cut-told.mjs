// What cut0 says of a whole cut to whoever asks for it by its name (cut0 check lake-v2): where one song gives way to another, each place in
// sentences with its seconds, then what is to be put right first, and where the rest stands. It is the answer of the cut's own address
// (problems-cut.mjs), so nothing here is measured and nothing is said that is not there.
import { problemsAt } from '../problems.mjs';
import { fitting, plain } from './words.mjs';

// A whole film is more than one version of a part, and somebody waits for it.
const MOST_CUT = 9000;
const MOST_FIRST = 2400;
const why = (said) => said.replace(/^(?:in part|not checked): /, '');

export function cutSays(project, r) {
  const changes = (r.song_changes ?? []).map((x) => `- ${plain(x.says)}`); const first = r.problems.filter((x) => x.blocking).map((x) => `- ${x.at_s === undefined ? '' : `At ${x.at_s} s: `}${plain(x.says)}`);
  const now = fitting(first, MOST_FIRST); const songs = fitting(changes, MOST_CUT - now.lines.join('\n').length); const of = r.checked['song changes'];
  return [
    `cut0 checked ${plain(r.line)}`,
    ...(songs.lines.length ? ['Where one song gives way to another:', ...songs.lines, ...(songs.left ? [`- ${songs.left} more stand there too.`] : [])] : of === 'checked' ? ['No song gives way to another in it.'] : []),
    ...(of && of !== 'checked' ? [`${of.startsWith('in part') ? 'Not measured' : 'Where its songs change is not known'}: ${why(of)}.`] : []),
    ...(now.lines.length ? [`To put right first${now.left ? ` (${now.lines.length} of ${first.length})` : ''}:`, ...now.lines] : []),
    `All of it, each with its source: ${problemsAt(encodeURIComponent(project), encodeURIComponent(r.version))}`,
  ].join('\n');
}
