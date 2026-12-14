#!/usr/bin/env node

/**
 * The milestone demo: `npm run demo`.
 *
 * Runs the plugin's CLI by its path from a temporary working directory against
 * a local stub schedule host (scripts/stub.ts); no request leaves this machine.
 *   1. info --year 2026 from the bundled data
 *   2. check --year 2027 against the stub, which answers 404: not_published
 *   3. refresh the stub's fixture year into a temporary user data folder
 *   4. change the stub (one cancelled, one moved, one added, one film dated),
 *      refresh again, and print changes
 *   5. the data age, fresh and then stale during the festival
 *   6. plugin.json: test/plugin.test.ts, and `claude plugin validate`
 *      when the claude CLI is installed
 * Exits non-zero on the first step whose output is not what it should be.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STUB_YEAR, startStub } from './stub.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'skill', 'scripts', 'sxsw.ts');

export interface DemoResult {
  ok: boolean;
  steps: { name: string; ok: boolean; detail?: string }[];
  stubRequests: string[];
}

// Async, so the in-process stub keeps answering while the CLI runs.
function runNode(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

function onPath(bin: string): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some(dir => dir && fs.existsSync(path.join(dir, bin)));
}

export async function runDemo(print: (line: string) => void = line => console.log(line)): Promise<DemoResult> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-demo-cwd-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-demo-data-'));
  const stub = await startStub();
  const result: DemoResult = { ok: true, steps: [], stubRequests: stub.requests };
  const fixtureYear = STUB_YEAR;
  fs.writeFileSync(path.join(dataDir, 'festivals.json'), JSON.stringify({ years: { [fixtureYear]: stub.state.calendar } }, null, 2));

  const base = { ...process.env };
  for (const k of ['SXSW_YEAR', 'SXSW_NOW', 'SXSW_DATA_DIR', 'SXSW_BASE_URL', 'CLAUDE_PLUGIN_DATA']) delete base[k];

  const cli = async (args: string[], env: Record<string, string> = {}) => {
    const shown = Object.entries(env).map(([k, v]) => `${k}=${v} `).join('');
    print(`\n$ ${shown}node ${CLI} ${args.join(' ')}`);
    const r = await runNode([CLI, ...args], cwd, { ...base, ...env });
    const out = r.stdout.trimEnd();
    if (out) print(out);
    if (r.stderr.trim()) print(r.stderr.trimEnd().split('\n').map(l => `  (stderr) ${l}`).join('\n'));
    print(`[exit ${r.code}]`);
    return { code: r.code, out: r.stdout };
  };
  const step = (name: string, ok: boolean, detail?: string) => {
    result.steps.push({ name, ok, detail });
    if (!ok) result.ok = false;
    print(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`);
    return ok;
  };
  const stubEnv = { SXSW_BASE_URL: stub.url, SXSW_DATA_DIR: dataDir };

  try {
    print(`Working directory: ${cwd}`);
    print(`Plugin root: ${ROOT}`);
    print(`Stub schedule host: ${stub.url}`);
    print(`User data folder: ${dataDir}`);

    print('\n== 1. info --year 2026 from the bundled data ==');
    const info = await cli(['info', '--year', '2026'], { SXSW_NOW: '2026-12-14T12:00:00Z' });
    if (!step('info --year 2026 answers from bundled data', info.code === 0 && /SXSW 2026 Dataset Info/.test(info.out) && /Total events: 3442/.test(info.out))) return result;

    print('\n== 2. check --year 2027 against the stub (404) ==');
    const check = await cli(['check', '--year', '2027'], { SXSW_BASE_URL: stub.url });
    if (!step('check --year 2027 reports not_published', check.code === 4 && /state:\s+not_published/.test(check.out))) return result;

    print(`\n== 3. refresh ${fixtureYear} from the stub ==`);
    const first = await cli(['refresh', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-09T12:00:00Z' });
    const firstOk = first.code === 0 && /Refreshed SXSW 2040: 5 events/.test(first.out) && /Previous data: none/.test(first.out);
    if (!step('first refresh writes 5 events', firstOk)) return result;

    print('\n== 4. the stub changes; refresh again and list the changes ==');
    stub.mutate();
    const second = await cli(['refresh', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-11T06:00:00Z' });
    const prev = path.join(dataDir, `sxsw-${fixtureYear}.prev.json`);
    if (!step('second refresh keeps the replaced data as .prev.json', second.code === 0 && fs.existsSync(prev))) return result;
    const changes = await cli(['changes', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-11T07:00:00Z' });
    const asJson = await runNode([CLI, 'changes', '--year', fixtureYear, '--json'], cwd, { ...base, ...stubEnv });
    const counts = asJson.code === 0 ? JSON.parse(asJson.stdout).counts : null;
    const want = { added: 1, removed: 1, rescheduled: 1, newly_dated: 1 };
    if (!step('changes lists one added, removed, rescheduled and newly dated event', changes.code === 0 && JSON.stringify(counts) === JSON.stringify(want), JSON.stringify(counts))) return result;

    print('\n== 5. data age ==');
    const fresh = await cli(['events', '--date', '2040-03-12', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-11T07:00:00Z' });
    if (!step('one-hour-old data during the festival carries no stale note', fresh.code === 0 && /^Data age: 1 hour \(festival in progress\)$/m.test(fresh.out) && !/old during the festival/.test(fresh.out))) return result;
    const stale = await cli(['today', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-12T18:00:00Z' });
    if (!step('36-hour-old data during the festival suggests refresh or the web', stale.code === 0 && /data is 36 hours old during the festival: run "sxsw\.ts refresh --year 2040"/.test(stale.out))) return result;
    const ages = await cli(['info', '--year', fixtureYear], { ...stubEnv, SXSW_NOW: '2040-03-12T18:00:00Z' });
    if (!step('info shows the data age of every year', ages.code === 0 && /2026: scraped 2026-02-26T03:00:06\.272Z, \d+ days old \(bundled data\)/.test(ages.out) && /2040: scraped 2040-03-11T06:00:00\.000Z, 36 hours old \(user data/.test(ages.out))) return result;

    print('\n== 6. plugin.json ==');
    print('$ node --test test/plugin.test.ts');
    const pluginCheck = spawnSync(process.execPath, ['--test', path.join(ROOT, 'test', 'plugin.test.ts')], { cwd: ROOT, env: base, encoding: 'utf8' });
    print(pluginCheck.stdout.split('\n').filter(l => /^(ok|not ok|# (tests|pass|fail))/.test(l)).join('\n'));
    if (!step('plugin.json tests pass', pluginCheck.status === 0)) return result;
    if (onPath('claude')) {
      print(`$ claude plugin validate ${ROOT}`);
      const v = spawnSync('claude', ['plugin', 'validate', ROOT], { encoding: 'utf8', timeout: 120_000 });
      print((v.stdout + v.stderr).split('\n').filter(l => /Validation|Provides|skills:|error/i.test(l)).join('\n'));
      if (!step('claude plugin validate passes', v.status === 0)) return result;
    } else {
      print('claude CLI not installed: claude plugin validate skipped');
    }

    print(`\nThe stub answered ${stub.requests.length} requests; check and refresh were pointed only at it.`);
    return result;
  } finally {
    await stub.close();
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await runDemo();
  console.log(`\n${r.ok ? 'Demo passed' : 'Demo FAILED'}: ${r.steps.filter(s => s.ok).length} of ${r.steps.length} steps.`);
  process.exit(r.ok ? 0 : 1);
}
