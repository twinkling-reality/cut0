// Repeatable offline synthetic real-size benchmark script verification.
// Runs scripts/bench-realsize.mjs in --quick mode on ephemeral loopback ports (port 0)
// and verifies JSON structure, all 6 real-size dimensions, integrity/security booleans,
// CLI flag handling, and zero leftover temporary directories.
// test-all: alone, it measures time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, ROOT } from './helpers.mjs';

const execFileP = promisify(execFile);
const SCRIPT = path.join(ROOT, 'scripts', 'bench-realsize.mjs');

async function runScript(args, { timeoutMs = 90000 } = {}) {
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? ''),
    };
  }
}

test('scripts/bench-realsize.mjs --quick --json passes all 6 sections, asserts all booleans true, and cleans up temp dirs', { timeout: 90000 }, async () => {
  const scratch = tmpDir('bench-realsize-test');
  const res = await runScript(['--quick', '--json', '--port', '0', '--dir', scratch]);
  assert.equal(res.code, 0, `expected exit 0, got ${res.code}\nstderr:\n${res.stderr}\nstdout:\n${res.stdout}`);

  const data = JSON.parse(res.stdout);
  assert.equal(data.ok, true, JSON.stringify(data, null, 2));
  assert.equal(data.mode, 'quick');
  assert.equal(typeof data.total_ms, 'number');
  assert.ok(data.total_ms > 0);
  assert.ok(data.environment && typeof data.environment.node === 'string');

  const expectedSections = ['startup', 'fcp', 'reads', 'rulings', 'held_mute', 'unattended', 'scale10k'];
  assert.deepEqual(Object.keys(data.sections), expectedSections);

  // 1. startup
  const st = data.sections.startup;
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.fast_path_used, true);
  assert.equal(st.fast_path_under_250ms, true);
  assert.equal(st.verify_full_bypassed_fast_path, true);
  assert.equal(st.tampered_view_repaired, true);
  assert.equal(st.post_repair_fast_path, true);
  assert.equal(st.tampered_chain_refused, true);
  assert.equal(st.fast_path_runs_ms.length, 3);
  assert.ok(st.fast_path_median_ms >= 0 && st.fast_path_median_ms < 250);
  assert.ok(st.verify_full_ms >= 0);

  // 2. fcp
  const fcp = data.sections.fcp;
  assert.equal(fcp.ok, true, JSON.stringify(fcp));
  assert.equal(fcp.copy_clean, true);
  assert.equal(fcp.compound_multicam_expanded, true);
  assert.equal(fcp.all_stills_ready, true);
  assert.equal(fcp.scene_ranges_expanded, true);
  for (const k of ['copy_ms', 'read_ms', 'import_ms', 'film_ms', 'stills_batch_cold_ms', 'stills_batch_warm_ms', 'scene_ranges_ms']) {
    assert.ok(typeof fcp[k] === 'number' && fcp[k] >= 0, `fcp.${k}=${fcp[k]}`);
  }

  // 3. reads
  const rd = data.sections.reads;
  assert.equal(rd.ok, true, JSON.stringify(rd));
  assert.equal(rd.all_under_30ms, true);
  assert.equal(rd.class_p_protected, true);
  assert.equal(rd.holds_protected, true);
  assert.equal(rd.bound_scope_protected, true);
  const paths = ['story', 'state', 'state_project', 'film', 'compare_branches', 'compare_sequences', 'continuity', 'brief', 'md_brief'];
  for (const k of paths) {
    assert.ok(rd.paths[k], `missing reads.paths.${k}`);
    assert.equal(rd.paths[k].under_30ms, true, `reads.paths.${k}=${JSON.stringify(rd.paths[k])}`);
    assert.equal(rd.paths[k].warm_runs_ms.length, 5);
    assert.ok(rd.paths[k].warm_median_ms < 30);
    assert.ok(rd.paths[k].cold_ms >= 0);
  }

  // 4. rulings
  const ru = data.sections.rulings;
  assert.equal(ru.ok, true, JSON.stringify(ru));
  assert.equal(ru.broken_detected, true);
  assert.equal(ru.passing_clean, true);
  assert.equal(ru.relay_refusal_enforced, true);
  assert.equal(ru.cache_intact_after_refusal, true);
  for (const k of ['broken_cold_ms', 'broken_warm_hit_median_ms', 'broken_warm_pass_median_ms', 'relay_cold_ms', 'relay_warm_median_ms']) {
    assert.ok(typeof ru[k] === 'number' && ru[k] >= 0, `rulings.${k}=${ru[k]}`);
  }

  // 5. held_mute
  const hm = data.sections.held_mute;
  assert.equal(hm.ok, true, JSON.stringify(hm));
  assert.equal(hm.ranges_count, 64);
  assert.equal(hm.held_silent_under_0_005, true);
  assert.equal(hm.unheld_preserved, true);
  assert.ok(hm.max_held_amplitude < 0.005, `max_held_amplitude=${hm.max_held_amplitude}`);
  assert.ok(hm.clip_duration_s > 0 && hm.proxy_ms > 0 && hm.realtime_x > 0 && hm.per_10min_s > 0);

  // 6. unattended
  const un = data.sections.unattended;
  assert.equal(un.ok, true, JSON.stringify(un));
  assert.equal(un.scene1_not_rerun, true);
  assert.equal(un.zero_duplicate_exports, true);
  assert.equal(un.blind_audition_hidden, true);
  assert.equal(un.prerender_ready, true);
  assert.equal(un.transient_529_retried, true);
  assert.equal(un.standing_no_parked, true);
  assert.equal(un.scene4_recovered_and_finished, true);
  assert.equal(un.keep_awake_acquired, true);
  assert.equal(un.keep_awake_released, true);
  assert.equal(un.keep_awake_zero_orphans, true);
  assert.equal(un.chain_ok, true);
  assert.equal(un.views_clean, true);
  assert.ok(typeof un.digest_cold_ms === 'number' && un.digest_cold_ms >= 0);
  assert.ok(typeof un.digest_warm_median_ms === 'number' && un.digest_warm_median_ms >= 0);

  // 7. scale10k
  const sc = data.sections.scale10k;
  assert.equal(sc.ok, true, JSON.stringify(sc));
  assert.equal(sc.clips, 1000);
  assert.ok(sc.incremental_ingest.total_ms >= 0 && sc.incremental_ingest.p50_ms >= 0 && sc.incremental_ingest.p95_ms >= 0);
  for (const k of ['list_assets', 'board_state', 'board_media_p0', 'board_media_deep', 'board_media_index', 'board_folders', 'board_coverage', 'agent_project', 'agent_footage', 'agent_find']) {
    assert.ok(sc.queries[k], `missing scale10k.queries.${k}`);
    assert.ok(sc.queries[k].cold_ms >= 0 && sc.queries[k].p50_ms >= 0 && sc.queries[k].p95_ms >= 0);
  }
  for (const [k, plan] of Object.entries(sc.query_plans)) {
    assert.equal(plan.has_table_scan, false, `scale10k query_plan ${k} had table scan: ${JSON.stringify(plan.details)}`);
  }
  assert.ok(sc.memory.peak_rss_mb > 0 && sc.memory.peak_heap_mb > 0);
  assert.equal(sc.proxy_eviction.cap_enforced, true);
  assert.equal(sc.proxy_eviction.held_intact, true);
  assert.equal(sc.proxy_eviction.offline_intact, true);
  assert.equal(sc.proxy_eviction.lru_order_exact, true);

  // Zero leftover temp directories inside scratch!
  assert.deepEqual(fs.readdirSync(scratch), [], 'scratch dir must be completely empty after run');
  fs.rmSync(scratch, { recursive: true, force: true });
});

