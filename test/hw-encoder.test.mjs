// Apple Silicon hardware H.264 encoder preference, fallback, --encoder mode, and LGPL (no libx264) paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import {
  encodeH264,
  h264Args,
  hasEncoder,
  parseEncoderMode,
  resolveH264Encoders,
  vtQualityOf,
} from '../src/media.mjs';
import { renderPartFromTsv } from '../src/kit/render-part.mjs';
import { encodePhoneMp4 } from '../src/kit/phone.mjs';
import { madeIn } from '../src/kit/made.mjs';
import { makePiece, makeSmall, phonePlan } from '../src/deliver/join.mjs';
import { lookAt } from '../src/deliver/look.mjs';
import { makeOwn } from '../src/deliver/own.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';

test('resolveH264Encoders prefers hardware first, respects --encoder auto|hw|sw, and handles LGPL builds without libx264', async () => {
  const both = async (n) => n === 'h264_videotoolbox' || n === 'libx264';
  const hwOnly = async (n) => n === 'h264_videotoolbox';
  const swOnly = async (n) => n === 'libx264';
  const none = async () => false;

  assert.deepEqual(await resolveH264Encoders({ mode: 'auto', probe: both }), ['h264_videotoolbox', 'libx264']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'hw', probe: both }), ['h264_videotoolbox']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'sw', probe: both }), ['libx264']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'auto', probe: hwOnly }), ['h264_videotoolbox']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'auto', tenBit: true, probe: hwOnly }), ['h264_videotoolbox']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'auto', tenBit: true, probe: both }), ['libx264', 'h264_videotoolbox']);
  assert.deepEqual(await resolveH264Encoders({ mode: 'auto', probe: swOnly }), ['libx264']);
  await assert.rejects(() => resolveH264Encoders({ mode: 'sw', probe: hwOnly }), /libx264/);
  await assert.rejects(() => resolveH264Encoders({ mode: 'hw', probe: swOnly }), /h264_videotoolbox/);
  await assert.rejects(() => resolveH264Encoders({ mode: 'auto', probe: none }), /Neither/);
  assert.throws(() => parseEncoderMode('nvenc'), /auto, hw or sw/);
  assert.ok(vtQualityOf(16) > vtQualityOf(21) && vtQualityOf(21) > vtQualityOf(26));
});

test('encodeH264 falls back from h264_videotoolbox to libx264 when hardware session fails in auto mode', async () => {
  const tried = [];
  const used = await encodeH264((enc) => h264Args(enc, { crf: 21 }), {
    mode: 'auto',
    probe: async (n) => n === 'h264_videotoolbox' || n === 'libx264',
    runFfmpeg: async (args) => {
      const enc = args[args.indexOf('-c:v') + 1];
      tried.push(enc);
      if (enc === 'h264_videotoolbox') {
        throw Object.assign(new Error('ffmpeg exited 1'), { stderr: 'Error while opening encoder h264_videotoolbox: cannot create compression session' });
      }
    },
  });
  assert.deepEqual(tried, ['h264_videotoolbox', 'libx264']);
  assert.equal(used, 'libx264');

  // hw mode must not fall back to libx264.
  await assert.rejects(() => encodeH264((enc) => h264Args(enc, { crf: 21 }), {
    mode: 'hw',
    probe: async () => true,
    runFfmpeg: async () => {
      throw Object.assign(new Error('ffmpeg exited 1'), { stderr: 'Error while opening encoder h264_videotoolbox' });
    },
  }), /ffmpeg exited 1/);
});

test('kit and deliver H.264 render paths succeed with hardware encoding (hw mode, zero libx264)', async () => {
  if (!(await hasEncoder('h264_videotoolbox'))) return;
  const dir = tmpDir('hw-enc');
  const src = path.join(dir, 'clip.mp4');
  execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-c:v', 'h264_videotoolbox', '-b:v', '2M', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', src,
  ]);
  const tsv = path.join(dir, 'part.tsv');
  const row = (cells) => EDIT_TABLE_COLUMNS.map((c) => cells[c] ?? '').join('\t');
  fs.writeFileSync(tsv, `${[
    EDIT_TABLE_COLUMNS.join('\t'),
    row({ kind: 'pic', row: 'V1', media: 'clip.mp4', file: src, src_in: '0', src_out: '2', rec_in: '0', rec_out: '48', lane: '0' }),
    row({ kind: 'snd', row: 'A1', media: 'clip.mp4', file: src, src_in: '0', src_out: '2', rec_in: '0', rec_out: '48', lane: '1' }),
  ].join('\n')}\n`);

  const partOut = path.join(dir, 'part.mp4');
  const part = await renderPartFromTsv(tsv, partOut, { rootDir: dir, width: 640, height: 360, fps: '24', encoder: 'hw', keep: madeIn(path.join(dir, 'k1')), force: true });
  assert.equal(part.frames, 48);
  assert.ok(fs.statSync(partOut).size > 1000);

  const phoneOut = path.join(dir, 'phone.mp4');
  const phone = await encodePhoneMp4(partOut, phoneOut, part.frames, { fps: 24, clock: false, encoder: 'hw', keep: madeIn(path.join(dir, 'k2')), pictures: part.pictures, size: { width: 640, height: 360 } });
  assert.ok(phone.size_bytes > 1000);

  const look = await lookAt(src);
  const target = { codec: 'h264', ext: 'mp4', rate: '24', fps: 24, width: 640, height: 360, timescale: 24000, sar: '1', interlaced: false, pix: 'yuv420p', color: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', range: 'tv' } };
  const pieceOut = path.join(dir, 'piece.mp4');
  await makePiece(look, target, 'encoded', pieceOut, { encoder: 'hw' });
  assert.equal((await lookAt(pieceOut)).frames, 48);

  const smallOut = path.join(dir, 'small.mp4');
  await makeSmall(look, target, phonePlan(5 * 1024 * 1024, 2, target), smallOut, { encoder: 'hw' });
  assert.equal((await lookAt(smallOut)).frames, 48);

  const ownOut = path.join(dir, 'own.mov');
  await makeOwn([{ file: src, in: '0', out: '2', still: false }], { width: 640, height: 360, rate: '24', fps: 24 }, dir, ownOut, { encoder: 'hw' });
  assert.equal((await lookAt(ownOut)).frames, 48);
});
