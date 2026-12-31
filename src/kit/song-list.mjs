// cut0 kit song --names: the songs of the film with their files, beside the ids that cut0://song has for them. A file is named here, in the
// film's own folder, and in no answer that goes through the door.
import { createGraphDoor } from '../door-graph.mjs';
import { createSongEars } from '../song-ears.mjs';
import { formatClock } from '../clock.mjs';

export function songListIn(store, project) {
  const { songs, short, unread, followed } = createSongEars({ store }).list(project, createGraphDoor({ store }).reader()); const files = songs.filter((s) => !s.page);
  const out = files.map((s) => ({ song: s.ref, file: s.file ?? s.name, seconds: Math.round(s.seconds * 100) / 100, measured: s.measured, ...(s.measured ? { beats_a_minute: s.counts?.beats_a_minute ?? null, sung_percent: s.counts?.sung_percent ?? null } : { why: s.why }), ...(s.also.length ? { also: s.also } : {}), ...(s.same_sound_as ? { same_sound_as: s.same_sound_as.ref } : {}) }));
  const told = (s) => [s.song, formatClock(s.seconds, { floor: true }), ...(s.measured ? [s.beats_a_minute ? `${s.beats_a_minute} beats a minute` : 'tempo not known', s.sung_percent === null ? 'singing not known' : s.sung_percent ? `${s.sung_percent}% sung` : 'nobody heard singing'] : [s.why]), s.file, ...(s.also ?? []).map((f) => `the same file: ${f}`), ...(s.same_sound_as ? [`the same sound as ${s.same_sound_as}`] : [])].join(' · ');
  const line = [out.length ? `${out.length} song${out.length === 1 ? '' : 's'} of ${project}. Each goes by its id, its file name or its path.` : `${project} has no songs yet. ${followed ? 'Put the audio files, each at least 30 s long, into a folder called songs in this folder: cut0 finds them within seconds.' : 'cut0 follows no work folder of it. The owner turns the folder on in cut0, under Settings, and the audio files go into a folder called songs in it.'}`, ...out.map(told), ...unread.map((u) => `Not read: ${u.file}, ${u.why}.`), ...(short ? [`Left out: ${short} sound${short === 1 ? '' : 's'} shorter than 30 s.`] : [])].join('\n');
  return { project, songs: out, not_read: unread, shorter_than_30_s: short, line };
}
