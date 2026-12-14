/**
 * Pure parsing for the SXSW schedule scraper: no network, no file system.
 *
 * Each step of a scrape that turns a response into data lives here, so it
 * can be tested against recorded-shape fixtures:
 *   - extractCsrf: the schedule page HTML to a CSRF token
 *   - parseSearchResponse: the search POST's JSON to hits (throws on a changed shape)
 *   - normalizeEvent: a search hit plus its detail JSON to one schedule event
 *   - validateEvent / checkShape: the shape guard that stops a bad scrape
 *   - buildIndex / buildSchedule: the two output files
 */

export const SCRAPER_VERSION = '2.0.0';
export const BASE_URL = 'https://schedule.sxsw.com';

// Event types the first scraped year carries without a date (258 Screening,
// 4 Session, 1 Special Event of 3,442). An event with no date must be one of these.
export const UNDATED_TYPES = ['Screening', 'Session', 'Special Event'];

// Abort the scrape when more than this share of events fails validation.
export const DEFAULT_MAX_INVALID_SHARE = 0.05;

// ── Types ───────────────────────────────────────────────────────────

export interface SearchHitSource {
  name?: string;
  description?: string;
  date?: string;
  start_time?: string;
  end_time?: string;
  venue?: { id?: string; name?: string };
  theme?: string;
  tags?: Tag[];
  format?: string;
  event_type?: string;
  panelists?: Person[];
  credential_types?: string[];
  thumbnail_url?: string;
}

export interface SearchHit {
  _id: string;
  _source: SearchHitSource;
}

export interface Aggregation {
  name: string;
  buckets: { key: string; doc_count: number }[];
}

export interface SearchResult {
  hits: SearchHit[];
  aggregations: Aggregation[];
}

// The detail API returns tags as objects ({ id, name, ... }); search may return strings.
export type Tag = string | { name?: string };

interface Person {
  name?: string;
  title?: string;
  role?: string;
  company?: string;
}

interface Venue {
  name?: string;
  address?: string;
  id?: string;
}

export interface EventDetail {
  name?: string;
  title?: string;
  description?: string;
  long_description?: string;
  synopsis?: string;
  venue?: Venue;
  track?: string;
  tags?: Tag[];
  format?: string;
  event_type?: string;
  experience_level?: string;
  contributors?: Person[];
  directors?: { name?: string }[];
  screenings?: { date?: string; start_time?: string; end_time?: string; venue?: Venue }[];
}

export interface Speaker {
  name: string;
  title: string;
  company: string;
}

