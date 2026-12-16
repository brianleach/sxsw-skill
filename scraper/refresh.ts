/**
 * Refresh one festival year already on disk (or load it for the first time).
 *
 * Called by the skill CLI as `sxsw.ts refresh --year <YYYY>`. One search pass
 * (the same two POSTs as a full scrape) gives the current list of events and
 * films with their dates; when search fails for that year, the refresh falls
 * back to the event ids already known. Then the detail pages are fetched again
 * with the scraper's pacing, at most `limit` of them when limit > 0. An event
 * whose detail was not fetched keeps the fields the previous data had.
 *
 * Files: the new schedule and index replace sxsw-<year>-schedule.json and
 * sxsw-<year>-index.json in `writeDir`, each written to a temp file and
 * renamed, and the schedule they replace is kept as sxsw-<year>.prev.json for
 * `sxsw.ts changes`. A failed shape check writes nothing.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_MAX_INVALID_SHARE,
  buildOutputs,
  checkShape,
  normalizeEvent,
  type Aggregation,
  type EventDetail,
  type NormalizedEvent,
  type SearchHit,
} from './parse.ts';
import { DEFAULT_BATCH_SIZE, DEFAULT_DELAY_MS, checkPacing, fetchDetails, getCsrf, log, NotPublishedError, search } from './net.ts';

export { NotPublishedError };

export interface RefreshOptions {
  year: string;
  base: string;
  // Folder holding the year's current files, or null when the year has none yet.
  readDir: string | null;
  writeDir: string;
  range: { start: string; end: string };
  now: Date;
  limit?: number;
  delayMs?: number;
  batchSize?: number;
  maxInvalidShare?: number;
}

export interface RefreshResult {
  year: string;
  // search: the event list came from search; known_ids: search failed, so the
  // known ids were refreshed and no addition or cancellation can be seen.
  mode: 'search' | 'known_ids';
  search_error?: string;
  previous_scraped_at: string | null;
  scraped_at: string;
  event_count: number;
  details_fetched: number;
  details_failed: number;
  undated: number;
  files: { schedule: string; index: string; previous: string | null };
}

interface StoredSchedule {
  scraped_at: string;
  events: NormalizedEvent[];
}

export function scheduleFile(dir: string, year: string): string {
  return path.join(dir, `sxsw-${year}-schedule.json`);
}

export function indexFile(dir: string, year: string): string {
  return path.join(dir, `sxsw-${year}-index.json`);
}

export function previousFile(dir: string, year: string): string {
  return path.join(dir, `sxsw-${year}.prev.json`);
}

// Temp file in the target folder, then rename: a reader never sees half a file.
function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// Film ids are numeric (they come from the film search); every other id is an event.
export function isFilmId(id: string): boolean {
  return /^\d+$/.test(id);
}

// A search hit rebuilt from a stored event, for when search is unavailable.
// Films leave date, time and venue to their screenings, as a real film hit does.
export function hitFromEvent(evt: NormalizedEvent): SearchHit {
  const film = isFilmId(evt.id);
  return {
    _id: evt.id,
    _source: {
      name: evt.title,
      description: evt.description,
      ...(film ? {} : { date: evt.date, start_time: evt.start_time, end_time: evt.end_time, venue: { id: evt.venue_id, name: evt.venue } }),
      theme: evt.track,
      tags: evt.tags,
      format: evt.format,
      event_type: evt.event_type,
      panelists: evt.speakers,
      credential_types: evt.credential_types,
      thumbnail_url: evt.thumbnail_url,
    },
  };
}

// The detail fields of a stored event, for an event whose detail was not fetched this time.
export function detailFromEvent(evt: NormalizedEvent): EventDetail {
  const venue = { id: evt.venue_id, name: evt.venue, address: evt.venue_address };
  return {
    description: evt.description,
    venue,
    track: evt.track,
    tags: evt.tags,
    experience_level: evt.experience_level,
    contributors: evt.speakers,
    ...(isFilmId(evt.id) && evt.date
      ? { screenings: [{ date: evt.date, start_time: evt.start_time, end_time: evt.end_time, venue }] }
      : {}),
  };
}

function readJson<T>(file: string): T | null {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as T : null;
}

function toAggregations(map: Record<string, { key: string; count: number }[]> | undefined): Aggregation[] {
  return Object.entries(map ?? {}).map(([name, buckets]) => ({ name, buckets: buckets.map(b => ({ key: b.key, doc_count: b.count })) }));
}

export async function refreshYear(o: RefreshOptions): Promise<RefreshResult> {
  const { year, base, readDir, writeDir, range, now } = o;
  const limit = o.limit ?? 0;
  const delayMs = o.delayMs ?? DEFAULT_DELAY_MS;
  const batchSize = o.batchSize ?? DEFAULT_BATCH_SIZE;
  checkPacing(delayMs, batchSize);

  const previous = readDir ? readJson<StoredSchedule>(scheduleFile(readDir, year)) : null;
  const previousIndex = readDir ? readJson<{ aggregations?: Record<string, { key: string; count: number }[]> }>(indexFile(readDir, year)) : null;
  const known = new Map((previous?.events ?? []).map(e => [e.id, e]));

  let mode: RefreshResult['mode'] = 'search';
  let searchError: string | undefined;
  let items: { hit: SearchHit; isFilm: boolean }[];
  let aggregations: Aggregation[];
  try {
    const csrf = await getCsrf(base, year);
    const [events, films] = await Promise.all([search(base, year, csrf, 'event'), search(base, year, csrf, 'film')]);
    items = [...events.hits.map(hit => ({ hit, isFilm: false })), ...films.hits.map(hit => ({ hit, isFilm: true }))];
    aggregations = events.aggregations;
  } catch (err) {
    if (err instanceof NotPublishedError) throw err;
    if (!previous) throw new Error(`search failed (${(err as Error).message}) and there is no earlier ${year} data to refresh`);
    mode = 'known_ids';
    searchError = (err as Error).message;
    log(`Search unavailable (${searchError}); refreshing the ${known.size} known ids instead`);
    items = previous.events.map(e => ({ hit: hitFromEvent(e), isFilm: isFilmId(e.id) }));
    aggregations = toAggregations(previousIndex?.aggregations);
  }

  const targets = items.map(({ hit, isFilm }) => ({ id: hit._id, isFilm }));
  const fetchList = limit > 0 ? targets.slice(0, limit) : targets;
  log(`Fetching ${fetchList.length} of ${targets.length} detail pages (batches of ${batchSize}, ${delayMs} ms apart)...`);
  const { details, failed } = await fetchDetails(base, year, fetchList, batchSize, delayMs);

  const events = items.map(({ hit, isFilm }) => {
    const prior = known.get(hit._id);
    return normalizeEvent(year, hit, details[hit._id] ?? (prior ? detailFromEvent(prior) : undefined), isFilm);
  });
  const maxInvalidShare = o.maxInvalidShare ?? DEFAULT_MAX_INVALID_SHARE;
  const shape = checkShape(events, maxInvalidShare);
  if (!shape.ok) {
    throw new Error(
      `${(shape.invalidShare * 100).toFixed(1)}% of events failed validation, over the ${(maxInvalidShare * 100).toFixed(1)}% limit. ` +
      'The response shape may have changed. Nothing was written.',
    );
  }

  const scrapedAt = now.toISOString();
  const { schedule, index } = buildOutputs(events, range, aggregations, scrapedAt);
  fs.mkdirSync(writeDir, { recursive: true });
  const files = { schedule: scheduleFile(writeDir, year), index: indexFile(writeDir, year), previous: null as string | null };

  // Write both new files to temp names first, so a failure leaves the old pair whole.
  const scheduleTmp = `${files.schedule}.${process.pid}.tmp`;
  const indexTmp = `${files.index}.${process.pid}.tmp`;
  fs.writeFileSync(scheduleTmp, JSON.stringify(schedule, null, 2));
  fs.writeFileSync(indexTmp, JSON.stringify(index, null, 2));
  if (previous && readDir) {
    files.previous = previousFile(writeDir, year);
    writeAtomic(files.previous, fs.readFileSync(scheduleFile(readDir, year), 'utf8'));
  }
  fs.renameSync(indexTmp, files.index);
  fs.renameSync(scheduleTmp, files.schedule);

  return {
    year,
    mode,
    ...(searchError ? { search_error: searchError } : {}),
    previous_scraped_at: previous?.scraped_at ?? null,
    scraped_at: scrapedAt,
    event_count: schedule.event_count,
    details_fetched: fetchList.length - failed.length,
    details_failed: failed.length,
    undated: shape.undated,
    files,
  };
}
