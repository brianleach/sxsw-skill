import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCRAPER_VERSION,
  buildOutputs,
  checkShape,
  cookieHeader,
  detailTargets,
  detailUrl,
  extractCsrf,
  normalizeEvent,
  parseSearchResponse,
  validateEvent,
  type EventDetail,
  type NormalizedEvent,
} from '../parse.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8');
const fixtureJson = (name: string) => JSON.parse(fixture(name));

const eventsSearch = () => parseSearchResponse(fixtureJson('search-events.json'), 'event');
const filmsSearch = () => parseSearchResponse(fixtureJson('search-films.json'), 'film');
const details: Record<string, EventDetail> = fixtureJson('details.json');

function normalizeAll(year = '2026'): NormalizedEvent[] {
  return [
    ...eventsSearch().hits.map(h => normalizeEvent(year, h, details[h._id], false)),
    ...filmsSearch().hits.map(h => normalizeEvent(year, h, details[h._id], true)),
  ];
}

function event(overrides: Partial<NormalizedEvent>): NormalizedEvent {
  return {
    id: 'X1', title: 'A session', description: '', date: '2026-03-12', start_time: '', end_time: '',
    venue: '', venue_address: '', venue_id: '', track: '', tags: [], format: '', event_type: 'Session',
    speakers: [], credential_types: [], experience_level: '', url: '', thumbnail_url: '',
    ...overrides,
  };
}

test('extractCsrf reads the token from a schedule page', () => {
  assert.equal(extractCsrf(fixture('schedule-page.html')), 'fixture-token-AbC123_xyz==');
});

test('extractCsrf finds a token on a 404 page too, so it is no sign the year is live', () => {
  assert.equal(extractCsrf(fixture('schedule-404.html')), 'fixture-404-token');
});

test('extractCsrf throws when the page has no token', () => {
  assert.throws(() => extractCsrf('<html><head></head></html>'), /Could not find a CSRF token/);
});

test('cookieHeader keeps only name=value pairs', () => {
  assert.equal(cookieHeader(['a=1; Path=/; HttpOnly', 'b=2; Secure']), 'a=1; b=2');
});

test('parseSearchResponse returns hits and aggregations', () => {
  const r = eventsSearch();
  assert.deepEqual(r.hits.map(h => h._id), ['PP1162126', 'OE46802']);
  assert.equal(r.aggregations.length, 2);
  assert.deepEqual(filmsSearch().hits.map(h => h._id), ['360306', '000001']);
});

test('parseSearchResponse throws on a changed shape instead of returning nothing', () => {
  assert.throws(() => parseSearchResponse(null, 'event'), /not a JSON object/);
  assert.throws(() => parseSearchResponse({ results: [] }, 'event'), /no "hits" array/);
  assert.throws(() => parseSearchResponse({ hits: [{ id: 'PP1' }] }, 'film'), /film search: hit 0 has no "_id"/);
  assert.deepEqual(parseSearchResponse({ hits: [] }, 'event').aggregations, []);
});

test('detailTargets marks films and honors --limit', () => {
  const all = detailTargets(eventsSearch(), filmsSearch());
  assert.deepEqual(all, [
    { id: 'PP1162126', isFilm: false },
    { id: 'OE46802', isFilm: false },
    { id: '360306', isFilm: true },
    { id: '000001', isFilm: true },
  ]);
  assert.deepEqual(detailTargets(eventsSearch(), filmsSearch(), 3).map(t => t.id), ['PP1162126', 'OE46802', '360306']);
});

test('detailUrl uses the year and the films path for films', () => {
  assert.equal(detailUrl('2031', 'PP1', false), 'https://schedule.sxsw.com/api/web/2031/events/PP1');
  assert.equal(detailUrl('2031', '42', true), 'https://schedule.sxsw.com/api/web/2031/films/42');
});

test('normalizeEvent merges search and detail fields and flattens tag objects to names', () => {
  const [panel] = normalizeAll('2031');
  assert.equal(panel.id, 'PP1162126');
  assert.equal(panel.title, 'Building a New, Future-Proof University in 2026');
  assert.match(panel.description, /This session looks at what it took\.$/);
  assert.equal(panel.date, '2026-03-12');
  assert.equal(panel.venue, 'Waterloo Ballroom 5-6');
  assert.equal(panel.venue_address, 'Example address 1');
  assert.equal(panel.venue_id, 'V2415');
  assert.equal(panel.track, 'Workplace');
  assert.deepEqual(panel.tags, ['Post-Secondary Learning', 'Design Thinking']);
  assert.deepEqual(panel.speakers, [
    { name: 'Panelist One', title: 'Founder', company: 'Example University' },
    { name: 'Panelist Two', title: 'Moderator', company: 'Example Media' },
  ]);
  assert.equal(panel.experience_level, 'Deep Understanding');
  assert.equal(panel.url, 'https://schedule.sxsw.com/2031/events/PP1162126');
});

