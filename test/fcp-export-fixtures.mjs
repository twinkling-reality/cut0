// Synthetic FCPXML 1.14 and 1.15 timelines that hold one of each thing an owner's timeline may hold, in the
// element order the DTD gives, for export tests. Times are frames of the sequence's rate unless
// said; media are made-up files, never opened, and every name and word is made up.
import { RATES, onGrid, tv, Q } from '../src/time.mjs';
import { el, el as el0 } from './fcpxml-fixtures.mjs';

// The other rate a medium may have beside the sequence's: mixed rates in one timeline.
const OTHER = { '23.976': '25', 24: '25', 25: '29.97', '29.97': '25', 30: '25', 50: '23.976', '59.94': '25', 60: '29.97' };
const fd = (rate) => tv(onGrid(1, rate));

// A timeline at a rate ("23.976", "25", "29.97", "50", "59.94") with titles, a generator, effects
// with parameters and keyframes, colour, volume with fades, roles and subroles, markers, chapter
// markers, keywords, a transition, a speed change, connected clips in lanes above and below, a
// connected storyline with a transition, a compound clip, a multicam clip, a sync clip, a gap, an
// audition, media at another rate (with conform-rate), at another frame size, and media whose
// timecode starts at 01:00:00:00, and a caption. drop: drop frame timecode (29.97 and 59.94);
// tcStart: the sequence's start, in its frames; version: "1.14", or "1.15" with a keyframe that
// holds (an interpolation 1.15 adds).
export function rich(name, { drop = false, tcStart = 0, version = '1.14' } = {}) {
  const R = RATES[name];
  const O = RATES[OTHER[name]];
  const f = (n) => tv(onGrid(n, R));
  const at = (n) => tv(onGrid(tcStart + n, R)); // a place in the primary storyline
  const hour = new Q(3600n);
  const h = (n) => tv(hour.add(onGrid(n, R))); // m1's own time: its timecode starts at an hour
  const o = (n) => tv(onGrid(n, O)); // m3's own time, at the other rate
  const resources = [
    el('format', { id: 'r1', name: 'FFVideoFormat1080p', frameDuration: fd(R), width: 1920, height: 1080, colorSpace: '1-1-1 (Rec. 709)' }),
    el('format', { id: 'r2', frameDuration: fd(O), width: 1920, height: 1080, colorSpace: '1-1-1 (Rec. 709)' }),
    el('format', { id: 'r3', frameDuration: fd(R), width: 1280, height: 720 }),
    el('asset', { id: 'm1', name: 'interview A', uid: 'UID-M1', start: '3600s', duration: '3600s', hasVideo: '1', format: 'r1', hasAudio: '1', videoSources: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
      el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Footage/A001.mov' }),
      el('metadata', {}, el('md', { key: 'com.apple.proapps.studio.reel', value: 'A001' }))),
    el('asset', { id: 'm2', name: 'interview B', start: '0s', duration: '3600s', hasVideo: '1', format: 'r1', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
      el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Footage/B001.mov' })),
    el('asset', { id: 'm3', name: 'b-roll other rate', start: '0s', duration: '3600s', hasVideo: '1', format: 'r2', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
      el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Footage/C001.mov' })),
    el('asset', { id: 'm4', name: 'phone 720p', start: '0s', duration: '3600s', hasVideo: '1', format: 'r3', hasAudio: '1', audioSources: '1', audioChannels: '1', audioRate: '44100' },
      el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Footage/IMG_0001.mov' })),
    el('asset', { id: 'm5', name: 'song', start: '0s', duration: '600s', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
      el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Footage/song.wav' })),
    el('effect', { id: 'e1', name: 'Basic Title', uid: '.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti' }),
    el('effect', { id: 'e2', name: 'Cross Dissolve', uid: 'FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265' }),
    el('effect', { id: 'e3', name: 'Gaussian Blur', uid: 'FFGaussianBlur' }),
    el('effect', { id: 'e4', name: 'Custom', uid: '.../Generators.localized/Solids.localized/Custom.localized/Custom.motn' }),
    el('effect', { id: 'e5', name: 'Color Board', uid: 'FFCorrectorColorBoard' }),
    el('effect', { id: 'e6', name: 'Channel EQ', uid: 'FFAudioUnitEffect' }),
    el('media', { id: 'r10', name: 'compound one', uid: 'UID-COMPOUND' },
      el('sequence', { format: 'r1', duration: f(200), tcStart: '0s', tcFormat: 'NDF', audioLayout: 'stereo', audioRate: '48k' },
        el('spine', {}, el('asset-clip', { ref: 'm2', offset: '0s', name: 'inside', start: f(500), duration: f(200), format: 'r1', tcFormat: 'NDF' })))),
    el('media', { id: 'r11', name: 'multicam one', uid: 'UID-MULTICAM' },
      el('multicam', { format: 'r1', tcStart: '0s', tcFormat: 'NDF' },
        el('mc-angle', { name: 'Cam A', angleID: 'ANGLE-A' }, el('asset-clip', { ref: 'm2', offset: '0s', name: 'cam a', duration: f(400), format: 'r1', tcFormat: 'NDF' })),
        el('mc-angle', { name: 'Cam B', angleID: 'ANGLE-B' }, el('asset-clip', { ref: 'm4', offset: '0s', name: 'cam b', duration: f(400), format: 'r3', tcFormat: 'NDF' })))),
  ];
  const marker = (n, value, extra = {}) => el('marker', { start: n, duration: fd(R), value, ...extra });
  const spine = [
    // a clip of media that starts at 01:00:00:00, with its roles, a fade, an effect with
    // keyframes, a title above it, music below it, markers and a keyword
    el('asset-clip', { ref: 'm1', offset: at(0), name: 'opening', start: h(20), duration: f(100), format: 'r1', tcFormat: drop ? 'DF' : 'NDF', audioRole: 'dialogue.dialogue-1', videoRole: 'video.interviews' },
      el('adjust-transform', { position: '0 0', scale: '1.1 1.1', anchor: '0 0' }),
      el('adjust-volume', { amount: '-6dB' }, el('param', { name: 'amount' }, el('fadeIn', { type: 'easeIn', duration: f(5) }), el('fadeOut', { type: 'easeOut', duration: f(8) }))),
      el('title', { ref: 'e1', lane: '1', offset: h(30), name: 'lower third', start: '3600s', duration: f(40), role: 'titles.english' },
        el('param', { name: 'Position', key: '9999/999166631/999166633/1/100/101', value: '0 -400' }),
        el('param', { name: 'Flatten', key: '999/999166631/999166633/2/351', value: '1' }),
        el('text', {}, el('text-style', { ref: 'ts1' }, 'A made-up name &amp; title')),
        el('text-style-def', { id: 'ts1' }, el('text-style', { font: 'Helvetica Neue', fontSize: '63', fontFace: 'Medium', fontColor: '1 1 1 1', alignment: 'center' }))),
      el('asset-clip', { ref: 'm5', lane: '-1', offset: h(20), name: 'music bed', start: '10s', duration: f(90), audioRole: 'music.score' },
        el('adjust-volume', { amount: '-12dB' }),
        el('filter-audio', { ref: 'e6', name: 'Channel EQ' }, el('param', { name: 'Gain', key: '1', value: '3' }))),
      marker(h(40), 'made-up note', { completed: '0' }),
      el('chapter-marker', { start: h(50), duration: fd(R), value: 'Chapter one', posterOffset: '0s' }),
      el('keyword', { start: h(20), duration: f(100), value: 'interview, opening' }),
      el('filter-video', { ref: 'e3', name: 'Gaussian Blur' },
        el('param', { name: 'Amount', key: '9999/gaussianBlur/amount', value: '12' },
          el('keyframeAnimation', {}, el('keyframe', { time: h(20), value: '0' }), el('keyframe', { time: h(40), value: '20', interp: version === '1.15' ? 'hold' : 'ease' }))))),
    el('transition', { name: 'Cross Dissolve', offset: at(95), duration: f(10) },
      el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }, el('param', { name: 'Look', key: '1', value: '11 (Video)' })),
      el('filter-audio', { ref: 'e6', name: 'Audio Crossfade' })),
    // media at another rate, conformed
    el('asset-clip', { ref: 'm3', offset: at(100), name: 'b-roll', start: o(48), duration: f(80), format: 'r2', tcFormat: 'NDF' },
      el('conform-rate', { scaleEnabled: '0', srcFrameRate: OTHER[name] === '23.976' ? '23.98' : OTHER[name] }),
      el('filter-video', { ref: 'e5', name: 'Color Board' }, el('param', { name: 'Color', key: '1', value: '0.1 0.2' }), el('param', { name: 'Saturation', key: '2', value: '1.05' }))),
    // a gap with a generator connected to it
    el('gap', { name: 'Gap', offset: at(180), start: '3600s', duration: f(30) },
      el('video', { ref: 'e4', lane: '1', offset: '3600s', name: 'solid', start: '3600s', duration: f(30) }, el('param', { name: 'Color', key: '9999/1', value: '0.2 0.3 0.4' }))),
    el('title', { ref: 'e1', offset: at(210), name: 'card', start: '3600s', duration: f(40) },
      el('text', {}, el('text-style', { ref: 'ts2' }, 'Made-up card')),
      el('text-style-def', { id: 'ts2' }, el('text-style', { font: 'Futura', fontSize: '90' }))),
    // a compound clip, a multicam clip and a sync clip
    el('ref-clip', { ref: 'r10', offset: at(250), name: 'compound one', start: f(20), duration: f(50) }),
    el('mc-clip', { ref: 'r11', offset: at(300), name: 'multicam one', start: f(10), duration: f(50) },
      el('mc-source', { angleID: 'ANGLE-A', srcEnable: 'video' }), el('mc-source', { angleID: 'ANGLE-B', srcEnable: 'audio' })),
    el('sync-clip', { offset: at(350), name: 'synced', start: f(100), duration: f(50), tcFormat: 'NDF' },
      el('asset-clip', { ref: 'm2', offset: f(100), name: 'sync picture', start: f(100), duration: f(50), format: 'r1', tcFormat: 'NDF', audioRole: 'dialogue' }),
      el('asset-clip', { ref: 'm5', lane: '-1', offset: f(100), name: 'sync sound', start: '20s', duration: f(50) })),
    // an audition: its first clip is the one picked
    el('audition', { offset: at(400) },
      el('asset-clip', { ref: 'm2', name: 'take 2', start: f(900), duration: f(40), format: 'r1', tcFormat: 'NDF' }),
      el('asset-clip', { ref: 'm2', name: 'take 1', start: f(700), duration: f(40), format: 'r1', tcFormat: 'NDF' })),
    // half speed
    el('asset-clip', { ref: 'm2', offset: at(440), name: 'slow', start: '0s', duration: f(50), format: 'r1', tcFormat: 'NDF' },
      el('timeMap', { preservesPitch: '0' }, el('timept', { time: '0s', value: tv(onGrid(1200, R)), interp: 'linear' }), el('timept', { time: f(100), value: tv(onGrid(1250, R)), interp: 'linear' }))),
    // another frame size, with a connected storyline of two clips and a transition, lane 2
    el('asset-clip', { ref: 'm4', offset: at(490), name: 'phone', start: f(10), duration: f(50), format: 'r3', tcFormat: 'NDF' },
      el('spine', { lane: '2', offset: f(15) },
        el('asset-clip', { ref: 'm2', offset: f(0), name: 'story a', start: f(2000), duration: f(20), format: 'r1', tcFormat: 'NDF' }),
        el('transition', { name: 'Cross Dissolve', offset: f(16), duration: f(8) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' })),
        el('asset-clip', { ref: 'm2', offset: f(20), name: 'story b', start: f(2100), duration: f(20), format: 'r1', tcFormat: 'NDF' }))),
    el('asset-clip', { ref: 'm2', offset: at(540), name: 'last', start: f(3000), duration: f(60), format: 'r1', tcFormat: 'NDF', enabled: '1' },
      el('adjust-crop', { mode: 'trim' }, el('trim-rect', { left: '2', right: '2' })),
      el('adjust-blend', { amount: '0.8', mode: 'Screen' }),
      el('caption', { lane: '3', offset: f(3005), name: 'made-up caption', start: '3600s', duration: f(20), role: 'iTT?captionFormat=ITT.en' },
        el('text', { placement: 'bottom' }, el('text-style', { ref: 'ts3' }, 'A made-up caption')),
        el('text-style-def', { id: 'ts3' }, el('text-style', { font: '.AppleSystemUIFont', fontSize: '13', fontColor: '1 1 1 1', backgroundColor: '0 0 0 1' }))),
      marker(f(3010), 'another made-up note')),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '',
    el('fcpxml', { version },
      el('resources', {}, ...resources),
      el('library', { location: 'file:///Volumes/Work/Made%20Up.fcpbundle/' },
        el('event', { name: 'Made-up event', uid: 'UID-EVENT' },
          el('project', { name: 'Made-up project', uid: 'UID-PROJECT', modDate: '2026-01-01 10:00:00 +0000' },
            el('sequence', { format: 'r1', duration: f(600), tcStart: tv(onGrid(tcStart, R)), tcFormat: drop ? 'DF' : 'NDF', audioLayout: 'stereo', audioRate: '48k' },
              el('spine', {}, ...spine)))),
        el('smart-collection', { name: 'Projects', match: 'all' }, el('match-clip', { rule: 'is', type: 'project' })))),
    '',
  ].join('\n');
}

// 25 starts at 10:00:00:00, 59.94 drop frame at 01:00:00;00 (frame 215784).
export const RICH_RATES = [['23.976', {}], ['25', { tcStart: 900000 }], ['29.97', { drop: true }], ['50', {}], ['59.94', { drop: true, tcStart: 215784 }]];

// A random timeline at a rate, for the fuzz: clips of media at the project's rate (one whose
// timecode starts at an hour), at another rate (conformed) and of sound alone, gaps and titles in
// the primary storyline with transitions between some of them, connected clips and titles in lanes
// above and below, markers, and now and then a connected storyline. rnd(n) gives 0 to n - 1. Every
// time is on the frames it must be on, and every clip inside its media. styled: titles with a text
// style of their own (an id in the file), generators in the primary storyline and captions above
// it. attach: every clip of the primary storyline has a colour effect and a marker named after it
// ("mark c3"), so a test can see the footage each sits on. sparse: each attribute the DTD lets a
// file leave out is left out now and then (a name, a clip's format, an offset or start of 0s, and a
// gap's or title's start, its own time then counted from 0s).
export function randomTimeline(name, rnd, { drop = false, tcStart = 0, styled = false, attach = false, sparse = false } = {}) {
  const R = RATES[name];
  const O = RATES[OTHER[name]];
  const f = (n) => tv(onGrid(n, R));
  const hour0 = new Q(3600n);
  let hour = hour0;
  // an element's attributes, with what may be left out left out at random when sparse
  const el = (tag, a = {}, ...kids) => {
    if (sparse && !['asset', 'format', 'effect', 'sequence', 'project', 'event', 'media', 'multicam', 'mc-angle', 'mc-source'].includes(tag)) {
      a = { ...a };
      if (a.name !== undefined && tag !== 'filter-video' && tag !== 'param' && rnd(2)) delete a.name;
      if (tag === 'asset-clip' && a.format !== undefined && rnd(2)) delete a.format;
      for (const k of ['offset', 'start']) if (a[k] === '0s' && rnd(2)) delete a[k];
    }
    return el0(tag, a, ...kids);
  };
  // a gap's or title's own time: from an hour, or (sparse, now and then) from 0s with no start
  const base = () => { hour = sparse && rnd(2) ? new Q(0n) : hour0; return hour.n ? { start: '3600s' } : {}; };
  const resources = [
    el('format', { id: 'r1', name: 'FFVideoFormat1080p', frameDuration: fd(R), width: 1920, height: 1080 }),
    el('format', { id: 'r2', frameDuration: fd(O), width: 1920, height: 1080 }),
    el('asset', { id: 'a1', name: 'a', start: '3600s', duration: '600s', hasVideo: '1', format: 'r1', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' }, el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Made/A.mov' })),
    el('asset', { id: 'a2', name: 'b', start: '0s', duration: '600s', hasVideo: '1', format: 'r2', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' }, el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Made/B.mov' })),
    el('asset', { id: 'a3', name: 's', start: '0s', duration: '600s', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' }, el('media-rep', { kind: 'original-media', src: 'file:///Volumes/Made/S.wav' })),
    el('effect', { id: 'e1', name: 'Basic Title', uid: '.../Titles.localized/Basic Title.moti' }),
    el('effect', { id: 'e2', name: 'Cross Dissolve', uid: 'FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265' }),
    ...(styled ? [el('effect', { id: 'e3', name: 'Custom', uid: '.../Generators.localized/Solids.localized/Custom.localized/Custom.motn' })] : []),
    ...(attach ? [el('effect', { id: 'e4', name: 'Color Board', uid: 'FFCorrectorColorBoard' })] : []),
  ];
  // sparse: a compound clip and a multicam clip too, which may leave out their start
  const inner = (n) => tv(hour0.add(onGrid(n, R)));
  if (sparse) {
    resources.push(
      el0('media', { id: 'r10', name: 'compound' }, el0('sequence', { format: 'r1', duration: f(400), tcStart: '0s', tcFormat: 'NDF', audioLayout: 'stereo', audioRate: '48k' },
        el0('spine', {}, el0('asset-clip', { ref: 'a1', offset: '0s', name: 'inside', start: inner(500), duration: f(400), format: 'r1' })))),
      el0('media', { id: 'r11', name: 'multicam' }, el0('multicam', { format: 'r1', tcStart: '0s', tcFormat: 'NDF' },
        el0('mc-angle', { name: 'Cam A', angleID: 'ANGLE-A' }, el0('asset-clip', { ref: 'a1', offset: '0s', name: 'cam a', start: inner(900), duration: f(400), format: 'r1' })))));
  }
  // a medium's own time at frame n of the project from its start (frames of its own rate for b)
  const media = [
    { ref: 'a1', start: (n) => tv(hour0.add(onGrid(n, R))), format: 'r1' },
    { ref: 'a2', start: (n) => tv(onGrid(n, O)), format: 'r2', conform: OTHER[name] === '23.976' ? '23.98' : OTHER[name] },
    { ref: 'a3', start: (n) => tv(onGrid(n, R)) },
  ];
  let n = 0;
  let ts = 0;
  const title = (attrs, ...kids) => {
    const own = attrs.lane === undefined ? (hour.n ? { start: '3600s' } : {}) : { start: '3600s' };
    if (!styled) return el('title', { ref: 'e1', ...own, ...attrs }, el('text', {}, 'made-up words'), ...kids);
    const id = `ts${++ts}`;
    return el('title', { ref: 'e1', ...own, ...attrs }, el('text', {}, el('text-style', { ref: id }, 'made-up words')), el('text-style-def', { id }, el('text-style', { font: 'Helvetica', fontSize: '60' })), ...kids);
  };
  const caption = (attrs) => { const id = `ts${++ts}`; return el('caption', { start: '3600s', role: 'iTT?captionFormat=ITT.en', ...attrs }, el('text', { placement: 'bottom' }, el('text-style', { ref: id }, 'a made-up caption')), el('text-style-def', { id }, el('text-style', { font: '.AppleSystemUIFont', fontSize: '13' }))); };
  const kidsOf = (own0, len) => {
    const out = [];
    for (let k = 0, m = rnd(3); k < m; k++) {
      const at = own0.add(onGrid(rnd(len), R));
      const d = 1 + rnd(40);
      const lane = [1, -1, 2, -2][rnd(4)];
      if (styled && rnd(4) === 0) out.push(caption({ lane: String(Math.abs(lane) + 2), offset: tv(at), name: `cap${++n}`, duration: f(d) }));
      else if (rnd(3) === 0) out.push(title({ lane: String(lane), offset: tv(at), name: `t${++n}`, duration: f(d) }));
      else { const mm = media[lane < 0 ? 2 : rnd(2)]; out.push(el('asset-clip', { ref: mm.ref, lane: String(lane), offset: tv(at), name: `c${++n}`, start: mm.start(100 + rnd(2000)), duration: f(d), ...(mm.format ? { format: mm.format } : {}) }, ...(mm.conform ? [el('conform-rate', { scaleEnabled: '0', srcFrameRate: mm.conform })] : []))); }
    }
    if (rnd(6) === 0) {
      const a = media[0];
      // its clips one after the other, as a storyline plays them
      const first = 10 + rnd(20);
      out.push(el('spine', { lane: String(3 + rnd(2)), offset: tv(own0.add(onGrid(rnd(len), R))) },
        el('asset-clip', { ref: a.ref, offset: '0s', name: `s${++n}`, start: a.start(3000 + rnd(100)), duration: f(first), format: 'r1' }),
        el('asset-clip', { ref: a.ref, offset: f(first), name: `s${++n}`, start: a.start(3200 + rnd(100)), duration: f(10 + rnd(20)), format: 'r1' })));
    }
    return out;
  };
  const marks = (own0, len) => (rnd(3) === 0 ? [el('marker', { start: tv(own0.add(onGrid(rnd(len), R))), duration: fd(R), value: 'made-up' })] : []);
  const spine = [];
  let at = 0;
  let last = null;
  for (let i = 0, m = 3 + rnd(7); i < m; i++) {
    const len = 12 + rnd(100);
    const kind = rnd(6);
    // a transition on the edit point before, centred on it, when both sides are long enough
    if (last !== null && rnd(3) === 0) { const d = 2 * (1 + rnd(Math.min(last, len) / 4 | 0)); spine.push(el('transition', { name: 'Cross Dissolve', offset: f(tcStart + at - d / 2), duration: f(d) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }))); }
    const offset = f(tcStart + at);
    const b = kind <= 1 ? base() : (hour = hour0, {});
    if (sparse && kind === 3 && rnd(2) === 0) {
      const tag = rnd(2) ? 'ref-clip' : 'mc-clip';
      spine.push(el(tag, { ref: tag === 'ref-clip' ? 'r10' : 'r11', offset, name: `k${++n}`, start: f(rnd(3) ? 0 : rnd(200)), duration: f(len) }, ...(tag === 'mc-clip' ? [el('mc-source', { angleID: 'ANGLE-A', srcEnable: 'all' })] : [])));
    } else if (kind === 0) spine.push(el('gap', { name: 'Gap', offset, ...b, duration: f(len) }, ...kidsOf(hour, len), ...marks(hour, len)));
    else if (kind === 1 && styled && rnd(3) === 0) spine.push(el('video', { ref: 'e3', offset, name: `g${++n}`, ...b, duration: f(len) }, el('param', { name: 'Color', key: '9999/1', value: '0.2 0.3 0.4' }), ...marks(hour, len)));
    else if (kind === 1) spine.push(title({ offset, name: `t${++n}`, duration: f(len) }, ...(styled ? marks(hour, len) : [])));
    else {
      const mm = media[kind === 2 ? 1 : kind === 5 ? 2 : 0];
      const from = 100 + rnd(3000);
      const own0 = readOwn(mm.start(from));
      // the clip's own time runs in the project's frames from its start
      const cn = `c${++n}`;
      const own = attach ? [el('marker', { start: tv(own0.add(onGrid(rnd(len), R))), duration: fd(R), value: `mark ${cn}` }), el('filter-video', { ref: 'e4', name: 'Color Board' }, el('param', { name: 'Saturation', key: '1', value: '0.2' }))] : [];
      spine.push(el('asset-clip', { ref: mm.ref, offset, name: cn, start: mm.start(from), duration: f(len), ...(mm.format ? { format: mm.format } : {}) },
        ...(mm.conform ? [el('conform-rate', { scaleEnabled: '0', srcFrameRate: mm.conform })] : []), ...kidsOf(own0, len), ...(attach ? [own[0]] : marks(own0, len)), ...(attach ? [own[1]] : [])));
    }
    at += len;
    last = len;
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '',
    el('fcpxml', { version: '1.14' },
      el('resources', {}, ...resources),
      el('library', {},
        el('event', { name: 'Made-up event' },
          el('project', { name: 'Made-up project' },
            el('sequence', { format: 'r1', duration: f(at), tcStart: tv(onGrid(tcStart, R)), tcFormat: drop ? 'DF' : 'NDF', audioLayout: 'stereo', audioRate: '48k' },
              el('spine', {}, ...spine)))))),
    '',
  ].join('\n');
}
const readOwn = (v) => { const [a, b = '1'] = v.replace(/s$/, '').split('/'); return new Q(BigInt(a), BigInt(b)); };
