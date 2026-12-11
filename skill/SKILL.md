---
name: sxsw-skill
description: SXSW schedule lookup, event search, speaker info, and recommendations for the March conference and festivals in Austin, TX, for any festival year whose schedule is loaded. Use when the user asks about SXSW events, sessions, music showcases, film screenings, speakers, venues, or schedule planning.
homepage: "https://github.com/brianleach/sxsw-skill"
license: MIT
metadata:
  clawdbot:
    emoji: "🎸"
    tags: [sxsw, austin, conference, schedule, events, music, film, tech, speakers]
    requires:
      bins: ["node"]
      env: []
    files: ["scripts/sxsw.ts", "scripts/check.ts"]
    install: []
---

# SXSW Schedule Skill

SXSW schedule lookup, event search, speaker info, and recommendations for the March conference and festivals in Austin, TX. Each festival year is its own dataset; `node scripts/sxsw.ts info` names the loaded year, its dates, and when the data was scraped.

## When to Use

- User asks about the SXSW schedule, events, sessions, or speakers
- User asks "What's happening at SXSW today/tomorrow/on [date]"
- User wants SXSW recommendations, must-see events, or keynotes
- User asks about SXSW venue locations or event times
- User asks about music showcases, film screenings, or comedy events
- User asks about specific speakers or topics at SXSW
- User mentions SXSW, South by Southwest, or the Austin March conference

## Data Sources

The skill uses a **local-first** approach with a pre-scraped schedule dataset:

| Source | Type | Description |
|--------|------|-------------|
| `data/festivals.json` | Local JSON | Festival calendar: dates, time zone, key dates, and notes per year |
| `data/sxsw-<year>-schedule.json` | Local JSON | Complete schedule for one festival year |
| `data/sxsw-<year>-index.json` | Local JSON | Search index (by date, track, venue, format, speaker, keyword) |
| Web search | Live | Supplemental — for schedule changes, cancellations, breaking news |

### When to Use Web Search

Supplement the local dataset with web search when:
- User asks about schedule changes, cancellations, or last-minute additions
- User asks about news, announcements, or breaking SXSW info
- The query isn't found in the local dataset
- The event date is within 48 hours (things change last minute at SXSW)

## Implementation

### Quick Start

```bash
node scripts/sxsw.ts info           # dataset overview
node scripts/sxsw.ts today          # today's events
node scripts/sxsw.ts recommend      # keynotes & featured sessions
```

### Script Usage

The CLI at `scripts/sxsw.ts` supports these commands:

```bash
# List/filter events (dates are examples from 2026)
node scripts/sxsw.ts events --date 2026-03-14
node scripts/sxsw.ts events --track "AI"
node scripts/sxsw.ts events --venue "JW Marriott"
node scripts/sxsw.ts events --format "keynote"
node scripts/sxsw.ts events --search "machine learning"
node scripts/sxsw.ts events --search "climate" --date 2026-03-15 --verbose

# Speaker search
node scripts/sxsw.ts speakers --search "Amy Webb"

# Browse
node scripts/sxsw.ts venues
node scripts/sxsw.ts tracks
node scripts/sxsw.ts today
node scripts/sxsw.ts tomorrow
node scripts/sxsw.ts recommend
node scripts/sxsw.ts info
```

Filters can be combined. Add `--verbose` for descriptions and speaker details. Add `--limit N` to cap results.

### Choosing the Year

To ask whether a year's schedule is published yet (for example before a festival's schedule goes live), run `node scripts/sxsw.ts check --year <YYYY>`. It makes two GETs to schedule.sxsw.com and reports `published` (exit 0), `not_published` (exit 4) or `unreachable` (exit 5); add `--json` for structured output. It does not download the schedule.

Every command takes `--year <YYYY>`. Without it the CLI uses `SXSW_YEAR` if set, else the latest year that has schedule data. Pass `--year` when the user names a year.

### Honest Answers

- A year listed in `data/festivals.json` without schedule data prints "The SXSW <year> schedule is not loaded yet ..." and exits with code 3 (`--json`: `{"status": "no_data", ...}`). Tell the user the schedule is not loaded; never say there are no events. Web search can cover what is announced so far.
- `today` and `tomorrow` outside the festival window say how many days until or since the festival (`--json`: `{"status": "outside_festival", ...}`) and name a later calendar year whose schedule is not loaded yet.
- Every answer carries the data's scrape date (`scraped_at`). Mention it when the data may be stale.

## Key Dates Reference

`node scripts/sxsw.ts info` prints the selected year's festival dates, key dates, and venue notes from `data/festivals.json`.

## Tips for Users

- Ask about specific dates: "What's happening Thursday March 12?"
- Ask about topics: "Any AI panels this week?"
- Ask about people: "When does Mark Rober speak?"
- Ask for recommendations: "What are the must-see keynotes?"
- Ask about venues: "What's at the Convention Center on Saturday?"
- Combine filters: "Film screenings on Friday at the Paramount?"

## Response Formatting

- For "what's happening on [date]" queries: group events by time slot, show venue
- For speaker queries: show all their sessions with times and venues
- For track/topic queries: show relevant sessions sorted by date/time
- For "recommend" queries: highlight keynotes, featured sessions, and fireside chats
- Always include the direct schedule.sxsw.com event URL when referencing specific events
- When listing many events, show the most relevant first and mention total count

## Austin Local Context

Since the user is likely in Austin during SXSW:
- Convention Center is at 500 E Cesar Chavez St (renamed from Convention Center Blvd)
- JW Marriott, Hilton, Fairmont are the main hotel venues — all walkable downtown
- Music showcases cluster on 6th Street, Red River Cultural District, and Rainey Street
- CapMetro is free during SXSW (Red Line rail + buses)
- Use the capmetro-skill for transit info
- Rideshare pickup/dropoff zones shift during SXSW — check sxsw.com/attend for maps

## Error Handling

- If the data files cannot be loaded, report the error and suggest re-running the scraper
- If a search returns no results, suggest broadening the query or trying web search
- If the user asks about something not in the dataset, use web search to find the answer

## External Endpoints

| Endpoint | Data Sent | Data Received |
|----------|-----------|---------------|
| Web search (agent-initiated) | Search query text | Search results for schedule changes, cancellations, breaking news |
| `schedule.sxsw.com/<year>` and `schedule.sxsw.com/api/web/<year>/events/<id>` (`check` command only) | Two GETs, no data beyond the URL | HTTP status codes only |

Every command except `check` reads only local JSON data files and makes no network request. `check` makes the two GETs above and reads only their status codes. However, the skill instructions direct the agent to use its built-in web search as a fallback when local data is insufficient (e.g., last-minute schedule changes, queries not found in the dataset).

## Security & Privacy

- No API keys or credentials required
- No external network requests from the skill scripts, except the two GETs `check` makes to schedule.sxsw.com
- No user data collected or transmitted
- All data is read-only from pre-scraped local JSON files
- Source data is publicly available at schedule.sxsw.com

## Trust Statement

This skill reads a pre-scraped copy of the publicly available SXSW schedule for each loaded festival year. It makes no network requests (except the `check` command's two GETs to schedule.sxsw.com), requires no API keys, and stores no user data. The scraped data can be refreshed by running the included scraper.
