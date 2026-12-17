#!/usr/bin/env node

/**
 * SXSW Schedule CLI (any festival year with data loaded)
 *
 * Security manifest:
 *   Env vars read: SXSW_YEAR (default year), SXSW_DATA_DIR (user data folder,
 *     read before the bundled ../data; else CLAUDE_PLUGIN_DATA when set),
 *     SXSW_BASE_URL (schedule host for check and refresh, for a local stub),
 *     SXSW_NOW (ISO date-time used as "now", for tests and the demo)
 *   External endpoints: none, except `check` (two GETs to schedule.sxsw.com,
 *     see check.ts) and `refresh` (the scraper's search POSTs and detail GETs,
 *     see ../../scraper/refresh.ts); every other command reads local data only
 *   Local files read: festivals.json, sxsw-<year>-schedule.json,
 *     sxsw-<year>-index.json and sxsw-<year>.prev.json, in the user data folder
 *     first, then the bundled data/
 *   Local files written: by `refresh` only: the year's schedule, index and
 *     .prev.json in the user data folder (the bundled data/ when none is set)
 *   User input: CLI arguments only (sanitized via parseArgs)
 */

import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkYear, formatCheck, scheduleHost, CHECK_EXIT_CODES } from './check.ts';
import { ageLines, dataAge, type DataAge } from './freshness.ts';
import { countByKind, diffSchedules, groupByDay, type Change, type Slot } from './changes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DIR = path.join(__dirname, '..', 'data');
const DEFAULT_TIME_ZONE = 'America/Chicago';

// The user data folder: refreshed data lives here and is read before the
// bundled copy. In the plugin it is CLAUDE_PLUGIN_DATA, which survives updates.
function userDataDir(): string | undefined {
  return process.env.SXSW_DATA_DIR || process.env.CLAUDE_PLUGIN_DATA || undefined;
}

// Folders to read, in order: the user data folder, then the bundled data.
function dataDirs(): string[] {
  const user = userDataDir();
  return user && path.resolve(user) !== path.resolve(BUNDLED_DIR) ? [user, BUNDLED_DIR] : [BUNDLED_DIR];
}

// Exit code for "this year is known but its schedule is not loaded".
const EXIT_NO_DATA = 3;

// Set once in main() from --year, SXSW_YEAR, or the latest year with data.
let YEAR = '';
let SCHEDULE_FILE = '';
let INDEX_FILE = '';

// ── Interfaces ─────────────────────────────────────────────────────

interface Speaker {
  name: string;
  title: string;
  company: string;
}

interface SXSWEvent {
  id: string;
  title: string;
  description: string;
  date: string;
  start_time: string;
  end_time: string;
  venue: string;
  venue_address: string;
  venue_id: string;
  track: string;
  tags: string[];
  format: string;
  event_type: string;
  speakers: Speaker[];
  credential_types: string[];
  experience_level: string;
  url: string;
  thumbnail_url: string;
}

interface Schedule {
  scraped_at: string;
  event_count: number;
  date_range: { start: string; end: string };
  events: SXSWEvent[];
}

interface SearchIndex {
  byDate: Record<string, string[]>;
  byTrack: Record<string, string[]>;
  byVenue: Record<string, string[]>;
  byFormat: Record<string, string[]>;
  byType: Record<string, string[]>;
  bySpeaker: Record<string, string[]>;
  keywords: Record<string, string[]>;
  scraped_at?: string;
  event_count?: number;
  aggregations?: Record<string, { key: string; count: number }[]>;
}

interface Festival {
  start: string;
  end: string;
  time_zone?: string;
  status?: string;
  status_note?: string;
  city?: string;
  key_dates?: { date: string; note: string }[];
  notes?: string[];
}

interface EventFilterOptions {
  year?: string;
  date?: string;
  track?: string;
  venue?: string;
  format?: string;
  search?: string;
  verbose?: boolean;
  limit?: string;
  help?: boolean;
  json?: boolean;
}

interface PrintOptions {
  title?: string;
  verbose?: boolean;
  limit?: number;
  json?: boolean;
}

// ── Data loading ────────────────────────────────────────────────────

let _schedule: Schedule | null = null;
let _index: SearchIndex | null = null;
let _eventsMap: Map<string, SXSWEvent> | null = null;

function loadSchedule(): Schedule {
  if (!_schedule) {
    if (!fs.existsSync(SCHEDULE_FILE)) {
      console.error(`Error: Schedule file not found at ${SCHEDULE_FILE}`);
      console.error('Run the scraper first to generate schedule data.');
      process.exit(1);
    }
    _schedule = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
    for (const e of _schedule!.events) e.tags = normaliseTags(e.tags);
  }
  return _schedule!;
}

// Older scrapes stored tags as the site's objects ({ id, name, ... }); every
// reader expects names, so an object becomes its name and empty tags go.
function normaliseTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const names: string[] = [];
  for (const t of tags) {
    const name = typeof t === 'string' ? t
      : t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string' ? (t as { name: string }).name
      : '';
    if (name.trim()) names.push(name);
  }
  return names;
}

// The same older scrapes indexed those objects under the key "[object Object]",
// which would match any track query containing "object".
const STALE_TRACK_KEY = '[object Object]';

