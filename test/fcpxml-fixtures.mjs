// Synthetic FCPXML timelines in the shape Final Cut Pro writes, for reading and diffing tests. Times
// are given in frames of the sequence rate; media are made-up files, never opened.
import { RATES, onGrid, tv } from '../src/time.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

// A grid: frames to FCPXML times at a rate named as people do ("23.976", "25", "29.97").
export function grid(name) {
  const rate = RATES[name];
  const f = (n) => tv(onGrid(n, rate));
  return { rate, f, name };
}

// One element: tag, attributes, children (strings or elements).
export const el = (tag, a = {}, ...children) => {
  const body = children.flat().filter(Boolean);
  return body.length ? `<${tag}${attrs(a)}>${body.join('')}</${tag}>` : `<${tag}${attrs(a)}/>`;
};

// A clip of media file n (r1n), from frame `from` of the media for `frames` frames, at timeline frame `at`.
export const clipOf = (g, n, { at, from = 0, frames, lane, children = [], ...rest }) => el('asset-clip', {
  ref: `m${n}`, lane, offset: g.f(at), start: g.f(from), duration: g.f(frames), ...rest,
}, ...children);

export const MEDIA = 6;
// A whole file: a sequence at the grid's rate holding the spine items given. media: how many files;
// formats: more formats ([id, frameDuration]); assets: attributes of some media files ({ m1: {...} });
// resources: more resources (elements).
export function doc(g, spine, { drop = false, tcStart, effects = [], media = MEDIA, height = 1080, uid, formats = [], assets = {}, resources: more = [] } = {}) {
  const fd = tv(onGrid(1, g.rate));
  const resources = [
    el('format', { id: 'f1', frameDuration: fd, width: height === 1080 ? 1920 : 1280, height }),
    ...formats.map(([id, frameDuration]) => el('format', { id, frameDuration, width: 1920, height: 1080 })),
    ...Array.from({ length: media }, (_, i) => {
      const { src = `file:///Volumes/Footage/shot-${i + 1}.mov`, ...a } = assets[`m${i + 1}`] ?? {};
      return el('asset', { id: `m${i + 1}`, name: `shot ${i + 1}`, start: '0s', duration: '3600s', hasVideo: '1', hasAudio: '1', format: 'f1', ...a }, el('media-rep', { kind: 'original-media', src }));
    }),
    ...effects.map(([id, name, u]) => el('effect', { id, name, uid: u ?? `.../Titles.localized/${name}.localized/${name}.moti` })),
    ...more,
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    el('fcpxml', { version: '1.14' },
      el('resources', {}, ...resources),
      el('library', {}, el('event', { name: 'Edit' }, el('project', { name: 'Private project name', uid },
        el('sequence', { format: 'f1', tcStart: tcStart ?? '0s', tcFormat: drop ? 'DF' : 'NDF', audioLayout: 'stereo', audioRate: '48k' },
          el('spine', {}, ...spine)))))),
  ].join('\n');
}
