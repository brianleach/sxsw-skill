import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_EXIT_CODES, checkYear, formatCheck } from '../scripts/check.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'sxsw.ts');

// A stubbed fetch: each URL answers from the map; no network.
function stubFetch(answers: Record<string, number | Error | { status: number; url: string }>) {
  const calls: { url: string; method: string }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const answer = answers[url];
    if (answer === undefined) throw new Error(`unexpected fetch ${url}`);
    if (answer instanceof Error) throw answer;
    const { status, url: finalUrl } = typeof answer === 'number' ? { status: answer, url } : answer;
    const res = new Response(status === 204 ? null : 'body', { status });
    Object.defineProperty(res, 'url', { value: finalUrl });
    return res;
  };
  return { fetchImpl, calls };
}

const PAGE = 'https://schedule.sxsw.com/2031';
const DETAIL = 'https://schedule.sxsw.com/api/web/2031/events/PP1150698';

test('check reports published on a 200 schedule page, with two GETs and no POST', async () => {
  const { fetchImpl, calls } = stubFetch({ [PAGE]: 200, [DETAIL]: 200 });
  const r = await checkYear('2031', { fetchImpl });
  assert.equal(r.state, 'published');
  assert.equal(r.schedule.status, 200);
  assert.equal(r.detail?.status, 200);
  assert.deepEqual(calls, [{ url: PAGE, method: 'GET' }, { url: DETAIL, method: 'GET' }]);
  assert.equal(CHECK_EXIT_CODES[r.state], 0);
  assert.match(formatCheck(r), /The SXSW 2031 schedule is published\./);
});

test('check reports not_published on a 404 schedule page', async () => {
  const { fetchImpl } = stubFetch({ [PAGE]: 404, [DETAIL]: 404 });
  const r = await checkYear('2031', { fetchImpl });
  assert.equal(r.state, 'not_published');
  assert.equal(r.reason, 'schedule page returned 404');
  assert.equal(r.detail?.status, 404);
  assert.equal(CHECK_EXIT_CODES[r.state], 4);
  assert.match(formatCheck(r), /not published yet/);
});

test('check reports unreachable on a network error, with no detail GET', async () => {
  const err = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  const { fetchImpl, calls } = stubFetch({ [PAGE]: err });
  const r = await checkYear('2031', { fetchImpl });
  assert.equal(r.state, 'unreachable');
  assert.equal(r.schedule.status, null);
  assert.equal(r.schedule.error, 'fetch failed (ECONNREFUSED)');
  assert.equal(r.detail, null);
  assert.equal(calls.length, 1);
  assert.equal(CHECK_EXIT_CODES[r.state], 5);
  assert.match(formatCheck(r), /unreachable/);
});

test('check reports unreachable with the status on a non-404 failure', async () => {
  const { fetchImpl } = stubFetch({ [PAGE]: 503, [DETAIL]: 503 });
  const r = await checkYear('2031', { fetchImpl });
  assert.equal(r.state, 'unreachable');
  assert.equal(r.reason, 'schedule page returned 503');
});

test('check does not call a redirect off the year published', async () => {
  const { fetchImpl } = stubFetch({ [PAGE]: { status: 200, url: 'https://schedule.sxsw.com/2030' }, [DETAIL]: 404 });
  const r = await checkYear('2031', { fetchImpl });
  assert.equal(r.state, 'not_published');
  assert.match(r.reason, /redirected to https:\/\/schedule\.sxsw\.com\/2030/);
});

test('check takes the probe id and refuses a bad year', async () => {
  const detail = 'https://schedule.sxsw.com/api/web/2031/events/XYZ';
  const { fetchImpl, calls } = stubFetch({ [PAGE]: 200, [detail]: 404 });
  await checkYear('2031', { fetchImpl, probeId: 'XYZ' });
  assert.equal(calls[1].url, detail);
  await assert.rejects(checkYear('31', { fetchImpl }), /four digits/);
});

test('exit codes are distinct per state and from the CLI error and no-data codes', () => {
  const codes = Object.values(CHECK_EXIT_CODES);
  assert.equal(new Set(codes).size, 3);
  assert.ok(!codes.includes(1) && !codes.includes(3));
});

test('sxsw check without a year fails before any request', () => {
  const env = { ...process.env };
  delete env.SXSW_YEAR;
  const r = spawnSync(process.execPath, [CLI, 'check'], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /check needs a year/);
  const bad = spawnSync(process.execPath, [CLI, 'check', '--year', '27'], { env, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /four digits/);
});
