import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NotPublishedError, previousFile, refreshYear, scheduleFile } from '../scraper/refresh.ts';
import { loadFixture, startStub, STUB_YEAR } from '../scripts/stub.ts';

const RANGE = { start: '2040-03-10', end: '2040-03-14' };

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-refresh-'));
}

function events(dir: string): { id: string; date: string; venue: string; description: string }[] {
  return JSON.parse(fs.readFileSync(scheduleFile(dir, STUB_YEAR), 'utf8')).events;
}

test('refresh writes atomically and keeps the replaced schedule as .prev.json', async () => {
  const stub = await startStub();
  const dir = tmpDir();
  try {
    const opts = { year: STUB_YEAR, base: stub.url, writeDir: dir, range: RANGE };
    const first = await refreshYear({ ...opts, readDir: null, now: new Date('2040-03-09T12:00:00Z') });
    assert.equal(first.mode, 'search');
    assert.equal(first.event_count, 5);
    assert.equal(first.files.previous, null);
    assert.equal(fs.existsSync(previousFile(dir, STUB_YEAR)), false);
    const firstText = fs.readFileSync(scheduleFile(dir, STUB_YEAR), 'utf8');

    stub.mutate();
    const second = await refreshYear({ ...opts, readDir: dir, now: new Date('2040-03-11T06:00:00Z') });
    assert.equal(second.previous_scraped_at, '2040-03-09T12:00:00.000Z');
    assert.equal(fs.readFileSync(previousFile(dir, STUB_YEAR), 'utf8'), firstText);
    assert.equal(JSON.parse(fs.readFileSync(scheduleFile(dir, STUB_YEAR), 'utf8')).scraped_at, '2040-03-11T06:00:00.000Z');
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), [], 'no temp file is left behind');
    assert.ok(stub.requests.every(r => /^(GET|POST) \//.test(r)));
  } finally {
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed shape check writes nothing', async () => {
  const state = loadFixture();
  state.events[0]._source.name = '';
  state.details[state.events[0]._id] = {};
  const stub = await startStub(state);
  const dir = tmpDir();
  try {
    await assert.rejects(
      refreshYear({ year: STUB_YEAR, base: stub.url, readDir: null, writeDir: dir, range: RANGE, now: new Date(), maxInvalidShare: 0 }),
      /failed validation.*Nothing was written/,
    );
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--limit fetches only the first details; the rest keep their earlier fields', async () => {
  const stub = await startStub();
  const dir = tmpDir();
  try {
    const opts = { year: STUB_YEAR, base: stub.url, writeDir: dir, range: RANGE };
    await refreshYear({ ...opts, readDir: null, now: new Date('2040-03-09T12:00:00Z') });
    stub.state.details.MS4000004.description = 'changed upstream';
    const before = stub.requests.length;
    const r = await refreshYear({ ...opts, readDir: dir, now: new Date('2040-03-10T12:00:00Z'), limit: 2 });
    assert.equal(r.details_fetched, 2);
    assert.equal(stub.requests.slice(before).filter(q => q.startsWith('GET /api/')).length, 2);
    assert.equal(events(dir).find(e => e.id === 'MS4000004')?.description, 'A placeholder showcase.');
  } finally {
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('when search fails, the known ids are refreshed and nothing is dropped', async () => {
  const good = await startStub();
  const dir = tmpDir();
  try {
    await refreshYear({ year: STUB_YEAR, base: good.url, readDir: null, writeDir: dir, range: RANGE, now: new Date('2040-03-09T12:00:00Z') });
  } finally {
    await good.close();
  }
  const state = loadFixture();
  state.details.PP4000001.description = 'Updated description.';
  const broken = await startStub(state, { searchStatus: 500 });
  try {
    const r = await refreshYear({ year: STUB_YEAR, base: broken.url, readDir: dir, writeDir: dir, range: RANGE, now: new Date('2040-03-10T12:00:00Z') });
    assert.equal(r.mode, 'known_ids');
    assert.match(r.search_error!, /500/);
    assert.equal(r.event_count, 5);
    const byId = new Map(events(dir).map(e => [e.id, e]));
    assert.equal(byId.get('PP4000001')?.description, 'Updated description.');
    assert.equal(byId.get('PP4000002')?.date, '2040-03-11', 'dates are kept from the earlier data');
  } finally {
    await broken.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unpublished year throws NotPublishedError and writes nothing', async () => {
  const stub = await startStub();
  const dir = tmpDir();
  try {
    await assert.rejects(
      refreshYear({ year: '2027', base: stub.url, readDir: null, writeDir: dir, range: RANGE, now: new Date() }),
      NotPublishedError,
    );
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
