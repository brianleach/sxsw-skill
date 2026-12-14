/**
 * The scraper's network calls, shared by `scrape.ts` (a full scrape) and
 * `refresh.ts` (a refresh of a year already on disk). Every turn from a
 * response into data is in parse.ts; this file only fetches.
 *
 * Each call takes the host as `base` (scheduleHost() in check.ts: the real
 * schedule host unless SXSW_BASE_URL points elsewhere, as tests and the demo do).
 */

import { cookieHeader, detailUrl, extractCsrf, parseSearchResponse, type EventDetail, type SearchResult } from './parse.ts';

// Pacing floor: requests may be spaced further apart, never closer together.
export const DEFAULT_DELAY_MS = 150;
export const DEFAULT_BATCH_SIZE = 10;

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export interface Csrf {
  token: string;
  cookies: string;
}

// The schedule page answered 404: the year is not published, so there is nothing to fetch.
export class NotPublishedError extends Error {}

export function log(msg: string): void {
  process.stderr.write(`[scraper] ${msg}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Throws when the pacing would be faster than the floor.
export function checkPacing(delayMs: number, batchSize: number): void {
  if (delayMs < DEFAULT_DELAY_MS) throw new Error(`--delay-ms can only slow the scrape down: at least ${DEFAULT_DELAY_MS}`);
  if (batchSize < 1 || batchSize > DEFAULT_BATCH_SIZE) throw new Error(`--batch-size must be between 1 and ${DEFAULT_BATCH_SIZE}`);
}

export async function getCsrf(base: string, year: string): Promise<Csrf> {
  log('Fetching CSRF token...');
  const res = await fetch(`${base}/${year}`, { headers: { 'User-Agent': USER_AGENT } });
  if (res.status === 404) throw new NotPublishedError(`${base}/${year} returned 404: the ${year} schedule is not published`);
  const token = extractCsrf(await res.text());
  return { token, cookies: cookieHeader(res.headers.getSetCookie?.() || []) };
}

export async function search(base: string, year: string, csrf: Csrf, model: 'event' | 'film'): Promise<SearchResult> {
  log(`Searching for all ${model}s...`);
  const res = await fetch(`${base}/${year}/search`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-CSRF-Token': csrf.token,
      'X-Requested-With': 'XMLHttpRequest',
      'Cookie': csrf.cookies,
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({ term: '', filters: [], models: [model], hash: '' }),
  });
  if (!res.ok) throw new Error(`${model} search failed: ${res.status} ${res.statusText}`);
  const result = parseSearchResponse(await res.json(), model);
  log(`Found ${result.hits.length} ${model}s`);
  return result;
}

export async function fetchDetails(
  base: string,
  year: string,
  targets: { id: string; isFilm: boolean }[],
  batchSize: number,
  delayMs: number,
): Promise<{ details: Record<string, EventDetail>; failed: string[] }> {
  const details: Record<string, EventDetail> = {};
  const failed: string[] = [];
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    await Promise.all(batch.map(async ({ id, isFilm }) => {
      try {
        const res = await fetch(detailUrl(year, id, isFilm, base), { headers: { 'Accept': 'application/json', 'User-Agent': USER_AGENT } });
        if (!res.ok) throw new Error(`status ${res.status}`);
        details[id] = await res.json() as EventDetail;
      } catch (err) {
        failed.push(id);
        log(`  Warning: failed to fetch ${id}: ${(err as Error).message}`);
      }
    }));
    const done = Math.min(i + batchSize, targets.length);
    if (done % 100 === 0 || done === targets.length) log(`  Progress: ${done}/${targets.length} details fetched`);
    if (done < targets.length) await sleep(delayMs);
  }
  return { details, failed };
}