function loadIndex(): SearchIndex {
  if (!_index) {
    if (!fs.existsSync(INDEX_FILE)) {
      console.error(`Error: Index file not found at ${INDEX_FILE}`);
      console.error('Run the scraper first to generate index data.');
      process.exit(1);
    }
    _index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (_index!.byTrack) delete _index!.byTrack[STALE_TRACK_KEY];
  }
  return _index!;
}

let _calendar: Record<string, Festival> | null = null;

// The bundled calendar, with any years the user data folder's festivals.json adds or overrides.
function loadCalendar(): Record<string, Festival> {
  if (!_calendar) {
    _calendar = {};
    for (const dir of [...dataDirs()].reverse()) {
      const file = path.join(dir, 'festivals.json');
      if (fs.existsSync(file)) Object.assign(_calendar, JSON.parse(fs.readFileSync(file, 'utf8')).years ?? {});
    }
  }
  return _calendar;
}

function yearsWithData(): string[] {
  const years = new Set<string>();
  for (const dir of dataDirs()) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const y = /^sxsw-(\d{4})-schedule\.json$/.exec(f)?.[1];
      if (y) years.add(y);
    }
  }
  return [...years].sort();
}

// The first folder holding the year's schedule, or null.
function yearDir(year: string): string | null {
  return dataDirs().find(dir => fs.existsSync(path.join(dir, `sxsw-${year}-schedule.json`))) ?? null;
}

function dataFiles(year: string): { schedule: string; index: string } {
  const dir = yearDir(year) ?? dataDirs()[0];
  return {
    schedule: path.join(dir, `sxsw-${year}-schedule.json`),
    index: path.join(dir, `sxsw-${year}-index.json`),
  };
}

// scraped_at sits at the top of a schedule file; read the head before parsing all of it.
function scrapedAtOf(file: string): string {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(512);
  fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  const m = /"scraped_at":\s*"([^"]+)"/.exec(head.toString('utf8'));
  return m ? m[1] : JSON.parse(fs.readFileSync(file, 'utf8')).scraped_at;
}

// The selected year's festival window: the calendar entry, else the data's own range.
function festivalWindow(): Festival {
  const fest = loadCalendar()[YEAR];
  if (fest) return fest;
  const { date_range } = loadSchedule();
  return { start: date_range.start, end: date_range.end };
}

// The data's age against the selected year's festival window.
function freshness(scrapedAt: string, year: string = YEAR): DataAge {
  const fest = year === YEAR ? festivalWindow() : loadCalendar()[year];
  return dataAge(scrapedAt, now(), fest ?? { start: '', end: '' }, year);
}

function printFreshness(scrapedAt: string): void {
  console.log(`Data freshness: scraped ${scrapedAt}`);
  for (const line of ageLines(freshness(scrapedAt))) console.log(line);
}

function getEventsMap(): Map<string, SXSWEvent> {
  if (!_eventsMap) {
    const schedule = loadSchedule();
    _eventsMap = new Map<string, SXSWEvent>();
    for (const evt of schedule.events) {
      _eventsMap.set(evt.id, evt);
    }
  }
  return _eventsMap;
}

// ── Time utilities ──────────────────────────────────────────────────

