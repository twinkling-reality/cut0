// element order the DTD gives, for export tests. Times are frames of the sequence's rate unless
// said; media are made-up files, never opened, and every name and word is made up.
import { RATES, onGrid, tv, Q } from '../src/time.mjs';
import { el } from './fcpxml-fixtures.mjs';

// The other rate a medium may have beside the sequence's: mixed rates in one timeline.
const OTHER = { '23.976': '25', 25: '29.97', '29.97': '25', 50: '23.976', '59.94': '25' };
const fd = (rate) => tv(onGrid(1, rate));

// A timeline at a rate ("23.976", "25", "29.97", "50", "59.94") with titles, a generator, effects
// with parameters and keyframes, colour, volume with fades, roles and subroles, markers, chapter
// markers, keywords, a transition, a speed change, connected clips in lanes above and below, a
// connected storyline with a transition, a compound clip, a multicam clip, a sync clip, a gap, an
// audition, media at another rate (with conform-rate), at another frame size, and media whose
export function rich(name, { drop = false, tcStart = 0 } = {}) {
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
          el('keyframeAnimation', {}, el('keyframe', { time: h(20), value: '0' }), el('keyframe', { time: h(40), value: '20', interp: 'ease' }))))),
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
      marker(f(3010), 'another made-up note')),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '',
    el('fcpxml', { version: '1.14' },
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
