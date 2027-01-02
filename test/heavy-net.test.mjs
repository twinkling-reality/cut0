// Nothing heavy goes past the gate of This Mac: every place in cut0 that starts a program of its own is
// known here, and puts it in the job it works for (adopt) or is said to be no heavy work, and why. A new
// one fails this test until its place is found. What a running cut0 starts outside all jobs is caught
// in heavy-daemon.test.mjs, and over the whole suite with CUT0_STRAYS (heavy-net.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

// The starts of each file that are not put in a job where they stand, each with the reason.
const KNOWN = {
  'src/backup.mjs': ['one copy of the log at a time, in under 100 MB of memory for a million events: it is made each night and before an update, also while heavy work waits or is stopped'],
  'src/batches/limits.mjs': ['reads what macOS says, for a moment'],
  'src/cli-chat.mjs': ['asks Claude Code to keep the tools of cut0 for a chat, for a moment, with a time limit'],
  'src/clip-marks-read.mjs': ['a thread that looks at the frames of one clip in its ingest job, with a limit of its own to its memory'],
  'src/clip-read.mjs': ['a thread that looks at the frames of one clip in its ingest job, with a limit of its own to its memory'],
  'src/clock-work.mjs': ['a thread that looks for clocks that are off: one at a time inside heavy.run, with a limit of its own to its memory and its time'],
  'src/demo.mjs': ['the example film of `cut0 demo`: a few small clips, made once by hand'],
  'src/doctor-probes.mjs': ['asks a tool for its version, with a time limit'],
  'src/extract.mjs': [
    'lsof, for a moment',
    'a worker that stays: each clip it works on puts it in that clip\'s job',
    'a worker that stays: each request puts it in the job it is for',
    'asks for the path of one open file',
  ],
  'src/fcp/export-job.mjs': ['a thread with a limit of its own memory, asked for through the gate (door.mjs)'],
  'src/fcp/guides.mjs': ['a thread with a limit of its own memory'],
  'src/film-shape-read.mjs': ['a thread with a limit of its own memory and of its time, asked for through the gate (heavy.answer)'],
  'src/folder-lock.mjs': ['lsof, for a moment'],
  'src/heard-thread.mjs': ['a thread that works out who speaks and what was said in one clip, in its ingest job, and ends with it'],
  'src/heavy/places.mjs': ['ps, for a moment'],
  'src/heavy/run.mjs': ['the command of `cut0 run`, put in its job once it is started'],
  'src/heavy/watch.mjs': ['the watcher itself'],
  'src/keep-awake.mjs': ['caffeinate, which does nothing but wait'],
  'src/kept-over.mjs': ['a thread that reads the records of one large film ahead for whoever waits for it, with a limit of its own to its memory and its time'],
  'src/kit/clock.mjs': ['draws the ten digits of the clock once for a film, for a moment, with a time limit'],
  'src/kit/pages.mjs': ['draws the names on the picture sheets, for a moment, with a time limit'],
  'src/kit/song-ways.mjs': ['a thread that listens to a song while a film is laid: one at a time in the whole program, a few seconds of work, with a time limit'],
  'src/links-kept.mjs': ['a thread that puts the links of one film together from its records, one at a time, or in an ingest job (ingest/handlers/links.mjs), with a limit of its own to its memory and its time'],
  'src/listen-browser.mjs': ['the browser of a listen: one at a time, with a time limit'],
  'src/listen-guard.mjs': ['ps, for a moment', 'the browser of a listen'],
  'src/listen.mjs': ['the sound of a listen: one at a time, with a time limit', 'the sound of a listen', 'the sound of a listen'],
  'src/made-work.mjs': ['a thread that compares prints and starts nothing: one at a time inside heavy.run, with a limit of its own to its memory, and all it wants decoded is decoded there'],
  'src/room.mjs': ['goes through the folders of one film once a day for how much room they take, and opens none of the files', 'tmutil, for a moment, with a time limit'],
  'src/runner.mjs': ['an agent: runs have limits of their own'],
  'src/setup/programs.mjs': ['ps, for a moment'],
  'src/starting-page.mjs': ['a small server that answers while cut0 opens a long log, and ends with that'],
  'src/store-parts.mjs': ['threads that read the log at a start'],
  'src/visual-search.mjs': ['a worker that stays: each request puts it in the job it is for'],
};
const START = /(?<![\w.])(?:spawn|spawnSync|execFile|execFileSync|spawnFn|execFileP|exec|execSync|fork)\(|new Worker\(/;
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(dir, f)).sort();

test('every place in cut0 that starts a program puts it in its job, or is known here with the reason', () => {
  const wrong = [];
  const seen = new Set();
  for (const f of [...files('src'), ...files('bin')]) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (!/node:child_process|node:worker_threads/.test(text)) continue;
    const code = text.split('\n').map((l) => l.replace(/^\s*\/\/.*$/, ''));
    const open = [];
    let starts = 0;
    code.forEach((l, i) => {
      if (!START.test(l) || /^\s*(?:export )?(?:async )?function /.test(l)) return;
      starts++;
      // Put in its job where it stands: within the call and the lines right after it.
      if (!code.slice(i, i + 18).some((x) => /(?<![\w.])adopt\(/.test(x))) open.push(i + 1);
    });
    const known = KNOWN[f] ?? [];
    if (known.length) seen.add(f);
    if (!starts && /node:child_process/.test(text)) wrong.push(`${f} takes node:child_process and starts nothing by a name this test knows: add that name to START.`);
    if (open.length !== known.length) {
      wrong.push(`${f} starts ${open.length} outside a job${open.length ? `, at line ${open.join(', ')}` : ''}, and ${known.length} known here. If it is heavy, put adopt(child) from src/heavy/job.mjs right after it and start it inside heavy.run or an ingest job; if it is not, say why in test/heavy-net.test.mjs.`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(Object.keys(KNOWN).filter((f) => !seen.has(f) && !fs.existsSync(path.join(ROOT, f))), [], 'known here, and no more there');
});

// ffmpeg and the models join the job that is under way by themselves (media-run.mjs), if there is one. So
// each file that asks for them is known with what opens the job it works in.
const IN_JOB = {
  'src/clip-marks-read.mjs': 'ingest jobs (ingest/handlers/shots.mjs)',
  'src/clip-read.mjs': 'ingest jobs (ingest/handlers/shots.mjs)',
  'src/copy-look.mjs': 'ingest jobs (ingest/handlers/copy.mjs)',
  'src/damaged.mjs': 'ingest jobs (ingest/handlers/vision.mjs)',
  'src/deliver.mjs': 'names the tool only',
  'src/deliver/check.mjs': 'the film file (deliver.mjs)',
  'src/deliver/join.mjs': 'the film file (deliver.mjs)',
  'src/deliver/own.mjs': 'the film file (deliver.mjs)',
  'src/deliver/sound.mjs': 'the film file (deliver.mjs)',
  'src/demo.mjs': 'none: see above',
  'src/export-checks.mjs': 'the checks of a movie (work-folders/follower.mjs) and of a film file',
  'src/extract.mjs': 'ingest jobs, and frame lookups (frame-lookup.mjs)',
  'src/film-shape-read.mjs': 'none: the sound alone of one movie, about a second for a quarter of an hour of it, and once',
  'src/film-sound.mjs': 'heavy.run (hear), for one cut at a time',
  'src/frames.mjs': 'pictures for an agent, in its own heavy.answer',
  'src/ingest/handlers/audio.mjs': 'ingest jobs',
  'src/ingest/second-look.mjs': 'the ingest job that failed for the clip',
  'src/inside-picture.mjs': 'heavy.run (made-work.mjs), one piece at a time',
  'src/inside-sound.mjs': 'heavy.run (made-work.mjs), one piece at a time, and for the songs of one film the command that hands over its list (kit/used.mjs)',
  'src/kit/as-before.mjs': 'the cut held against the one before it, in the kit preview/send invoked under cut0 run',
  'src/kit/as-sent.mjs': 'the finished file held against the cut that was sent, in the kit export invoked under cut0 run',
  'src/kit/clock.mjs': 'the clock of the phone copy, in the film-kit preview/send invoked under cut0 run',
  'src/kit/helpers.mjs': 'CLI film-kit helpers invoked under cut0 run',
  'src/kit/join.mjs': 'the parts of a kit preview, export or try joined, in the command that was invoked under cut0 run',
  'src/kit/pages.mjs': 'none: the picture sheets of kit begin and kit shots, four at the most, made of single stills in the command itself',
  'src/kit/phone.mjs': 'the copy for a phone, in the kit preview/send invoked under cut0 run',
  'src/kit/preview.mjs': 'CLI film-kit preview/send invoked under cut0 run',
  'src/kit/render-part.mjs': 'CLI film-kit part renderer invoked under cut0 run',
  'src/kit/sheets.mjs': 'the picture sheets of kit footage --sheets, which the guide has invoked under cut0 run',
  'src/kit/song-cut.mjs': 'none: a song at another length written once as a sound file, a few seconds',
  'src/kit/voice-clean.mjs': 'CLI film-kit helpers invoked under cut0 run',
  'src/kit/voices.mjs': 'none: the sound alone of what is heard with a line, 4 at a time, about a second for a film of 17 lines',
  'src/media-run.mjs': 'where ffmpeg is started',
  'src/media.mjs': 'the job of whoever asks for a copy, a picture or what is in a file',
  'src/movie-compare.mjs': 'the checks of a movie (work-folders/follower.mjs)',
  'src/on-chip.mjs': 'the job of whoever asks it for a picture',
  'src/picture-against.mjs': 'none: one picture of a made one and of each real one beside it, in the command that compares them (kit/compare.mjs)',
  'src/place-copies.mjs': 'heavy.run (places-kept.mjs), one place at a time',
  'src/place-shape.mjs': 'heavy.run (places-kept.mjs), for the copy that is being made',
  'src/preview-stills.mjs': 'its own heavy.run',
  'src/previews.mjs': 'its own heavy.run',
  'src/sent-compare.mjs': 'compares two sent preview movies via movie-compare.mjs / CLI under cut0 run',
  'src/song-cut-signal.mjs': 'none: the sound alone of one song, a few seconds of work',
  'src/sound-picture.mjs': 'none: 20 seconds of the sound of one file at most, to draw what he looks at',
  'src/speech-faces.mjs': 'ingest jobs (ingest/handlers/mouths.mjs)',
  'src/vlm.mjs': 'ingest jobs',
  'src/without-made.mjs': 'its own heavy.run',
};
test('every file that asks for ffmpeg is known with the job it works in', () => {
  const asks = files('src').filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').some((l) => !/^\s*\/\//.test(l) && /(?<![\w.])ffmpeg\(|(?:run|nicedCmd|execFileP|spawn)\(.*['"]ffmpeg['"]/.test(l)));
  assert.deepEqual(asks.filter((f) => !IN_JOB[f]).map((f) => `${f} asks for ffmpeg: say in test/heavy-net.test.mjs which job it works in (heavy.run, heavy.answer or an ingest job)`), []);
  // What opens its own job does ask the gate.
  for (const f of Object.keys(IN_JOB).filter((x) => /its own heavy/.test(IN_JOB[x]))) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /heavy\.(run|answer)\(/, f);
});
