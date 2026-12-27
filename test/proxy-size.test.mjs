// Compact 720p review proxy option (proxy.size = '720p') cuts proxy disk size substantially
// while keeping default 1080p proxyRate behavior unchanged.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inspect, makeProxy, proxyRate } from '../src/media.mjs';

test('720p compact review proxy is substantially smaller than 1080p and probes at <= 1280 px', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-proxy-size-'));
  try {
    assert.equal(proxyRate({}, 1920, 1080, 30), 8e6);
    assert.equal(proxyRate({}, 1280, 720, 30, '720p'), 3e6);

    const src = path.join(dir, 'src.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25:duration=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', '-pix_fmt', 'yuv420p', src]);

    const base = { path: src, type: 'video', duration: 10, width: 1920, height: 1080, fps: 25, reasons: ['large'], codec: 'h264', audio: 'aac', pix_fmt: 'yuv420p' };
    const p1080 = await makeProxy({ ...base, hash: 'p1080' }, { proxyDir: path.join(dir, '1080'), proxySize: '1080p' });
    const p720 = await makeProxy({ ...base, hash: 'p720' }, { proxyDir: path.join(dir, '720'), proxySize: '720p' });

    const b1080 = fs.statSync(p1080.out).size;
    const b720 = fs.statSync(p720.out).size;
    const ratio = b720 / b1080;
    assert.ok(ratio < 0.5, `expected 720p proxy < 50% of 1080p (got ${b720} / ${b1080} = ${(ratio * 100).toFixed(1)}%)`);

    const info = await inspect(p720.out);
    assert.equal(info.width, 1280);
    assert.equal(info.height, 720);
    assert.equal(info.codec, 'h264');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