test('scripts/bench-realsize.mjs supports --only subset, text output, and rejects invalid CLI flags cleanly', { timeout: 60000 }, async () => {
  const scratch = tmpDir('bench-realsize-only');
  try {
    const onlyJson = await runScript(['--quick', '--only', 'held_mute', '--json', '--port', '0', '--dir', scratch]);
    assert.equal(onlyJson.code, 0, onlyJson.stderr);
    const parsed = JSON.parse(onlyJson.stdout);
    assert.equal(parsed.ok, true);
    assert.deepEqual(Object.keys(parsed.sections), ['held_mute']);
    assert.equal(parsed.sections.held_mute.ok, true);
    assert.deepEqual(fs.readdirSync(scratch), []);

    const onlyText = await runScript(['--quick', '--only', 'held_mute', '--port', '0', '--dir', scratch]);
    assert.equal(onlyText.code, 0, onlyText.stderr);
    assert.match(onlyText.stdout, /held_mute/i);
    assert.ok(!onlyText.stdout.includes('\u2014'), 'output must not contain em dashes');
    assert.deepEqual(fs.readdirSync(scratch), []);

    const badSection = await runScript(['--only', 'nonexistent']);
    assert.equal(badSection.code, 2);
    assert.match(badSection.stderr, /usage:/i);

    const badPort = await runScript(['--port', '-5']);
    assert.equal(badPort.code, 2);
    assert.match(badPort.stderr, /usage:/i);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