export interface NormalizedEvent {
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

export interface SearchIndex {
  byDate: Record<string, string[]>;
  byTrack: Record<string, string[]>;
  byVenue: Record<string, string[]>;
  byFormat: Record<string, string[]>;
  byType: Record<string, string[]>;
  bySpeaker: Record<string, string[]>;
  keywords: Record<string, string[]>;
  scraped_at?: string;
  scraper_version?: string;
  event_count?: number;
  aggregations?: Record<string, { key: string; count: number }[]>;
}

// ── Step 1: CSRF token ──────────────────────────────────────────────

export function extractCsrf(html: string): string {
  const match = html.match(/csrf-token['"]\s+content=['"](.*?)['"]/);
  if (!match || !match[1]) throw new Error('Could not find a CSRF token in the schedule page');
  return match[1];
}

// Set-Cookie headers to one Cookie header value.
export function cookieHeader(setCookies: string[]): string {
  return setCookies.map(c => c.split(';')[0]).join('; ');
}

// ── Step 2: search response ─────────────────────────────────────────

// The search endpoint is internal and undocumented, so a changed response
// shape throws here instead of producing an empty or partial schedule.
export function parseSearchResponse(data: unknown, label: string): SearchResult {
  if (!data || typeof data !== 'object') throw new Error(`${label} search: response is not a JSON object`);
  const { hits, aggregations } = data as { hits?: unknown; aggregations?: unknown };
  if (!Array.isArray(hits)) throw new Error(`${label} search: response has no "hits" array (the search shape changed)`);
  hits.forEach((hit, i) => {
    const h = hit as Partial<SearchHit> | null;
    if (!h || typeof h._id !== 'string' || !h._id || !h._source || typeof h._source !== 'object') {
      throw new Error(`${label} search: hit ${i} has no "_id" string or "_source" object (the search shape changed)`);
    }
  });
  return {
    hits: hits as SearchHit[],
    aggregations: Array.isArray(aggregations) ? (aggregations as Aggregation[]) : [],
  };
}

// Ids to fetch details for, films marked, first `limit` only when limit > 0.
export function detailTargets(events: SearchResult, films: SearchResult, limit = 0): { id: string; isFilm: boolean }[] {
  const all = [
    ...events.hits.map(h => ({ id: h._id, isFilm: false })),
    ...films.hits.map(h => ({ id: h._id, isFilm: true })),
  ];
  return limit > 0 ? all.slice(0, limit) : all;
}

export function detailUrl(year: string, id: string, isFilm: boolean, base: string = BASE_URL): string {
  return `${base}/api/web/${year}/${isFilm ? 'films' : 'events'}/${id}`;
}

// ── Step 3: normalize ───────────────────────────────────────────────

export function tagNames(tags: Tag[] | undefined): string[] {
  return (tags || [])
    .map(t => (typeof t === 'string' ? t : t?.name || ''))
    .filter(name => name !== '');
}

export function normalizeEvent(year: string, hit: SearchHit, detail: EventDetail | undefined, isFilm: boolean): NormalizedEvent {
  const src = hit._source;
  const d: EventDetail = detail || {};

  // Films keep date and venue on their screenings: use the first one.
  let date = src.date || '';
  let startTime = src.start_time || '';
  let endTime = src.end_time || '';
  let venue = src.venue?.name || d.venue?.name || '';
  let venueAddress = d.venue?.address || '';
  let venueId = src.venue?.id || '';

  const screening = isFilm ? d.screenings?.[0] : undefined;
  if (screening) {
    date = date || screening.date || '';
    startTime = startTime || screening.start_time || '';
    endTime = endTime || screening.end_time || '';
    venue = venue || screening.venue?.name || '';
    venueAddress = venueAddress || screening.venue?.address || '';
    venueId = venueId || screening.venue?.id || '';
  }

  const speakers: Speaker[] = (d.contributors || src.panelists || []).map(p => ({
    name: p.name || '',
    title: p.title || p.role || '',
    company: p.company || '',
  }));
  if (isFilm && d.directors) {
    for (const dir of d.directors) {
      if (dir.name && !speakers.some(s => s.name === dir.name)) {
        speakers.push({ name: dir.name, title: 'Director', company: '' });
      }
    }
  }

  return {
    id: hit._id,
    title: src.name || d.name || d.title || '',
    description: d.description || d.long_description || d.synopsis || src.description || '',
    date,
    start_time: startTime,
    end_time: endTime,
    venue,
    venue_address: venueAddress,
    venue_id: venueId,
    track: d.track || src.theme || '',
    tags: tagNames(d.tags || src.tags),
    format: src.format || d.format || (isFilm ? 'Film Screening' : ''),
    event_type: src.event_type || d.event_type || (isFilm ? 'Screening' : ''),
    speakers,
    credential_types: src.credential_types || [],
    experience_level: d.experience_level || '',
    // Films too: whether /{year}/events/ resolves film ids is unverified (see the plan in docs/).
    url: `${BASE_URL}/${year}/events/${hit._id}`,
    thumbnail_url: src.thumbnail_url || '',
  };
}

export function sortEvents(events: NormalizedEvent[]): NormalizedEvent[] {
  return [...events].sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
}

// ── Shape guard ─────────────────────────────────────────────────────

// The reason an event is unusable, or null when it is fine.
export function validateEvent(evt: NormalizedEvent): string | null {
  if (!evt.id) return 'no id';
  if (!evt.title) return 'no title';
  if (!evt.date && !UNDATED_TYPES.includes(evt.event_type)) {
    return `no date and event type "${evt.event_type}" is not a known undated type`;
  }
  return null;
}

export interface ShapeReport {
  total: number;
  invalid: { id: string; reason: string }[];
  undated: number;
  invalidShare: number;
  ok: boolean;
}

export function checkShape(events: NormalizedEvent[], maxInvalidShare = DEFAULT_MAX_INVALID_SHARE): ShapeReport {
  const invalid: { id: string; reason: string }[] = [];
  let undated = 0;
  for (const evt of events) {
    const reason = validateEvent(evt);
    if (reason) invalid.push({ id: evt.id, reason });
    else if (!evt.date) undated++;
  }
  const total = events.length;
  const invalidShare = total === 0 ? 1 : invalid.length / total;
  return { total, invalid, undated, invalidShare, ok: total > 0 && invalidShare <= maxInvalidShare };
}

// ── Step 4: index and schedule ──────────────────────────────────────

export function buildIndex(events: NormalizedEvent[]): SearchIndex {
  const byDate: Record<string, string[]> = {};
  const byTrack: Record<string, string[]> = {};
  const byVenue: Record<string, string[]> = {};
  const byFormat: Record<string, string[]> = {};
  const byType: Record<string, string[]> = {};
  const bySpeaker: Record<string, string[]> = {};
  const keywords: Record<string, Set<string>> = {};

  for (const evt of events) {
    if (evt.date) (byDate[evt.date] ??= []).push(evt.id);
    if (evt.track) (byTrack[evt.track] ??= []).push(evt.id);
    for (const tag of evt.tags) (byTrack[tag] ??= []).push(evt.id);
    if (evt.venue) (byVenue[evt.venue] ??= []).push(evt.id);
    if (evt.format) (byFormat[evt.format] ??= []).push(evt.id);
    if (evt.event_type) (byType[evt.event_type] ??= []).push(evt.id);
    for (const spk of evt.speakers) {
      if (spk.name) (bySpeaker[spk.name] ??= []).push(evt.id);
    }

    // Full-text keyword index: lowercased word to event ids.
    const text = [evt.title, evt.description, evt.track, ...evt.tags, evt.venue].join(' ').toLowerCase();
    for (const w of text.match(/\b\w{3,}\b/g) || []) {
      (keywords[w] ??= new Set()).add(evt.id);
    }
  }

  const keywordsArr: Record<string, string[]> = {};
  for (const w of Object.keys(keywords)) keywordsArr[w] = [...keywords[w]];

  return { byDate, byTrack, byVenue, byFormat, byType, bySpeaker, keywords: keywordsArr };
}

export function aggregationMap(aggregations: Aggregation[]): Record<string, { key: string; count: number }[]> {
  const out: Record<string, { key: string; count: number }[]> = {};
  for (const agg of aggregations) {
    if (agg && typeof agg.name === 'string' && Array.isArray(agg.buckets)) {
      out[agg.name] = agg.buckets.map(b => ({ key: b.key, count: b.doc_count }));
    }
  }
  return out;
}

export function buildOutputs(
  events: NormalizedEvent[],
  range: { start: string; end: string },
  aggregations: Aggregation[],
  scrapedAt: string,
) {
  const sorted = sortEvents(events);
  const schedule = {
    scraped_at: scrapedAt,
    scraper_version: SCRAPER_VERSION,
    event_count: sorted.length,
    date_range: { start: range.start, end: range.end },
    events: sorted,
  };
  const index: SearchIndex = {
    ...buildIndex(sorted),
    scraped_at: scrapedAt,
    scraper_version: SCRAPER_VERSION,
    event_count: sorted.length,
  };
  if (aggregations.length > 0) index.aggregations = aggregationMap(aggregations);
  return { schedule, index };
}
