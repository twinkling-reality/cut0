// Audio analysis handlers: loudness, SoundAnalysis, SpeechTranscriber, music shape, and moment segmentation.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ffmpeg, inputOf, holdTag, padOf, soundRateOf, isNoDecoderError } from '../../media.mjs';
import { underHold, overlaps, spansOutside, heardRange, mutedBy } from '../../holds.mjs';
import { MUSIC_MAX_S, muteSpan } from '../../extract.mjs';
import { toRange, round6 } from '../../records.mjs';
import { measureReferenceAsset } from '../../reference-metrics.mjs';
import { voicesHeard, withVoices } from '../../voice-sounds.mjs';
import { heardBesides, linesApart, timedLines, voicesAlone, voicesIn } from '../../word-hearing.mjs';
import {
  HELD, NO_SOUND, NO_SPEECH_MODEL, SPEECH_GATE, SPEECH_PAD, SONG_GATE, MUSIC_GATE, SEGMENT,
  heardShares, speechSpans, topLabels, moments,
} from '../common.mjs';
import { ASKED } from '../asked.mjs';
import { hearSong } from '../../song-ears.mjs';

export function createAudioHandlers(ctx) {
  const {
    store, extractor, dirs, actor, progress, failedBefore, sourceFile, soundFor, markNoDecoder, clip,
  } = ctx;

  async function loudness(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    let out;
    try {
      out = await extractor.loudness(file, { duration: asset.duration, key: `${asset.id}-${job.id}-loud`, onProgress: progress(job), stream });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const { tool, params } = ASKED.loudness();
    const run = store.startRun(await actor('loudness', tool), job.project, { asset: asset.id, params });
    store.observe(run, [
      ...(hold ? [] : [{ name: 'loudness.summary', value: { integrated: out.integrated, lra: out.lra, true_peak: out.true_peak, integrated_blocks: out.integrated_blocks, unit: 'LUFS' }, text: 'loudness integrated' }]),
      { name: 'loudness.momentary', value: clip('loudness.momentary', { ...out.momentary, unit: 'LUFS' }, hold) },
    ]);
    return { note: `integrated ${out.integrated ?? 'silent'} LUFS` };
  }

  async function sound(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    let wav;
    try {
      wav = await extractor.wav(file, `${asset.id}-${job.project}-16k`, { stream });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const out = await extractor.sound(wav);
    out.windows = clip('sound.windows', { windows: withVoices(out.windows, await secondTime(job, asset, file, { wav, stream, hold })) }, hold).windows;
    const { tool, params } = ASKED.sound();
    const run = store.startRun(await actor('sound', tool), job.project, { asset: asset.id, params: { classifier: out.classifier, ...params } });
    const spans = speechSpans(out.windows);
    const labels = topLabels(out.windows);
    store.observe(run, [
      { name: 'sound.windows', value: { windows: out.windows } },
      { name: 'sound.labels', value: { labels }, text: labels.map((l) => l[0].replace(/_/g, ' ')).join(' ') },
      { name: 'sound.speech', value: { spans, seconds: round6(spans.reduce((a, [s, e]) => a + e - s, 0)), gate: SPEECH_GATE }, text: spans.length ? 'speech heard' : '' },
    ]);
    return { note: `${out.windows.length} windows; speech in ${spans.length} spans` };
  }

  // The second time a clip is listened to for voices (voice-sounds.mjs). What is held back is silent in it: how loud the rest is
  // made says nothing of that.
  async function secondTime(job, asset, file, { wav, stream, hold }) {
    const name = `${asset.id}-${job.project}-sound`;
    if (!Array.isArray(hold) || !hold.length) return voicesHeard(extractor, { wav, dir: dirs.work, name });
    const { mute } = muteSpan(hold, { pad: padOf({ ...asset, path: file }, file), rate: 16000, sourceRate: asset.sound?.rate });
    const key = `${name}-${holdTag(hold)}-16k`;
    try { return await voicesHeard(extractor, { wav: await extractor.wav(file, key, { stream, rate: 16000, mute }), dir: dirs.work, name }); } finally { await extractor.dropWav(key); }
  }

  // The 16 kHz WAV is made for sound and speech; once speech is done with it, it is deleted.
  async function speech(job) {
    const wavKeys = [`${job.ref}-${job.project}-16k`];
    try {
      return await transcribe(job, wavKeys);
    } finally {
      for (const k of new Set(wavKeys)) await extractor.dropWav(k);
    }
  }

  async function transcribe(job, wavKeys = []) {
    const asset = store.getAsset(job.ref);
    const [gate] = store.listObservations({ project: job.project, asset: asset.id, name: 'sound.speech', full: true });
    const spans = gate?.value?.spans ?? [];
    if (!gate) failedBefore('sound', job);
    if (!gate) return { status: 'skipped', note: 'no sound analysis to gate on' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    if (!spans.length) return { status: 'skipped', note: 'no speech heard by SoundAnalysis: not transcribed' };
    const v = await extractor.info();
    // The extractor is what knows whether this Mac has SpeechTranscriber. When it could not be built
    // or does not answer, that is the reason, not that speech is unavailable.
    if (!v.extract) { await extractor.tool?.(); throw new Error('cut0\'s footage reader is built and does not answer'); }
    if (!v.speech_available) return { status: 'skipped', note: 'SpeechTranscriber is not available on this Mac' };
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    const held = Array.isArray(hold) ? hold : [];
    const pad = padOf({ ...asset, path: file }, file);
    const span = held.length ? muteSpan(held, { pad, rate: 16000, sourceRate: asset.sound?.rate }) : { mute: [], muted: [] };
    // Padded spans with the padded held ranges cut out: held speech is never heard or transcribed.
    const padded = spansOutside(spans.map(([s, e]) => [Math.max(0, s - SPEECH_PAD), Math.min(asset.duration ?? e + SPEECH_PAD, e + SPEECH_PAD)]), span.muted);
    const { tool, params } = ASKED.speech();
    const baseParams = {
      ...params, muted: span.muted, held,
      source_codec: asset.audio ?? asset.sound?.codec ?? null, source_lossy: pad > 0,
    };
    if (!padded.length) {
      const env = await actor('speech', tool);
      store.startRun(env, job.project, { asset: asset.id, params: { locale: null, pieces: 0, ...baseParams } });
      return { status: 'skipped', note: 'all heard speech is inside held ranges: not transcribed' };
    }
    const wavKey = held.length ? `${asset.id}-${job.project}-speech-${holdTag(held)}-16k` : `${asset.id}-${job.project}-16k`;
    wavKeys.push(wavKey);
    let wav;
    try {
      wav = await extractor.wav(file, wavKey, { stream, rate: 16000, mute: span.mute });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const pieces = [];
    for (const [i, [start, end]] of padded.entries()) {
      const piece = path.join(dirs.work, `${asset.id}-${job.id}-speech-${i}.wav`);
      await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputOf(wav), '-ss', String(start), '-t', String(end - start), '-c:a', 'pcm_s16le', piece]);
      pieces.push({ file: piece, offset: round6(start) });
    }
    let out;
    try {
      out = await extractor.speech(pieces, { onProgress: progress(job) });
      // When each word is said: the recogniser gives it only roughly (word-hearing.mjs).
      const own = await voicesAlone(extractor, { pieces, dir: dirs.work });
      const timed = await timedLines(extractor, { pieces, files: out.files, dir: dirs.work, locale: out.locale, own });
      out = { ...out, files: timed.files, timed_by: timed.by, voice: await voicesIn({ pieces, own }), also: await heardBesides(extractor, { pieces, own, dir: dirs.work, locale: out.locale }) };
      Object.assign(out, await linesApart({ pieces, files: out.files, own }));
    } catch (e) {
      if (e.code === 3) return { status: 'skipped', note: `${NO_SPEECH_MODEL} (${e.message}); cut0 never installs one` };
      throw e;
    } finally {
      for (const p of pieces) await fsp.rm(p.file, { force: true });
    }
    const env = await actor('speech', tool);
    const run = store.startRun(env, job.project, { asset: asset.id, params: { locale: out.locale, pieces: pieces.length, times: out.timed_by, ...baseParams } });
    // Where a voice sounds, also where no word of it was understood: a cut there goes through somebody who speaks.
    const items = out.voice?.length ? [{ name: 'speech.voice', value: { stretches: out.voice }, class: 'P', derived: [gate.id] }] : [];
    // What was understood of the voice alone, and what may have been said besides: read where somebody may ask to stay out of the video (asks-out.mjs).
    const open = (list) => (list ?? []).filter(([from, till]) => !(span.muted.length && overlaps(from, till, span.muted)) && !(Array.isArray(hold) && overlaps(from, till, hold)));
    const also = open(out.also?.lines); const perhaps = open(out.also?.perhaps);
    if (also.length || perhaps.length) items.push({ name: 'speech.also', value: { lines: also, ...(perhaps.length ? { perhaps } : {}) }, class: 'P', derived: [gate.id] });
    for (const f of out.files) {
      for (const seg of f.segments ?? []) {
        let about;
        try {
          const r = toRange(asset, seg.t, Math.max(seg.t_end, seg.t + 0.05));
          about = { asset: asset.id, in: r.in.toString(), out: r.out.toString() };
        } catch { continue; }
        // Transcript lines are class P: shared only if the owner says so. None is made inside a muted or held range.
        const [from, till] = seg.heard ?? [seg.t, seg.t_end];
        // Nor outside of where a voice was heard at all: the pieces are all it listens to, so such a line is made up.
        if (!overlaps(from, till, padded)) continue;
        if ((span.muted.length && overlaps(from, till, span.muted)) || (Array.isArray(hold) && overlaps(from, till, hold))) continue;
        const clear = Object.fromEntries(['over_db', 'alike', 'full_ms'].flatMap((k) => (Number.isFinite(seg[k]) ? [[k, seg[k]]] : [])));
        items.push({
          name: 'speech.text',
          about,
          value: { text: seg.text, words: seg.words, ...(seg.sure || seg.rough ? { times: 'sound' } : {}), ...(seg.rough ? { rough: seg.rough } : {}), locale: out.locale, ...(seg.speaker ? { speaker: seg.speaker } : {}), ...(Object.keys(clear).length ? { clear } : {}) },
          text: seg.text,
          class: 'P',
          derived: [gate.id],
        });
      }
    }
    for (const turn of out.turns ?? []) {
      let about;
      try {
        const r = toRange(asset, turn.t, Math.max(turn.t_end, turn.t + 0.05));
        about = { asset: asset.id, in: r.in.toString(), out: r.out.toString() };
      } catch { continue; }
      if ((span.muted.length && overlaps(turn.t, turn.t_end, span.muted)) || (Array.isArray(hold) && overlaps(turn.t, turn.t_end, hold))) continue;
      items.push({
        name: 'speech.turn',
        about,
        value: { speaker: turn.speaker, words_count: turn.words_count ?? 0 },
        class: 'P',
        derived: [gate.id],
      });
    }
    if (items.length) store.observe(run, items);
    const textCount = items.filter((x) => x.name === 'speech.text').length;
    const turnCount = items.filter((x) => x.name === 'speech.turn').length;
    return { note: `${textCount} lines${turnCount ? `, ${turnCount} speaker turns` : ''} (${out.locale}) from ${pieces.length} speech pieces` };
  }

  async function music(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const [soundObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'sound.windows', full: true });
    const { windows } = clip('sound.windows', soundObs?.value ?? { windows: [] }, hold);
    const heard = heardShares(windows);
    const pct = (x) => `${Math.round(x * 100)} percent`;
    const why = (asset.duration ?? 0) > MUSIC_MAX_S ? `longer than ${MUSIC_MAX_S / 60} minutes: not analysed as a song`
      : heard.speech >= SONG_GATE && heard.music < SONG_GATE ? `SoundAnalysis heard speech in ${pct(heard.speech)} of the windows and music in ${pct(heard.music)}: not analysed as a song`
        : windows.length && heard.music < MUSIC_GATE ? `SoundAnalysis heard music in ${pct(heard.music)} of the windows: not analysed as a song` : null;
    const file = sourceFile(job.project, asset.id);
    let stream = null;
    if (!why) {
      const probed = await soundFor(asset, file);
      if (probed.index === null) return probed.undecodable ? markNoDecoder(asset) : NO_SOUND;
      stream = probed.index;
    }
    let sourceRate = asset.sound?.rate > 0 ? asset.sound.rate : null;
    if (!why && Array.isArray(hold) && !sourceRate) {
      sourceRate = await soundRateOf(file, stream);
      if (!sourceRate) return { status: 'skipped', note: 'held range on sound with unknown sample rate: not analysed' };
    }
    const pad = padOf({ ...asset, path: file, ...(sourceRate ? { sound: { ...(asset.sound ?? {}), rate: sourceRate } } : {}) }, file);
    let out;
    if (why) out = { no_beat: why, silent: false, tempo: null, beats: [], downbeats: [], meter: null, sections: [], marks: [], phrases: [], endings: [], entries: [], hop_s: null };
    else {
      try {
        out = await extractor.music(file, { key: `${asset.id}-${job.id}`, stream, mute: hold || [], pad, sourceRate: sourceRate ?? undefined, onProgress: progress(job) });
      } catch (e) {
        if (isNoDecoderError(e)) return markNoDecoder(asset);
        throw e;
      }
    }
    const held = Array.isArray(hold) ? hold : [];
    const silent = Array.isArray(hold) ? out.muted ?? hold : null;
    const { tool, params } = ASKED.music();
    const run = store.startRun(await actor('music', tool), job.project, { asset: asset.id, params: { ...params, hop_s: out.hop_s, heard_music: round6(heard.music), heard_speech: round6(heard.speech), muted: silent ?? [], held, source_codec: asset.audio ?? asset.sound?.codec ?? null, source_lossy: pad > 0 } });
    const items = [];
    const range = (t, tEnd, item) => {
      const [a, b] = heardRange(item.name, t, tEnd);
      if (silent && silent.some(([s, e]) => a <= e && b >= s)) return;
      try {
        const r = toRange(asset, t, Math.min(tEnd, asset.duration ?? tEnd));
        items.push({ ...item, about: { asset: asset.id, in: r.in.toString(), out: r.out.toString() } });
      } catch { /* a range past the end of the file is not kept */ }
    };
    if (!hold) {
      const t = out.tempo;
      items.push({
        name: 'music.tempo', text: t ? `music tempo ${Math.round(t.bpm)} bpm` : '',
        value: {
          bpm: t?.bpm ?? null, confidence: t?.confidence ?? null, curve: t?.curve ?? [],
          ...(t?.half_bpm !== undefined ? { half_bpm: t.half_bpm } : {}),
          ...(t?.double_bpm !== undefined ? { double_bpm: t.double_bpm } : {}),
          ...(Array.isArray(t?.candidates) ? { candidates: t.candidates } : {}),
          ...(t?.drifting !== undefined ? { drifting: !!t.drifting } : {}),
          meter: out.meter, no_beat: out.no_beat, silent: out.silent,
        },
      });
    }
    items.push({ name: 'music.beats', value: clip('music.beats', { beats: out.beats, downbeats: out.downbeats, meter: out.meter, unit: 's' }, silent) });
    for (const [i, x] of out.sections.entries()) range(x.t, x.t_end, { name: 'music.section', value: { n: i + 1, confidence: x.confidence, level_db: x.level_db }, text: 'music section' });
    const TEXT = { stop: 'music stop', silence: 'music stop silence', lift: 'music lift', drop: 'music drop lift', accent: 'music accent' };
    for (const { t, t_end: tEnd, ...m } of out.marks) range(t, tEnd, { name: 'music.mark', value: m, text: TEXT[m.kind] ?? `music ${m.kind}` });
    for (const x of out.phrases ?? []) range(x.t, x.t_end, { name: 'music.phrase', value: { n: x.n, bars: x.bars, confidence: x.confidence, level_db: x.level_db }, text: 'music phrase' });
    for (const { t, t_end: tEnd, ...e } of out.endings ?? []) range(t, tEnd, { name: 'music.ending', value: e, text: `music ending ${e.kind ?? ''}`.trim() });
    for (const { t, t_end: tEnd, ...e } of out.entries ?? []) range(t, tEnd, { name: 'music.entry', value: e, text: `music entry ${e.kind ?? ''}`.trim() });
    store.observe(run, items);
    if (why) return { status: 'skipped', note: why };
    // And where its voice is. A Mac that cannot tell that has the rest all the same, and it is tried again when somebody asks (song-ears.mjs).
    if (asset.type === 'audio' && !out.silent) await hearSong({ store, extractor }, { asset, project: job.project, file, stream, sourceRate, key: `${asset.id}-${job.id}` }).catch((e) => { if (e?.name === 'AbortError') throw e; ctx.log?.(`where the voice of a song is was not heard: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); });
    const marks = out.marks.length ? `; ${out.marks.map((m) => m.kind).join(', ')}` : '';
    const phr = (out.phrases ?? []).length ? `, ${out.phrases.length} phrases` : '';
    return { note: out.tempo ? `${Math.round(out.tempo.bpm)} BPM, ${out.beats.length} beats, ${out.sections.length} sections${phr}${marks}` : `no beat: ${out.no_beat}` };
  }

  async function segment(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const get = (name) => store.listObservations({ project: job.project, asset: asset.id, name, full: true })[0] ?? null;
    const used = { sound: get('sound.windows'), loud: get('loudness.momentary'), motion: get('motion.ydif') };
    const muted = mutedBy(store);
    const speechLines = store.listObservations({ project: job.project, asset: asset.id, name: 'speech.text' })
      .map((o) => underHold(o, hold, muted)).filter(Boolean);
    const pieces = moments(asset, {
      windows: used.sound?.value.windows ?? [], momentary: used.loud?.value ?? null, motion: used.motion?.value ?? null,
      speech: speechLines.map((o) => [o.about.in_s, o.about.out_s]),
    });
    const isRef = asset.type === 'video' && store.assetPaths(asset.id, job.project).some((p) => p.reference);
    if (!pieces.length && !isRef) return { status: 'skipped', note: 'nothing to segment' };
    let segCount = 0;
    if (pieces.length) {
      const env = await actor('segment', 'cut0 moments');
      const run = store.startRun(env, job.project, { asset: asset.id, params: SEGMENT });
      const derived = [used.sound?.id, used.loud?.id, used.motion?.id].filter(Boolean);
      const items = [];
      for (const p of pieces) {
        let r;
        try { r = toRange(asset, p.t, p.t_end); } catch { continue; }
        if (Array.isArray(hold) && overlaps(p.t, p.t_end, hold)) continue;
        items.push({
          name: 'segment.moment', about: { asset: asset.id, in: r.in.toString(), out: r.out.toString() }, derived,
          value: { why: p.why, speech: p.speech, loudness: p.loudness, motion: p.motion, sound: p.sound },
          text: [...p.why, p.sound?.replace(/_/g, ' '), p.speech > 0.5 ? 'speech' : ''].filter(Boolean).join(' '),
        });
      }
      if (items.length) store.observe(run, items);
      segCount = items.length;
    }
    let refNote = '';
    if (isRef && !hold) {
      const refMetrics = measureReferenceAsset(store, job.project, asset.id);
      if (refMetrics) {
        const refEnv = await actor('reference', 'cut0 reference metrics');
        const refRun = store.startRun(refEnv, job.project, { asset: asset.id, params: { min_shot_s: 0.25, beat_tol_s: 0.12 } });
        store.observe(refRun, [{
          name: 'reference.metrics',
          derived: refMetrics.derived_from,
          value: refMetrics,
          text: `reference ${refMetrics.shots.shot_count} shots avg ${refMetrics.shots.avg_shot_s ?? 0}s`,
        }]);
        refNote = `; reference measured (${refMetrics.shots.shot_count} shots)`;
      }
    }
    return { note: `${segCount} moments${refNote}` };
  }

  return { loudness, sound, speech, music, segment };
}
