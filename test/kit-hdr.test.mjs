// A clip filmed in HLG, as an iPhone does, beside an ordinary clip, one of an older camera, one in full range and a still: each is brought to the colours of the film,
// whichever of the two the film is made in, by the Mac's own converter, as cut0's copies to play are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { buildKitExport } from '../src/kit/export.mjs';

const dir = tempDir('kit-hdr');
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]);
const SDR = 'scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
const HLG = ['-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc'];
// Four fields: white, a grey, a red and a green, each in its quarter.
const FIELDS = 'color=c=0x20A040:s=640x360:r=24:d=4,drawbox=x=0:y=0:w=320:h=180:color=white:t=fill,drawbox=x=320:y=0:w=320:h=180:color=0x808080:t=fill,drawbox=x=0:y=180:w=320:h=180:color=0xC02020:t=fill';
const AT = [[0, 0], [1, 0], [0, 1], [1, 1]];
// The middle of each field at a second of a movie: brightness and the two colours, in the numbers of 10 bits.
function fields(file, at, more = [], filter = null) {
  const [w, h] = [640, 360];
  const raw = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...more, '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `${filter ? `${filter},` : ''}scale=${w}:${h},format=yuv444p10le`, '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 26 });
  const p = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  return AT.map(([x, y]) => [0, 1, 2].map((k) => { let s = 0; for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) s += p[k * w * h + (y * 180 + 70 + j) * w + x * 320 + 140 + i]; return Math.round(s / 1600); }));
}
const near = (a, b, by, what) => a.forEach((f, i) => f.forEach((v, k) => assert.ok(Math.abs(v - b[i][k]) <= by, `${what}, field ${i + 1}: ${JSON.stringify(a)} for ${JSON.stringify(b)}`)));
const rows = (list) => `${[EDIT_TABLE_COLUMNS, ...list.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`;

test('a clip in HLG, an ordinary clip and a still are each brought to the colours of the film', async () => {
  const [plain, still, bright, upright, old, full] = ['plain.mp4', 'still.png', 'bright.mov', 'upright.mov', 'old.mp4', 'full.mp4'].map((f) => path.join(dir, f));
  ff('-f', 'lavfi', '-i', FIELDS, '-vf', `${SDR},format=yuv420p`, '-c:v', 'libx264', '-crf', '4', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', plain);
  ff('-f', 'lavfi', '-i', FIELDS, '-frames:v', '1', still);
  // The same fields, as strong as numbers in HLG.
  ff('-f', 'lavfi', '-i', FIELDS, '-vf', 'scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:crf=6:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', ...HLG, '-tag:v', 'hvc1', bright);
  ff('-display_rotation', '180', '-i', bright, '-c', 'copy', upright);
  // The same picture as an older camera writes it, and in full range.
  ff('-f', 'lavfi', '-i', FIELDS, '-vf', 'scale=out_color_matrix=bt601:out_range=tv,format=yuv420p,setparams=color_primaries=smpte170m:color_trc=smpte170m:colorspace=smpte170m:range=tv', '-c:v', 'libx264', '-crf', '4', old);
  ff('-f', 'lavfi', '-i', FIELDS, '-vf', 'scale=out_color_matrix=bt709:out_range=pc,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=pc', '-c:v', 'libx264', '-crf', '4', full);
  const at = path.join(dir, 'film');
  initFilmKit(at, { title: 'Made up', fps: '24', parts: ['Opening'], width: 1280, height: 720 });
  const shots = [plain, bright, still, upright, old, full].map((file, i) => ({ kind: 'pic', row: `S${i + 1}`, file, src_in: 1, src_out: 2, rec_in: i * 24, rec_out: (i + 1) * 24, lane: 0, trans_out: i === 0 ? 'dissolve 6' : 'cut' }));
  fs.writeFileSync(path.join(at, 'film/v1/OPENING.tsv'), rows(shots));
  const played = fields(bright, 1, ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld'], 'scale_vt=w=640:h=360:color_matrix=bt709:color_primaries=bt709:color_transfer=bt709,hwdownload,format=p010le');
  const [asPlain, asBright] = [fields(plain, 1), fields(bright, 1)];
  assert.ok(Math.abs(played[0][0] - asBright[0][0]) > 40 || Math.abs(played[2][2] - asBright[2][2]) > 40, 'the colours of the two are not the same numbers');
  const turned = (l) => [...l].reverse();

  const cut = await buildKitPreview(at, { name: 'one', clock: false });
  for (const [k, is, what] of [[0, asPlain, 'the ordinary clip'], [1, played, 'the HLG clip'], [2, asPlain, 'the still'], [3, turned(played), 'the HLG clip that was turned'], [4, asPlain, 'the clip of an older camera'], [5, asPlain, 'the clip in full range']]) near(fields(cut.preview.path, k + 0.4), is, 12, `${what} in the cut`);

  const out = await buildKitExport(at, { name: 'done', res: '720p' });
  assert.equal(out.verification.ok, true, out.verification.line);
  near(fields(out.out_path, 1.6), played, 12, 'the HLG clip in the finished file');

  const wide = await buildKitExport(at, { name: 'wide', color: 'hlg', res: '720p' });
  near(fields(wide.out_path, 1.6), asBright, 8, 'the HLG clip in a film made as HLG');
  // White of an ordinary film stands at three quarters of HLG (ITU-R BT.2408), and a grey stays one.
  for (const [k, what] of [[0, 'the ordinary clip'], [2, 'the still'], [4, 'the clip of an older camera'], [5, 'the clip in full range']]) { const [white, grey] = fields(wide.out_path, k + 0.4); assert.ok(Math.abs(white[0] - 721) <= 8 && [white, grey].every((f) => Math.abs(f[1] - 512) <= 6 && Math.abs(f[2] - 512) <= 6) && grey[0] > 400 && grey[0] < 500, `${what} in a film made as HLG: ${JSON.stringify([white, grey])}`); }
  assert.equal(wide.verification.ok, true, wide.verification.line);
});
