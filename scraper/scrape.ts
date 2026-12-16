#!/usr/bin/env node

/**
 * SXSW Schedule Scraper (any festival year in skill/data/festivals.json)
 *
 * Commands:
 *   scrape (default)  scrape the year's schedule and write the skill's data files
 *   check             two GETs: is the year's schedule published? No scraping.
 *
 * Scrape steps (parsing is pure, in parse.ts):
 *   1. GET /{year} for a CSRF token and session cookies
 *   2. POST /{year}/search twice, models ['event'] and ['film']
 *   3. GET /api/web/{year}/events/{id} (or /films/{id}) per hit, in batches
 *   4. normalize, validate the shape, build the index, write atomically
 *
 * External endpoints accessed:
 *   - schedule.sxsw.com (GET pages, POST search, GET event details), or the
 *     host SXSW_BASE_URL names (a local stub in tests and the demo)
 *
 * Local files read:   skill/data/festivals.json
 * Local files written: skill/data/sxsw-<year>-schedule.json, skill/data/sxsw-<year>-index.json
 *   (or a temp folder with --dry-run or --limit)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkYear, formatCheck, scheduleHost, CHECK_EXIT_CODES } from '../skill/scripts/check.ts';
import {
  DEFAULT_MAX_INVALID_SHARE,
  SCRAPER_VERSION,
  buildOutputs,
  checkShape,
  detailTargets,
  normalizeEvent,
} from './parse.ts';
import { DEFAULT_BATCH_SIZE, DEFAULT_DELAY_MS, checkPacing, fetchDetails, getCsrf, log, search } from './net.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'skill', 'data');
const CALENDAR_FILE = path.join(DATA_DIR, 'festivals.json');

const USAGE = `
SXSW schedule scraper ${SCRAPER_VERSION}

Usage:
  node scraper/scrape.ts [scrape] --year <YYYY> [options]
  node scraper/scrape.ts check --year <YYYY> [--json]

The year comes from --year, else SXSW_YEAR. Its festival dates come from
skill/data/festivals.json; add the year there first. SXSW_BASE_URL points
both commands at another host (a local stub); unset, they use the real one.

Scrape options:
  --limit <n>               Fetch only the first n detail pages (a smoke run;
                            implies --dry-run so the real data is not replaced)
  --dry-run                 Write to a temp folder instead of skill/data/
  --max-invalid-share <x>   Abort, writing nothing, when more than this share
                            of events fails validation (default ${DEFAULT_MAX_INVALID_SHARE})
  --delay-ms <n>            Delay between detail batches, at least ${DEFAULT_DELAY_MS} (default ${DEFAULT_DELAY_MS})
  --batch-size <n>          Detail fetches per batch, at most ${DEFAULT_BATCH_SIZE} (default ${DEFAULT_BATCH_SIZE})

To refresh a year already on disk and report what changed, use the skill CLI:
skill/scripts/sxsw.ts refresh --year <YYYY>, then changes --year <YYYY>.

check exits 0 when published, 4 when not published, 5 when unreachable.
`.trim();

function fail(msg: string): never {
  log(`Error: ${msg}`);
  process.exit(1);
}

// ── Files ───────────────────────────────────────────────────────────

function festivalRange(year: string): { start: string; end: string } {
  let calendar: { years?: Record<string, { start?: string; end?: string }> };
  try {
    calendar = JSON.parse(fs.readFileSync(CALENDAR_FILE, 'utf8'));
  } catch (err) {
    fail(`could not read ${CALENDAR_FILE}: ${(err as Error).message}`);
  }
  const fest = calendar.years?.[year];
  if (!fest?.start || !fest?.end) fail(`${year} is not in ${CALENDAR_FILE}; add its festival dates first`);
  return { start: fest.start, end: fest.end };
}

// Temp file in the same folder, then rename: a reader never sees half a file.
function writeAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// ── Commands ────────────────────────────────────────────────────────

function intOption(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) fail(`--${name} must be a whole number, got "${raw}"`);
  return n;
}

async function cmdScrape(year: string, values: Record<string, string | boolean | undefined>): Promise<void> {
  const limit = intOption('limit', values.limit as string | undefined, 0);
  const delayMs = intOption('delay-ms', values['delay-ms'] as string | undefined, DEFAULT_DELAY_MS);
  const batchSize = intOption('batch-size', values['batch-size'] as string | undefined, DEFAULT_BATCH_SIZE);
  try {
    checkPacing(delayMs, batchSize);
  } catch (err) {
    fail((err as Error).message);
  }
  const shareRaw = values['max-invalid-share'] as string | undefined;
  const maxInvalidShare = shareRaw === undefined ? DEFAULT_MAX_INVALID_SHARE : Number(shareRaw);
  if (!(maxInvalidShare >= 0 && maxInvalidShare <= 1)) fail(`--max-invalid-share must be between 0 and 1, got "${shareRaw}"`);
  const dryRun = Boolean(values['dry-run']) || limit > 0;

  const range = festivalRange(year);
  log(`Scraping SXSW ${year} (festival ${range.start} to ${range.end})${limit > 0 ? `, first ${limit} detail pages` : ''}`);

  const base = scheduleHost();
  const csrf = await getCsrf(base, year);
  const [eventData, filmData] = await Promise.all([search(base, year, csrf, 'event'), search(base, year, csrf, 'film')]);

  const targets = detailTargets(eventData, filmData, limit);
  const hits = [...eventData.hits.map(h => ({ hit: h, isFilm: false })), ...filmData.hits.map(h => ({ hit: h, isFilm: true }))]
    .slice(0, targets.length);
  log(`Fetching ${targets.length} detail pages (batches of ${batchSize}, ${delayMs} ms apart)...`);
  const { details, failed } = await fetchDetails(base, year, targets, batchSize, delayMs);

  const events = hits.map(({ hit, isFilm }) => normalizeEvent(year, hit, details[hit._id], isFilm));
  const shape = checkShape(events, maxInvalidShare);
  log(`Validated ${shape.total} events: ${shape.invalid.length} invalid, ${shape.undated} undated (kept)`);
  if (failed.length > 0) log(`Detail fetches failed for ${failed.length} of ${targets.length}; those events use search fields only`);
  if (!shape.ok) {
    for (const bad of shape.invalid.slice(0, 10)) log(`  ${bad.id || '(no id)'}: ${bad.reason}`);
    fail(
      `${(shape.invalidShare * 100).toFixed(1)}% of events failed validation, over the ${(maxInvalidShare * 100).toFixed(1)}% limit. ` +
      'The response shape may have changed. Nothing was written.',
    );
  }

  const { schedule, index } = buildOutputs(events, range, eventData.aggregations, new Date().toISOString());
  const outDir = dryRun ? fs.mkdtempSync(path.join(os.tmpdir(), `sxsw-${year}-`)) : DATA_DIR;
  const scheduleFile = path.join(outDir, `sxsw-${year}-schedule.json`);
  const indexFile = path.join(outDir, `sxsw-${year}-index.json`);
  writeAtomic(scheduleFile, schedule);
  writeAtomic(indexFile, index);

  log('');
  log('=== Scrape Summary ===');
  log(`Events: ${schedule.event_count} (${shape.undated} undated)`);
  log(`Dates: ${Object.keys(index.byDate).length}`);
  log(`Tracks: ${Object.keys(index.byTrack).length}`);
  log(`Venues: ${Object.keys(index.byVenue).length}`);
  log(`Speakers: ${Object.keys(index.bySpeaker).length}`);
  log(`Detail fetch success: ${targets.length - failed.length}/${targets.length}`);
  log(`Wrote ${scheduleFile}`);
  log(`Wrote ${indexFile}${dryRun ? ' (dry run: skill/data/ untouched)' : ''}`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      year: { type: 'string' },
      json: { type: 'boolean', default: false },
      limit: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'max-invalid-share': { type: 'string' },
      'delay-ms': { type: 'string' },
      'batch-size': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const command = positionals[0] ?? 'scrape';
  if (command !== 'scrape' && command !== 'check') fail(`unknown command "${command}"; run with --help`);

  const year = values.year ?? process.env.SXSW_YEAR;
  if (!year) fail('a year is required: --year <YYYY> or SXSW_YEAR');
  if (!/^\d{4}$/.test(year)) fail(`year must be four digits, got "${year}"`);

  if (command === 'check') {
    const result = await checkYear(year, { host: scheduleHost() });
    console.log(values.json ? JSON.stringify(result, null, 2) : formatCheck(result));
    process.exitCode = CHECK_EXIT_CODES[result.state];
    return;
  }
  await cmdScrape(year, values);
}

main().catch(err => {
  log(`Fatal error: ${(err as Error).message}`);
  process.exit(1);
});