function fmtTime(isoStr: string): string {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return d.toLocaleTimeString('en-US', {
    timeZone: 'America/Chicago',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function fmtDate(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function fmtDateLong(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function now(): Date {
  const override = process.env.SXSW_NOW;
  if (!override) return new Date();
  const d = new Date(override);
  if (Number.isNaN(d.getTime())) throw new Error(`SXSW_NOW is not a valid date: ${override}`);
  return d;
}

function todayIn(timeZone: string): string {
  return now().toLocaleDateString('en-CA', { timeZone });
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000);
}

// "March 12-18", or "March 30-April 2" across a month boundary.
function fmtRange(start: string, end: string): string {
  const month = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' });
  const day = (s: string) => Number(s.slice(8, 10));
  return month(start) === month(end)
    ? `${month(start)} ${day(start)}-${day(end)}`
    : `${month(start)} ${day(start)}-${month(end)} ${day(end)}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// ── Formatters ──────────────────────────────────────────────────────

function fmtEvent(evt: SXSWEvent, verbose: boolean = false): string {
  const time = evt.start_time ? fmtTime(evt.start_time) : 'TBD';
  const end = evt.end_time ? ` - ${fmtTime(evt.end_time)}` : '';
  const venue = evt.venue ? ` @ ${evt.venue}` : '';
  const track = evt.track ? ` [${evt.track}]` : '';
  const format = evt.format ? ` (${evt.format})` : '';

  let line = `  ${time}${end}${venue}${format}${track}`;
  line += `\n    ${evt.title}`;

  if (verbose && evt.speakers.length > 0) {
    const names = evt.speakers.map(s => {
      let n = s.name;
      if (s.title && s.company) n += ` (${s.title}, ${s.company})`;
      else if (s.company) n += ` (${s.company})`;
      else if (s.title) n += ` (${s.title})`;
      return n;
    });
    line += `\n    Speakers: ${names.join(', ')}`;
  }

  if (verbose && evt.description) {
    const desc = evt.description.replace(/\r?\n/g, ' ').trim();
    const truncated = desc.length > 200 ? desc.slice(0, 200) + '...' : desc;
    line += `\n    ${truncated}`;
  }

  line += `\n    ${evt.url}`;
  return line;
}

function outputJson(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

function printEvents(events: SXSWEvent[], { title, verbose = false, limit = 0, json = false }: PrintOptions = {}): void {
  const schedule = loadSchedule();
  const display = limit > 0 ? events.slice(0, limit) : events;

  if (json) {
    outputJson({
      title: title || `SXSW ${YEAR} Events`,
      scraped_at: schedule.scraped_at,
      data_age: freshness(schedule.scraped_at),
      total_matching: events.length,
      showing: display.length,
      events: display.map(e => ({
        id: e.id,
        title: e.title,
        date: e.date,
        start_time: e.start_time,
        end_time: e.end_time,
        venue: e.venue,
        venue_address: e.venue_address,
        track: e.track,
        format: e.format,
        event_type: e.event_type,
        tags: e.tags,
        speakers: e.speakers,
        url: e.url,
        ...(verbose ? { description: e.description, experience_level: e.experience_level, credential_types: e.credential_types } : {}),
      })),
    });
    return;
  }

  if (title) console.log(`\n${title}`);
  printFreshness(schedule.scraped_at);

  if (events.length === 0) {
    console.log('\n  No events found.');
    return;
  }

  console.log(`\nShowing ${display.length} of ${events.length} events:\n`);

  // Group by date
  const byDate = new Map<string, SXSWEvent[]>();
  for (const evt of display) {
    const date = evt.date || 'Date TBD';
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date)!.push(evt);
  }

  for (const [date, evts] of byDate) {
    const label = date === 'Date TBD' ? date : `${fmtDate(date)} (${date})`;
    console.log(`--- ${label} ---`);
    for (const evt of evts) {
      console.log(fmtEvent(evt, verbose));
    }
    console.log();
  }
}

// ── Resolvers ───────────────────────────────────────────────────────

function resolveIds(ids: string[]): SXSWEvent[] {
  const eventsMap = getEventsMap();
  return ids.map(id => eventsMap.get(id)).filter(Boolean) as SXSWEvent[];
}

// ── Commands ────────────────────────────────────────────────────────

function cmdEvents(opts: EventFilterOptions): void {
  const schedule = loadSchedule();
  const index = loadIndex();
  let events = schedule.events;

  // Filter by date
  if (opts.date) {
    const dateIds = index.byDate[opts.date] || [];
    if (dateIds.length > 0) {
      const idSet = new Set(dateIds);
      events = events.filter(e => idSet.has(e.id));
    } else {
      events = events.filter(e => e.date === opts.date);
    }
  }

  // Filter by track/category
  if (opts.track) {
    const q = opts.track.toLowerCase();
    const matchedIds = new Set<string>();
    for (const [track, ids] of Object.entries(index.byTrack)) {
      if (track.toLowerCase().includes(q)) {
        for (const id of ids) matchedIds.add(id);
      }
    }
    if (matchedIds.size > 0) {
      events = events.filter(e => matchedIds.has(e.id));
    } else {
      events = events.filter(e =>
        (e.track && e.track.toLowerCase().includes(q)) ||
        e.tags.some(t => t.toLowerCase().includes(q))
      );
    }
  }

  // Filter by venue
  if (opts.venue) {
    const q = opts.venue.toLowerCase();
    const matchedIds = new Set<string>();
    for (const [venue, ids] of Object.entries(index.byVenue)) {
      if (venue.toLowerCase().includes(q)) {
        for (const id of ids) matchedIds.add(id);
      }
    }
    if (matchedIds.size > 0) {
      events = events.filter(e => matchedIds.has(e.id));
    } else {
      events = events.filter(e => e.venue.toLowerCase().includes(q));
    }
  }

  // Filter by format
  if (opts.format) {
    const q = opts.format.toLowerCase();
    const matchedIds = new Set<string>();
    for (const [fmt, ids] of Object.entries(index.byFormat)) {
      if (fmt.toLowerCase().includes(q)) {
        for (const id of ids) matchedIds.add(id);
      }
    }
    if (matchedIds.size > 0) {
      events = events.filter(e => matchedIds.has(e.id));
    } else {
      events = events.filter(e => e.format.toLowerCase().includes(q));
    }
  }

  // Full-text search
  if (opts.search) {
    const words = opts.search.toLowerCase().match(/\b\w{3,}\b/g) || [];
    if (words.length > 0) {
      const keywords = index.keywords;
      // Intersect results for all search words
      let matchedIds: Set<string> | null = null;
      for (const w of words) {
        const ids = new Set(keywords[w] || []);
        if (matchedIds === null) {
          matchedIds = ids;
        } else {
          const prev: Set<string> = matchedIds;
          matchedIds = new Set([...prev].filter(id => ids.has(id)));
        }
      }
      if (matchedIds && matchedIds.size > 0) {
        events = events.filter(e => matchedIds!.has(e.id));
      } else {
        // Fallback: brute-force search
        const q = opts.search.toLowerCase();
        events = events.filter(e =>
          e.title.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.track.toLowerCase().includes(q) ||
          e.tags.some(t => t.toLowerCase().includes(q))
        );
      }
    }
  }

  const filters: string[] = [];
  if (opts.date) filters.push(`date=${opts.date}`);
  if (opts.track) filters.push(`track="${opts.track}"`);
  if (opts.venue) filters.push(`venue="${opts.venue}"`);
  if (opts.format) filters.push(`format="${opts.format}"`);
  if (opts.search) filters.push(`search="${opts.search}"`);

  const title = filters.length > 0
    ? `SXSW ${YEAR} Events (${filters.join(', ')})`
    : `SXSW ${YEAR} Events`;

  printEvents(events, { title, verbose: opts.verbose, limit: opts.limit ? parseInt(opts.limit) : 0, json: opts.json });
}

function cmdSpeakers(opts: EventFilterOptions): void {
  const index = loadIndex();

  if (opts.search) {
    const q = opts.search.toLowerCase();
    const matchedIds = new Set<string>();
    const matchedSpeakers: string[] = [];

    for (const [name, ids] of Object.entries(index.bySpeaker)) {
      if (name.toLowerCase().includes(q)) {
        matchedSpeakers.push(name);
        for (const id of ids) matchedIds.add(id);
      }
    }

    if (matchedSpeakers.length === 0) {
      if (opts.json) {
        const scrapedAt = loadSchedule().scraped_at;
        outputJson({ query: opts.search, scraped_at: scrapedAt, data_age: freshness(scrapedAt), speakers: [], events: [] });
      } else {
        console.log(`\nNo speakers found matching "${opts.search}"`);
        printFreshness(loadSchedule().scraped_at);
      }
      return;
    }

    if (opts.json) {
      const events = resolveIds([...matchedIds]);
      outputJson({
        query: opts.search,
        scraped_at: loadSchedule().scraped_at,
        data_age: freshness(loadSchedule().scraped_at),
        speakers: matchedSpeakers.map(name => ({
          name,
          session_count: index.bySpeaker[name].length,
        })),
        events: events.map(e => ({
          id: e.id, title: e.title, date: e.date,
          start_time: e.start_time, end_time: e.end_time,
          venue: e.venue, track: e.track, format: e.format,
          speakers: e.speakers, url: e.url,
        })),
      });
      return;
    }

    console.log(`\nSpeakers matching "${opts.search}":`);
    for (const name of matchedSpeakers) {
      console.log(`  - ${name} (${index.bySpeaker[name].length} session(s))`);
    }

    const events = resolveIds([...matchedIds]);
    printEvents(events, { title: `Sessions for matching speakers`, verbose: true });
  } else {
    const speakers = Object.entries(index.bySpeaker)
      .sort((a, b) => b[1].length - a[1].length);

    if (opts.json) {
      const limit = opts.limit ? parseInt(opts.limit) : 0;
      const display = limit > 0 ? speakers.slice(0, limit) : speakers;
      outputJson({
        scraped_at: loadSchedule().scraped_at,
        data_age: freshness(loadSchedule().scraped_at),
        total: speakers.length,
        showing: display.length,
        speakers: display.map(([name, ids]) => ({ name, session_count: ids.length })),
      });
      return;
    }

    console.log(`\nSXSW ${YEAR} Speakers (${speakers.length} total)`);
    printFreshness(loadSchedule().scraped_at);
    console.log();
    console.log('Top speakers by session count:');
    for (const [name, ids] of speakers.slice(0, 50)) {
      console.log(`  ${name} — ${ids.length} session(s)`);
    }
    if (speakers.length > 50) {
      console.log(`\n  ... and ${speakers.length - 50} more. Use --search to find specific speakers.`);
    }
  }
}

function cmdVenues(opts: EventFilterOptions = {}): void {
  const index = loadIndex();
  const venues = Object.entries(index.byVenue)
    .sort((a, b) => b[1].length - a[1].length);

  if (opts.json) {
    outputJson({
      scraped_at: loadSchedule().scraped_at,
      data_age: freshness(loadSchedule().scraped_at),
      total: venues.length,
      venues: venues.map(([name, ids]) => ({ name, event_count: ids.length })),
    });
    return;
  }

  console.log(`\nSXSW ${YEAR} Venues (${venues.length} total)`);
  printFreshness(loadSchedule().scraped_at);
  console.log();
  for (const [venue, ids] of venues) {
    console.log(`  ${venue} — ${ids.length} event(s)`);
  }
}

function cmdTracks(opts: EventFilterOptions = {}): void {
  const index = loadIndex();

  if (index.aggregations?.theme) {
    if (opts.json) {
      outputJson({ scraped_at: loadSchedule().scraped_at, data_age: freshness(loadSchedule().scraped_at), tracks: index.aggregations.theme });
      return;
    }
    console.log(`\nSXSW ${YEAR} Tracks`);
    printFreshness(loadSchedule().scraped_at);
    console.log();
    for (const t of index.aggregations.theme) {
      console.log(`  ${t.key} — ${t.count} event(s)`);
    }
  } else {
    const tracks = Object.entries(index.byTrack)
      .filter(([_, ids]) => ids.length >= 5)
      .sort((a, b) => b[1].length - a[1].length);

    if (opts.json) {
      outputJson({
        scraped_at: loadSchedule().scraped_at,
        data_age: freshness(loadSchedule().scraped_at),
        total: tracks.length,
        tracks: tracks.map(([name, ids]) => ({ name, event_count: ids.length })),
      });
      return;
    }

    console.log(`\nSXSW ${YEAR} Tracks & Tags (${tracks.length} shown)`);
    printFreshness(loadSchedule().scraped_at);
    console.log();
    for (const [track, ids] of tracks) {
      console.log(`  ${track} — ${ids.length} event(s)`);
    }
  }
}

// Today or tomorrow: the day's events inside the festival window, and how far
// away the festival is outside it, instead of a bare "No events found".
function cmdDay(label: 'Today' | 'Tomorrow', opts: EventFilterOptions = {}): void {
  const fest = festivalWindow();
  const today = todayIn(fest.time_zone ?? DEFAULT_TIME_ZONE);
  const date = label === 'Today' ? today : addDays(today, 1);

  if (date >= fest.start && date <= fest.end) {
    if (!opts.json) {
      console.log(`\n${label} is ${fmtDateLong(date)} (Austin time)`);
    }
    cmdEvents({ ...opts, date });
    return;
  }

  const before = date < fest.start;
  const days = before ? daysBetween(date, fest.start) : daysBetween(fest.end, date);
  const range = `${fmtRange(fest.start, fest.end)}, ${YEAR}`;
  const message = before
    ? `SXSW ${YEAR} (${range}) starts in ${plural(days, 'day')}.`
    : `SXSW ${YEAR} (${range}) ended ${plural(days, 'day')} ago.`;
  const calendar = loadCalendar();
  const loaded = new Set(yearsWithData());
  const next = before ? undefined : Object.keys(calendar).sort().find(y => y > YEAR && !loaded.has(y));
  const nextNote = next
    ? `SXSW ${next} (${fmtRange(calendar[next].start, calendar[next].end)}, ${next}) is in the calendar, but its schedule is not loaded yet.`
    : undefined;
  const schedule = loadSchedule();

  if (opts.json) {
    outputJson({
      status: 'outside_festival',
      year: Number(YEAR),
      date,
      festival: { start: fest.start, end: fest.end },
      ...(before ? { days_until: days } : { days_since: days }),
      message,
      ...(next ? { next_year_without_data: Number(next) } : {}),
      scraped_at: schedule.scraped_at,
      data_age: freshness(schedule.scraped_at),
      events: [],
    });
    return;
  }

  console.log(`\n${label} is ${fmtDateLong(date)} (Austin time)`);
  console.log(message);
  if (nextNote) console.log(nextNote);
  console.log(`No SXSW ${YEAR} events on this date.`);
  printFreshness(schedule.scraped_at);
}

function cmdRecommend(opts: EventFilterOptions = {}): void {
  const schedule = loadSchedule();
  const index = loadIndex();

  const featured = schedule.events.filter(e =>
    e.format.toLowerCase().includes('keynote') ||
    e.format.toLowerCase().includes('featured session') ||
    e.format.toLowerCase().includes('fireside chat')
  );

  featured.sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    return a.start_time.localeCompare(b.start_time);
  });

  if (opts.json) {
    const result: Record<string, unknown> = {
      title: `SXSW ${YEAR} Must-See Events (Keynotes, Featured Sessions, Fireside Chats)`,
      scraped_at: schedule.scraped_at,
      data_age: freshness(schedule.scraped_at),
      total: featured.length,
      events: featured.map(e => ({
        id: e.id, title: e.title, date: e.date,
        start_time: e.start_time, end_time: e.end_time,
        venue: e.venue, track: e.track, format: e.format,
        speakers: e.speakers, url: e.url,
        description: e.description,
      })),
    };
    if (index.aggregations?.format) {
      result.formats = index.aggregations.format;
    }
    outputJson(result);
    return;
  }

  printEvents(featured, {
    title: `SXSW ${YEAR} Must-See Events (Keynotes, Featured Sessions, Fireside Chats)`,
    verbose: true,
  });

  if (index.aggregations?.format) {
    console.log('\nAll event formats:');
    for (const f of index.aggregations.format) {
      console.log(`  ${f.key} — ${f.count}`);
    }
  }
}

function cmdInfo(opts: EventFilterOptions = {}): void {
  const schedule = loadSchedule();
  const index = loadIndex();

  const dateBreakdown = Object.entries(index.byDate).sort().map(([date, ids]) => ({
    date,
    label: fmtDate(date),
    event_count: ids.length,
  }));

  const fest = festivalWindow();
  const byYear = yearsWithData().map(year => {
    const dir = yearDir(year)!;
    const scrapedAt = scrapedAtOf(path.join(dir, `sxsw-${year}-schedule.json`));
    return { year: Number(year), scraped_at: scrapedAt, data_age: freshness(scrapedAt, year), source: dir === BUNDLED_DIR ? 'bundled' : 'user', dir };
  });

  if (opts.json) {
    outputJson({
      year: Number(YEAR),
      festival: fest,
      scraped_at: schedule.scraped_at,
      data_age: freshness(schedule.scraped_at),
      event_count: schedule.event_count,
      date_range: schedule.date_range,
      counts: {
        dates: Object.keys(index.byDate).length,
        tracks: Object.keys(index.byTrack).length,
        venues: Object.keys(index.byVenue).length,
        formats: Object.keys(index.byFormat).length,
        speakers: Object.keys(index.bySpeaker).length,
        keywords: Object.keys(index.keywords).length,
      },
      events_by_date: dateBreakdown,
      data_by_year: byYear,
    });
    return;
  }

  console.log(`\nSXSW ${YEAR} Dataset Info`);
  console.log(`  Scraped at: ${schedule.scraped_at}`);
  for (const line of ageLines(freshness(schedule.scraped_at))) console.log(`  ${line}`);
  console.log(`  Total events: ${schedule.event_count}`);
  console.log(`  Date range: ${schedule.date_range.start} to ${schedule.date_range.end}`);
  console.log(`  Dates: ${Object.keys(index.byDate).length}`);
  console.log(`  Tracks: ${Object.keys(index.byTrack).length}`);
  console.log(`  Venues: ${Object.keys(index.byVenue).length}`);
  console.log(`  Formats: ${Object.keys(index.byFormat).length}`);
  console.log(`  Speakers: ${Object.keys(index.bySpeaker).length}`);
  console.log(`  Keywords indexed: ${Object.keys(index.keywords).length}`);

  console.log('\nEvents by date:');
  for (const item of dateBreakdown) {
    console.log(`  ${item.label} (${item.date}): ${item.event_count} events`);
  }

  if (fest.key_dates?.length) {
    console.log('\nKey dates:');
    for (const k of fest.key_dates) {
      console.log(`  ${fmtDate(k.date)} (${k.date}): ${k.note}`);
    }
  }

  const status = fest.status === 'announced' ? ' (dates announced, not yet confirmed)' : '';
  console.log(`\nSXSW ${YEAR} runs ${fmtRange(fest.start, fest.end)}${fest.city ? ` in ${fest.city}` : ''}${status}`);
  for (const note of fest.notes ?? []) {
    console.log(`  ${note}`);
  }

  console.log('\nData by year:');
  for (const y of byYear) {
    console.log(`  ${y.year}: scraped ${y.scraped_at}, ${y.data_age.age} old (${y.source} data${y.source === 'user' ? `, ${y.dir}` : ''})`);
  }
}

// A year with no schedule file: say so plainly, never "No events found".
function noData(opts: EventFilterOptions, calendar: Record<string, Festival>): never {
  const latest = yearsWithData().at(-1);
  const fest = calendar[YEAR];
  const when = fest
    ? `festival ${fmtRange(fest.start, fest.end)}, ${YEAR}${fest.status === 'announced' ? ', dates announced' : ''}`
    : 'not in the festival calendar';
  const tail = latest ? `; use --year ${latest} for ${latest}` : '';
  const message = `The SXSW ${YEAR} schedule is not loaded yet (${when}). Showing nothing for ${YEAR}${tail}.`;
  const nextStep = `To load it: run "sxsw.ts check --year ${YEAR}", and once it says published, "sxsw.ts refresh --year ${YEAR}".`;

  if (opts.json) {
    outputJson({
      status: 'no_data',
      year: Number(YEAR),
      festival: fest ? { start: fest.start, end: fest.end, status: fest.status } : null,
      latest_year_with_data: latest ? Number(latest) : null,
      message,
      next_step: nextStep,
    });
  } else {
    console.log(message);
    console.log(nextStep);
  }
  process.exit(EXIT_NO_DATA);
}

function fmtSlot(sl: Slot): string {
  const time = sl.start_time ? fmtTime(sl.start_time) : 'time TBD';
  const day = sl.date ? fmtDate(sl.date) : 'date TBD';
  return `${day} ${time}${sl.venue ? ` @ ${sl.venue}` : ''}`;
}

const KIND_LABEL: Record<Change['kind'], string> = {
  added: 'ADDED',
  removed: 'REMOVED (likely cancelled)',
  rescheduled: 'RESCHEDULED',
  newly_dated: 'NEWLY DATED',
};

// Current data against the copy the last refresh kept as sxsw-<year>.prev.json.
function cmdChanges(opts: EventFilterOptions = {}): void {
  const schedule = loadSchedule();
  const prevFile = path.join(path.dirname(SCHEDULE_FILE), `sxsw-${YEAR}.prev.json`);
  if (!fs.existsSync(prevFile)) {
    const message = `No earlier copy of the SXSW ${YEAR} data to compare with. ` +
      `"sxsw.ts refresh --year ${YEAR}" keeps the data it replaces; run changes after a refresh.`;
    if (opts.json) {
      outputJson({ status: 'no_previous', year: Number(YEAR), scraped_at: schedule.scraped_at, data_age: freshness(schedule.scraped_at), message });
    } else {
      console.log(message);
      printFreshness(schedule.scraped_at);
    }
    return;
  }
  const previous: Schedule = JSON.parse(fs.readFileSync(prevFile, 'utf8'));
  const changes = diffSchedules(previous, schedule);
  const counts = countByKind(changes);
  const days = groupByDay(changes);

  if (opts.json) {
    outputJson({
      year: Number(YEAR),
      scraped_at: schedule.scraped_at,
      data_age: freshness(schedule.scraped_at),
      previous_scraped_at: previous.scraped_at,
      counts,
      days: days.map(d => ({ date: d.date || null, changes: d.changes })),
    });
    return;
  }

  console.log(`\nSXSW ${YEAR} schedule changes`);
  console.log(`  Previous data: scraped ${previous.scraped_at}`);
  console.log(`  Current data:  scraped ${schedule.scraped_at}`);
  console.log(`  ${counts.added} added, ${counts.removed} removed (likely cancelled), ${counts.rescheduled} rescheduled, ${counts.newly_dated} newly dated`);
  printFreshness(schedule.scraped_at);
  if (changes.length === 0) {
    console.log('\n  No changes.');
    return;
  }
  for (const day of days) {
    console.log(`\n--- ${day.date ? `${fmtDate(day.date)} (${day.date})` : 'Date TBD'} ---`);
    for (const c of day.changes) {
      console.log(`  ${KIND_LABEL[c.kind]}: ${c.title}`);
      if (c.before && c.after) console.log(`    was ${fmtSlot(c.before)}, now ${fmtSlot(c.after)}`);
      else console.log(`    ${fmtSlot((c.after ?? c.before)!)}`);
      console.log(`    ${c.url}`);
    }
  }
}

// Re-fetch the year from the schedule host into the user data folder. The
// fetching lives in the scraper (../../scraper/refresh.ts), loaded only here,
// so every other command works from a skill folder copied on its own.
async function cmdRefresh(year: string, values: Record<string, string | boolean | undefined>): Promise<void> {
  let refresh: typeof import('../../scraper/refresh.ts');
  try {
    refresh = await import('../../scraper/refresh.ts');
  } catch {
    console.error('Error: refresh needs the scraper/ folder next to skill/ (a repository checkout or the Claude Code plugin).');
    process.exit(1);
  }
  const whole = (name: string): number | undefined => {
    const raw = values[name] as string | undefined;
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) {
      console.error(`Error: --${name} must be a whole number, got "${raw}"`);
      process.exit(1);
    }
    return Number(raw);
  };
  YEAR = year;
  ({ schedule: SCHEDULE_FILE, index: INDEX_FILE } = dataFiles(year));
  const readDir = yearDir(year);
  const fest = loadCalendar()[year];
  const range = fest ?? (readDir ? loadSchedule().date_range : undefined);
  if (!range) {
    console.error(`Error: ${year} is not in the festival calendar and has no data; add its dates to festivals.json first.`);
    process.exit(1);
  }
  const writeDir = userDataDir() ?? BUNDLED_DIR;
  let result: Awaited<ReturnType<typeof refresh.refreshYear>>;
  try {
    result = await refresh.refreshYear({
      year, base: scheduleHost(), readDir, writeDir, range: { start: range.start, end: range.end }, now: now(),
      limit: whole('limit'), delayMs: whole('delay-ms'), batchSize: whole('batch-size'),
    });
  } catch (err) {
    if (err instanceof refresh.NotPublishedError) {
      const message = `The SXSW ${year} schedule is not published yet, so there is nothing to refresh.`;
      if (values.json) outputJson({ status: 'not_published', year: Number(year), message });
      else console.log(message);
      process.exit(CHECK_EXIT_CODES.not_published);
    }
    throw err;
  }
  const age = dataAge(result.scraped_at, now(), fest ?? range, year);

  if (values.json) {
    outputJson({ status: 'refreshed', ...result, data_age: age });
    return;
  }
  console.log(`\nRefreshed SXSW ${year}: ${result.event_count} events (${result.undated} undated)`);
  if (result.mode === 'known_ids') {
    console.log(`  Search was unavailable (${result.search_error}): refreshed the known ids only, so additions and cancellations are not visible.`);
  }
  console.log(`  Detail pages fetched: ${result.details_fetched}${result.details_failed ? `, ${result.details_failed} failed (kept as before)` : ''}`);
  console.log(`  Previous data: ${result.previous_scraped_at ? `scraped ${result.previous_scraped_at}, kept as ${result.files.previous}` : 'none'}`);
  console.log(`  Wrote ${result.files.schedule}`);
  console.log(`  Wrote ${result.files.index}`);
  console.log(`Data freshness: scraped ${result.scraped_at}`);
  for (const line of ageLines(age)) console.log(line);
  if (result.previous_scraped_at) console.log(`Run "sxsw.ts changes --year ${year}" to see what changed.`);
}

// ── CLI entry point ─────────────────────────────────────────────────

const USAGE = `
SXSW Schedule CLI

Usage:
  sxsw.ts <command> [options]

Commands:
  events      List/search events
  speakers    List/search speakers
  venues      List all venues
  tracks      List all tracks/categories
  today       Show today's events
  tomorrow    Show tomorrow's events
  recommend   Highlight keynotes and featured sessions
  info        Show dataset info, key dates and the data age of every year
  changes     What changed since the last refresh: added, removed (likely
              cancelled), rescheduled and newly dated events, by day
  check       Ask schedule.sxsw.com whether a year's schedule is published
              (two GETs, no scraping; needs --year or SXSW_YEAR)
  refresh     Fetch a year's schedule again into the user data folder,
              keeping the copy it replaces for changes (needs --year)

Global options:
  --year <YYYY>         Festival year (default: SXSW_YEAR, else the latest year with data)
  --json                Output structured JSON (for programmatic use)

A year that is in the festival calendar but has no schedule loaded prints a
"not loaded yet" message and exits with code 3 (JSON: {"status": "no_data"}).

check exits 0 when published, 4 when not published (the schedule page is a
404), 5 when unreachable (network error or another failure status). check and
refresh are the only commands that make network requests.

Every answer states when its data was scraped and how old it is; during the
festival, data older than 24 hours adds a note to refresh or check the web.

Data folders: SXSW_DATA_DIR (else CLAUDE_PLUGIN_DATA) is read first and is
where refresh writes; the bundled data/ is read after it.

Refresh options:
  --limit <n>           Fetch at most n detail pages (others keep their fields)
  --delay-ms <n>        Delay between detail batches, at least 150
  --batch-size <n>      Detail fetches per batch, at most 10

Events options:
  --date <YYYY-MM-DD>   Filter by date
  --track <name>        Filter by track/category
  --venue <name>        Filter by venue
  --format <type>       Filter by format (keynote, panel, etc.)
  --search <query>      Full-text search
  --verbose             Show descriptions and speakers
  --limit <n>           Limit number of results

Speakers options:
  --search <name>       Search for a speaker by name

Examples (2026 shown as an example year):
  sxsw.ts events --date 2026-03-14 --year 2026
  sxsw.ts events --track "AI" --verbose
  sxsw.ts events --search "machine learning"
  sxsw.ts speakers --search "Amy Webb"
  sxsw.ts today
  sxsw.ts recommend
  sxsw.ts check --year 2026
  sxsw.ts refresh --year 2026
  sxsw.ts changes --year 2026
`.trim();

async function cmdCheck(year: string | undefined, json: boolean): Promise<void> {
  if (!year) {
    console.error('Error: check needs a year: --year <YYYY> or SXSW_YEAR');
    process.exit(1);
  }
  if (!/^\d{4}$/.test(year)) {
    console.error(`Error: Year must be four digits, got "${year}"`);
    process.exit(1);
  }
  const result = await checkYear(year, { host: scheduleHost() });
  if (json) outputJson(result);
  else console.log(formatCheck(result));
  process.exit(CHECK_EXIT_CODES[result.state]);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      year: { type: 'string' },
      date: { type: 'string' },
      track: { type: 'string' },
      venue: { type: 'string' },
      format: { type: 'string' },
      search: { type: 'string' },
      verbose: { type: 'boolean', default: false },
      limit: { type: 'string' },
      json: { type: 'boolean', default: false },
      'delay-ms': { type: 'string' },
      'batch-size': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const command = positionals[0];

  if (!command || values.help) {
    console.log(USAGE);
    process.exit(0);
  }

  // check needs no local data, so it runs before the data-file lookup below.
  if (command === 'check') return cmdCheck(values.year ?? process.env.SXSW_YEAR, values.json);
  if (command === 'refresh') {
    const year = values.year ?? process.env.SXSW_YEAR;
    if (!year || !/^\d{4}$/.test(year)) {
      console.error('Error: refresh needs a four-digit year: --year <YYYY> or SXSW_YEAR');
      process.exit(1);
    }
    return cmdRefresh(year, values);
  }

  const handlers: Record<string, () => void> = {
    events: () => cmdEvents(values),
    speakers: () => cmdSpeakers(values),
    venues: () => cmdVenues(values),
    tracks: () => cmdTracks(values),
    today: () => cmdDay('Today', values),
    tomorrow: () => cmdDay('Tomorrow', values),
    recommend: () => cmdRecommend(values),
    info: () => cmdInfo(values),
    changes: () => cmdChanges(values),
  };

  const handler = handlers[command];
  if (!handler) {
    console.error(`Unknown command: ${command}`);
    console.error('Run with --help for usage info');
    process.exit(1);
  }

  const year = values.year ?? process.env.SXSW_YEAR ?? yearsWithData().at(-1);
  if (!year) {
    console.error(`Error: No schedule data found in ${dataDirs().join(' or ')}`);
    console.error('Run the scraper first to generate schedule data.');
    process.exit(EXIT_NO_DATA);
  }
  if (!/^\d{4}$/.test(year)) {
    console.error(`Error: Year must be four digits, got "${year}"`);
    process.exit(1);
  }
  YEAR = year;
  ({ schedule: SCHEDULE_FILE, index: INDEX_FILE } = dataFiles(year));
  if (!fs.existsSync(SCHEDULE_FILE)) noData(values, loadCalendar());

  handler();
}

Promise.resolve().then(main).catch(err => {
  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