test('normalizeEvent takes a film date and venue from its first screening and adds directors', () => {
  const film = normalizeAll().find(e => e.id === '000001')!;
  assert.equal(film.date, '2026-03-13');
  assert.equal(film.start_time, '2026-03-13T20:00:00Z');
  assert.equal(film.venue, 'Violet Crown 2');
  assert.equal(film.venue_id, 'V1926');
  assert.equal(film.format, 'Film Screening');
  assert.equal(film.event_type, 'Screening');
  assert.deepEqual(film.tags, ['Documentary']);
  assert.deepEqual(film.speakers.map(s => `${s.name}/${s.title}`), ['Producer One/Producer', 'Director One/Director']);
});

test('normalizeEvent keeps a film with no screenings as an undated screening', () => {
  const film = normalizeAll().find(e => e.id === '360306')!;
  assert.equal(film.date, '');
  assert.equal(film.event_type, 'Screening');
  assert.equal(film.track, 'Documentary Spotlight');
  assert.equal(validateEvent(film), null);
});

test('normalizeEvent works from the search hit alone when the detail fetch failed', () => {
  const hit = eventsSearch().hits[0];
  const evt = normalizeEvent('2026', hit, undefined, false);
  assert.equal(evt.title, hit._source.name);
  assert.equal(evt.track, 'Workplace');
  assert.deepEqual(evt.speakers, [{ name: 'Panelist One', title: 'Founder', company: 'Example University' }]);
});

test('validateEvent needs an id, a title, and a date or a known undated type', () => {
  assert.equal(validateEvent(event({})), null);
  assert.equal(validateEvent(event({ id: '' })), 'no id');
  assert.equal(validateEvent(event({ title: '' })), 'no title');
  assert.equal(validateEvent(event({ date: '', event_type: 'Special Event' })), null);
  assert.match(validateEvent(event({ date: '', event_type: 'Party' })) ?? '', /not a known undated type/);
  assert.match(validateEvent(event({ date: '', event_type: '' })) ?? '', /not a known undated type/);
});

test('checkShape counts undated events and passes the fixture', () => {
  const shape = checkShape(normalizeAll());
  assert.equal(shape.total, 4);
  assert.equal(shape.invalid.length, 0);
  assert.equal(shape.undated, 2);
  assert.equal(shape.ok, true);
});

test('checkShape fails over the invalid share and passes at it', () => {
  const good = Array.from({ length: 19 }, (_, i) => event({ id: `G${i}` }));
  const atLimit = [...good, event({ id: 'B1', title: '' })]; // 1 of 20 = 5%
  assert.equal(checkShape(atLimit).ok, true);
  const over = [...good, event({ id: 'B1', title: '' }), event({ id: 'B2', title: '' })]; // 2 of 21
  const shape = checkShape(over);
  assert.equal(shape.ok, false);
  assert.deepEqual(shape.invalid, [{ id: 'B1', reason: 'no title' }, { id: 'B2', reason: 'no title' }]);
  assert.equal(checkShape(over, 0.1).ok, true);
});

test('checkShape fails an empty scrape', () => {
  assert.equal(checkShape([]).ok, false);
});

test('buildOutputs writes the calendar range, version and a sorted index', () => {
  const { schedule, index } = buildOutputs(normalizeAll(), { start: '2026-03-12', end: '2026-03-18' }, eventsSearch().aggregations, '2026-02-26T03:00:00.000Z');
  assert.equal(schedule.scraper_version, SCRAPER_VERSION);
  assert.equal(schedule.scraped_at, '2026-02-26T03:00:00.000Z');
  assert.deepEqual(schedule.date_range, { start: '2026-03-12', end: '2026-03-18' });
  assert.equal(schedule.event_count, 4);
  assert.deepEqual(schedule.events.map(e => e.id), ['OE46802', '360306', 'PP1162126', '000001']);

  assert.equal(index.scraper_version, SCRAPER_VERSION);
  assert.equal(index.event_count, 4);
  assert.deepEqual(index.byDate, { '2026-03-12': ['PP1162126'], '2026-03-13': ['000001'] });
  assert.deepEqual(index.byTrack['Design Thinking'], ['PP1162126']);
  assert.equal(index.byTrack['[object Object]'], undefined);
  assert.deepEqual(index.byType['Screening'], ['360306', '000001']);
  assert.deepEqual(index.bySpeaker['Director One'], ['000001']);
  assert.deepEqual(index.keywords['university'], ['PP1162126']);
  assert.deepEqual(index.aggregations?.event_type, [{ key: 'Session', count: 1 }, { key: 'Special Event', count: 1 }]);
});

test('no year literal is left in the scraper source', () => {
  for (const file of ['scrape.ts', 'parse.ts', 'scrape.sh']) {
    const src = fs.readFileSync(path.join(here, '..', file), 'utf8');
    assert.doesNotMatch(src, /\b20\d\d\b/, `${file} contains a year literal`);
  }
});
