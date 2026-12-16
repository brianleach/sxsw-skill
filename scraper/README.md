# SXSW Schedule Scraper

Scrapes the SXSW schedule from [schedule.sxsw.com](https://schedule.sxsw.com) using their internal search API and public event detail endpoints. The year comes from `--year` (else `SXSW_YEAR`); its festival dates come from `skill/data/festivals.json`, so add a new year there first.

## How It Works

1. Fetches a CSRF token from the schedule site (required for search)
2. POSTs to the search endpoint to get all events and films in one request
3. Fetches full details for each event via the public `/api/web/{year}/events/{id}` endpoint
4. Normalizes the data, checks its shape, and builds a search index

Everything that turns a response into data (CSRF extraction, search parsing, normalization, the shape guard, the index) is a pure function in `parse.ts`, tested on fixtures in `test/` with no network (`npm test` at the repo root).

## Is the year live? (`check`)

```bash
node scraper/scrape.ts check --year 2027          # or: node skill/scripts/sxsw.ts check --year 2027
node scraper/scrape.ts check --year 2027 --json
```

Two GETs (the year's schedule page and one detail path), no POST and no scraping. It reports `published` (exit 0), `not_published` (the schedule page is a 404, exit 4) or `unreachable` (a network error or another failure status, shown in the output, exit 5). Run it before a scrape.

## Running the Scraper

```bash
cd scraper
chmod +x scrape.sh
./scrape.sh 2027              # runs check, then the scrape
```

Or directly:

```bash
node scraper/scrape.ts --year 2027 --limit 20   # smoke run: 20 detail pages, written to a temp folder
node scraper/scrape.ts --year 2027 --dry-run    # full scrape, written to a temp folder
node scraper/scrape.ts --year 2027              # full scrape into skill/data/
```

`node scraper/scrape.ts --help` lists every option.

## Shape guard

Every event must have an id, a title, and either a date or an event type known to be undated (`Screening`, `Session`, `Special Event`). If more than 5% of events fail (`--max-invalid-share` changes the limit), the scrape stops with the first failures listed and writes nothing. A search response without a `hits` array, or a hit without `_id` and `_source`, stops it too. Undated events are kept and counted in the summary. Both files are written to a temp file and renamed, so a reader never sees half a file.

No dependencies beyond Node.js 22.18+ (or 23.6+), which runs the `.ts` file directly and has built-in `fetch`.

## Output Files

| File | Description |
|------|-------------|
| `skill/data/sxsw-<year>-schedule.json` | Complete schedule with all event details |
| `skill/data/sxsw-<year>-index.json` | Search index with lookups by date, track, venue, format, speaker, and keywords |

The scraper writes straight into the skill's data folder, so the repository keeps one copy of each year's data.

Both files include a `scraped_at` timestamp and the `scraper_version` that wrote them.

## Refreshing a year in place

`node skill/scripts/sxsw.ts refresh --year <YYYY>` uses this folder's `net.ts` and `refresh.ts`: one search pass for the current list (falling back to the known ids when search fails), then the detail pages with the same pacing and `--limit`, writing atomically to the data folder and keeping the replaced schedule as `sxsw-<year>.prev.json`. `SXSW_BASE_URL` points the scraper, `check` and `refresh` at another host, such as the local stub in `scripts/stub.ts`.

## Schedule JSON Structure (2026 shown as an example)

```json
{
  "scraped_at": "2026-02-25T...",
  "event_count": 3400,
  "date_range": { "start": "2026-03-12", "end": "2026-03-18" },
  "events": [
    {
      "id": "PP1162947",
      "title": "Event Name",
      "description": "...",
      "date": "2026-03-14",
      "start_time": "2026-03-14T15:30:00Z",
      "end_time": "2026-03-14T16:30:00Z",
      "venue": "Austin Convention Center",
      "track": "AI & Machine Learning",
      "tags": ["AI", "Technology"],
      "format": "Panel",
      "event_type": "Session",
      "speakers": [{ "name": "...", "title": "...", "company": "..." }],
      "url": "https://schedule.sxsw.com/2026/events/PP1162947"
    }
  ]
}
```

## Rate Limiting

The scraper fetches event details in batches of 10 with 150ms delays between batches. `--batch-size` can only go lower and `--delay-ms` only higher. A full scrape of ~3000+ events takes about 5-10 minutes.

## Data Sources

| Endpoint | Method | Auth Required |
|----------|--------|---------------|
| `schedule.sxsw.com/{year}` | GET | No (for CSRF token) |
| `schedule.sxsw.com/{year}/search` | POST | CSRF token + cookies |
| `schedule.sxsw.com/api/web/{year}/events/{id}` | GET | No |
