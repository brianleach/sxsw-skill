import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'sxsw.ts');
const FIXTURE_DATA = path.join(here, 'fixtures', 'data');

// Fixture calendar: 2040 (March 10-14) has a 20-event schedule, 2041 has none.
function run(args: string[], env: Record<string, string> = {}, dataDir: string | null = FIXTURE_DATA) {
  const base = { ...process.env };
  delete base.SXSW_YEAR;
  delete base.SXSW_NOW;
  delete base.SXSW_DATA_DIR;
  if (dataDir) base.SXSW_DATA_DIR = dataDir;
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...base, ...env }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function json(args: string[], env: Record<string, string> = {}) {
  const r = run([...args, '--json'], env);
  return { code: r.code, data: JSON.parse(r.out) };
}

test('events --date returns that day of the fixture', () => {
  const { code, data } = json(['events', '--date', '2040-03-12']);
  assert.equal(code, 0);
  assert.equal(data.title, 'SXSW 2040 Events (date=2040-03-12)');
  assert.equal(data.total_matching, 4);
  assert.equal(data.scraped_at, '2040-02-20T03:00:00.000Z');
  assert.ok(data.events.every((e: { date: string }) => e.date === '2040-03-12'));
});

test('speakers lists and searches fixture speakers', () => {
  const list = json(['speakers']);
  assert.equal(list.code, 0);
  assert.equal(list.data.total, 9);
  assert.equal(list.data.speakers[0].name, 'Speaker Shared');
  assert.equal(list.data.scraped_at, '2040-02-20T03:00:00.000Z');

  const search = json(['speakers', '--search', 'shared']);
  assert.equal(search.data.speakers[0].session_count, 5);
  assert.equal(search.data.events.length, 5);
});

test('recommend --json lists keynotes and featured sessions', () => {
  const { code, data } = json(['recommend']);
  assert.equal(code, 0);
  assert.equal(data.title, 'SXSW 2040 Must-See Events (Keynotes, Featured Sessions, Fireside Chats)');
  assert.equal(data.total, 8);
  assert.ok(data.events.every((e: { format: string }) => /keynote|featured session/i.test(e.format)));
});

test('year comes from --year, then SXSW_YEAR, then the latest year with data', () => {
  assert.equal(json(['info']).data.year, 2040);
  assert.equal(json(['info', '--year', '2040'], { SXSW_YEAR: '2041' }).data.year, 2040);
  const fromEnv = json(['info'], { SXSW_YEAR: '2041' });
  assert.equal(fromEnv.data.status, 'no_data');
  assert.equal(fromEnv.data.year, 2041);
});

test('a calendar year without data says so and exits 3', () => {
  const text = run(['events', '--year', '2041']);
  assert.equal(text.code, 3);
  assert.equal(
    text.out.trim(),
    'The SXSW 2041 schedule is not loaded yet (festival March 9-13, 2041, dates announced). Showing nothing for 2041; use --year 2040 for 2040.\n' +
      'To load it: run "sxsw.ts check --year 2041", and once it says published, "sxsw.ts refresh --year 2041".',
  );
  assert.doesNotMatch(text.out, /No events found/);

  const { code, data } = json(['today', '--year', '2041']);
  assert.equal(code, 3);
  assert.equal(data.status, 'no_data');
  assert.equal(data.latest_year_with_data, 2040);
  assert.deepEqual(data.festival, { start: '2041-03-09', end: '2041-03-13', status: 'announced' });
});

test('a malformed year is rejected', () => {
  const r = run(['info', '--year', '40']);
  assert.equal(r.code, 1);
  assert.match(r.err, /four digits/);
});

test('today before the festival counts the days until it', () => {
  const { code, data } = json(['today'], { SXSW_NOW: '2040-03-01T18:00:00Z' });
  assert.equal(code, 0);
  assert.equal(data.status, 'outside_festival');
  assert.equal(data.days_until, 9);
  assert.equal(data.scraped_at, '2040-02-20T03:00:00.000Z');
  const text = run(['today'], { SXSW_NOW: '2040-03-01T18:00:00Z' });
  assert.match(text.out, /SXSW 2040 \(March 10-14, 2040\) starts in 9 days\./);
  assert.doesNotMatch(text.out, /2041/);
});

