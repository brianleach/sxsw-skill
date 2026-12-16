import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'sxsw.ts');
const FIXTURE = path.join(here, 'fixtures', 'data');

// A user data folder holding the fixture schedule relabelled as 2026, scraped at `scrapedAt`.
function userDir(scrapedAt: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-user-'));
  const schedule = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'sxsw-2040-schedule.json'), 'utf8'));
  schedule.scraped_at = scrapedAt;
  fs.writeFileSync(path.join(dir, 'sxsw-2026-schedule.json'), JSON.stringify(schedule));
  fs.copyFileSync(path.join(FIXTURE, 'sxsw-2040-index.json'), path.join(dir, 'sxsw-2026-index.json'));
  return dir;
}

function info(env: Record<string, string>, year = '2026') {
  const base = { ...process.env };
  for (const k of ['SXSW_YEAR', 'SXSW_DATA_DIR', 'CLAUDE_PLUGIN_DATA', 'SXSW_BASE_URL']) delete base[k];
  const r = spawnSync(process.execPath, [CLI, 'info', '--year', year, '--json'], { env: { ...base, SXSW_NOW: '2026-12-01T00:00:00Z', ...env }, encoding: 'utf8' });
  return { code: r.status, data: JSON.parse(r.stdout) };
}

test('SXSW_DATA_DIR is read before the bundled data', () => {
  const dir = userDir('2026-03-13T00:00:00.000Z');
  try {
    const { data } = info({ SXSW_DATA_DIR: dir });
    assert.equal(data.scraped_at, '2026-03-13T00:00:00.000Z');
    assert.equal(data.event_count, 20);
    assert.equal(data.data_age.age, '263 days');
    assert.deepEqual(data.data_by_year.map((y: { year: number; source: string }) => [y.year, y.source]), [[2026, 'user']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLAUDE_PLUGIN_DATA is the user data folder when SXSW_DATA_DIR is unset, and SXSW_DATA_DIR wins over it', () => {
  const plugin = userDir('2026-03-13T00:00:00.000Z');
  const explicit = userDir('2026-03-14T00:00:00.000Z');
  try {
    assert.equal(info({ CLAUDE_PLUGIN_DATA: plugin }).data.scraped_at, '2026-03-13T00:00:00.000Z');
    assert.equal(info({ CLAUDE_PLUGIN_DATA: plugin, SXSW_DATA_DIR: explicit }).data.scraped_at, '2026-03-14T00:00:00.000Z');
  } finally {
    fs.rmSync(plugin, { recursive: true, force: true });
    fs.rmSync(explicit, { recursive: true, force: true });
  }
});

test('a year missing from the user folder falls back to the bundled data', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-user-'));
  try {
    const { code, data } = info({ SXSW_DATA_DIR: empty });
    assert.equal(code, 0);
    assert.equal(data.event_count, 3442);
    assert.equal(data.data_by_year[0].source, 'bundled');
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('a year missing in both suggests check, then refresh', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-user-'));
  try {
    const { code, data } = info({ SXSW_DATA_DIR: empty }, '2027');
    assert.equal(code, 3);
    assert.equal(data.status, 'no_data');
    assert.equal(data.next_step, 'To load it: run "sxsw.ts check --year 2027", and once it says published, "sxsw.ts refresh --year 2027".');
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});