test('today during the festival lists the day in Austin time', () => {
  // 03:00 UTC on March 12 is still March 11 in Austin.
  const { code, data } = json(['today'], { SXSW_NOW: '2040-03-12T03:00:00Z' });
  assert.equal(code, 0);
  assert.equal(data.title, 'SXSW 2040 Events (date=2040-03-11)');
  assert.equal(data.total_matching, 4);
  const tomorrow = json(['tomorrow'], { SXSW_NOW: '2040-03-12T03:00:00Z' });
  assert.equal(tomorrow.data.title, 'SXSW 2040 Events (date=2040-03-12)');
});

test('today after the festival counts the days since and names the next year', () => {
  const { data } = json(['today'], { SXSW_NOW: '2040-03-20T18:00:00Z' });
  assert.equal(data.days_since, 6);
  assert.equal(data.next_year_without_data, 2041);
  const text = run(['today'], { SXSW_NOW: '2040-03-20T18:00:00Z' });
  assert.match(text.out, /ended 6 days ago/);
  assert.match(text.out, /SXSW 2041 \(March 9-13, 2041\) is in the calendar, but its schedule is not loaded yet\./);
  assert.match(text.out, /Data freshness: scraped 2040-02-20T03:00:00.000Z/);
});

test('info counts match the fixture and the calendar', () => {
  const { data } = json(['info']);
  assert.equal(data.event_count, 20);
  assert.deepEqual(data.counts, { dates: 5, tracks: 4, venues: 4, formats: 5, speakers: 9, keywords: 12 });
  assert.equal(data.festival.start, '2040-03-10');
  const text = run(['info']);
  assert.match(text.out, /SXSW 2040 runs March 10-14 in Example City/);
});

// The bundled 2026 data must answer exactly as it did before the CLI became
// year-agnostic, apart from the data age lines and field added since, and the
// JSON tags, which are now names rather than the scraped tag objects.
test('2026 events --date 2026-03-14 matches the pre-change output', () => {
  const env = { SXSW_NOW: '2026-12-01T12:00:00Z' };
  const text = run(['events', '--date', '2026-03-14'], env, null);
  assert.equal(text.code, 0);
  assert.match(text.out, /^Data age: 278 days$/m);
  const withoutAge = text.out.split('\n').filter(line => !line.startsWith('Data age: ')).join('\n');
  assert.equal(
    createHash('sha256').update(withoutAge).digest('hex'),
    '733c2b26f24767997c47ff30417a1e9ecd4f382e365d874e373b0447ee325ce7',
  );
  const asJson = run(['events', '--date', '2026-03-14', '--json'], env, null);
  const parsed = JSON.parse(asJson.out);
  assert.equal(parsed.data_age.stale, false);
  delete parsed.data_age;
  assert.equal(
    createHash('sha256').update(JSON.stringify(parsed, null, 2) + '\n').digest('hex'),
    '7c4165b59d9c1b2978ac9cbbc99c1699208b7238596bf48b993c0a01eed94e30',
  );
});

// FX001 carries tags in the older object shape (one with an empty name) and the
// index carries the stale "[object Object]" track key those scrapes wrote.
test('events --track with no match exits 0 on object-shaped tags', () => {
  const { code, data } = json(['events', '--track', 'zzzz']);
  assert.equal(code, 0);
  assert.equal(data.total_matching, 0);
});

test('events --track never matches through the stale [object Object] key', () => {
  const { code, data } = json(['events', '--track', 'object']);
  assert.equal(code, 0);
  assert.equal(data.total_matching, 0);
});

test('events --track finds an event by an object tag name', () => {
  const { code, data } = json(['events', '--track', 'hydroponics']);
  assert.equal(code, 0);
  assert.equal(data.total_matching, 1);
  assert.equal(data.events[0].id, 'FX001');
  assert.deepEqual(data.events[0].tags, ['Gardening', 'Hydroponics']);
});

test('events --search falls back to object tag names', () => {
  const hit = json(['events', '--search', 'hydroponics']);
  assert.equal(hit.code, 0);
  assert.equal(hit.data.total_matching, 1);
  assert.equal(hit.data.events[0].id, 'FX001');
  const miss = json(['events', '--search', 'zzzz']);
  assert.equal(miss.code, 0);
  assert.equal(miss.data.total_matching, 0);
});

test('the stale track key is not counted as a track', () => {
  assert.equal(json(['info']).data.counts.tracks, 4);
  const names = json(['tracks']).data.tracks.map((t: { key?: string; name?: string }) => t.key ?? t.name);
  assert.ok(!names.includes('[object Object]'));
});
