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
    files: ["scripts/sxsw.ts", "scripts/check.ts", "scripts/freshness.ts", "scripts/changes.ts"]
    install: []
---

# SXSW Schedule Skill

SXSW schedule lookup, event search, speaker info, and recommendations for the March conference and festivals in Austin, TX. Each festival year is its own dataset; `node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts info` names the loaded year, its dates, and when the data was scraped.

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
| User data folder | Local JSON | Data `refresh` wrote (see Festival Week), read before the bundled `data/` |
| Web search | Live | Supplemental, for schedule changes, cancellations, breaking news |

### When to Use Web Search

Supplement the local dataset with web search when:
- User asks about schedule changes, cancellations, or last-minute additions
- User asks about news, announcements, or breaking SXSW info
- The query isn't found in the local dataset
- The event date is within 48 hours and the data is more than a day old (things change last minute at SXSW)

## Implementation

### Quick Start

```bash
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts info           # dataset overview
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts today          # today's events
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts recommend      # keynotes & featured sessions
```

### Script Usage

The CLI at `scripts/sxsw.ts` supports these commands. `${CLAUDE_SKILL_DIR}` is the folder holding this SKILL.md, so the commands work from any working directory. If your agent does not fill in `${CLAUDE_SKILL_DIR}`, run the same commands from this skill's folder as `node scripts/sxsw.ts ...`.

```bash
# List/filter events (dates are examples from 2026)
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --date 2026-03-14
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --track "AI"
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --venue "JW Marriott"
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --format "keynote"
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --search "machine learning"
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts events --search "climate" --date 2026-03-15 --verbose

# Speaker search
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts speakers --search "Amy Webb"

# Browse
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts venues
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts tracks
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts today
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts tomorrow
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts recommend
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts info
```

Filters can be combined. Add `--verbose` for descriptions and speaker details. Add `--limit N` to cap results.

### Choosing the Year

To ask whether a year's schedule is published yet (for example before a festival's schedule goes live), run `node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts check --year <YYYY>`. It makes two GETs to schedule.sxsw.com and reports `published` (exit 0), `not_published` (exit 4) or `unreachable` (exit 5); add `--json` for structured output. It does not download the schedule.

Every command takes `--year <YYYY>`. Without it the CLI uses `SXSW_YEAR` if set, else the latest year that has schedule data. Pass `--year` when the user names a year.

### Honest Answers

- A year listed in `data/festivals.json` without schedule data prints "The SXSW <year> schedule is not loaded yet ..." and exits with code 3 (`--json`: `{"status": "no_data", ...}`). Tell the user the schedule is not loaded; never say there are no events. Web search can cover what is announced so far.
- `today` and `tomorrow` outside the festival window say how many days until or since the festival (`--json`: `{"status": "outside_festival", ...}`) and name a later calendar year whose schedule is not loaded yet.
- Every answer carries the data's scrape date (`scraped_at`). When the data may be stale, say so and give that date; an empty result from stale or missing data means the schedule is not known, not that nothing is on.

## Festival Week: Freshness and Changes

Every answer prints `Data freshness: scraped <time>` and a `Data age:` line (`--json`: `scraped_at` and `data_age`). During the festival window, data older than 24 hours adds a note (`data_age.stale: true`, `data_age.note`): tell the user how old the data is, and before they go to an event, either refresh or confirm it with a web search. `info` lists the age of every loaded year.

```bash
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts refresh --year 2026   # fetch the year again
node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts changes --year 2026   # what moved since the last refresh
```

- When the user asks what changed, or plans a day during the festival, run `changes --year <YYYY>` first. It lists events added, removed (likely cancelled), rescheduled (date, time or venue moved) and newly dated, grouped by day. Before any refresh it says there is nothing to compare yet.
- `refresh` makes network requests to schedule.sxsw.com (one search pass, then the event detail pages, paced as the scraper is), so run it only when the user wants current data. It keeps the data it replaces as `sxsw-<year>.prev.json` for `changes`. A refresh of an unpublished year says so and exits 4.
- Data folder: the CLI reads `SXSW_DATA_DIR` (else `CLAUDE_PLUGIN_DATA`) before the bundled `data/`, and `refresh` writes there. In the Claude Code plugin, prefix every command with `SXSW_DATA_DIR="${CLAUDE_PLUGIN_DATA}"` so refreshed data survives plugin updates and every command reads it. Elsewhere, leave it out and `refresh` updates the bundled `data/`.
- A year with no data in either folder says how to load it: `check --year <YYYY>`, then `refresh --year <YYYY>` once it says published.

## Key Dates Reference

`node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts info` prints the selected year's festival dates, key dates, and venue notes from `data/festivals.json`.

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
- JW Marriott, Hilton, Fairmont are the main hotel venues, all walkable downtown
- Music showcases cluster on 6th Street, Red River Cultural District, and Rainey Street
- CapMetro is free during SXSW (Red Line rail + buses)
- For directions or transit, use a transit tool if one is available.
- Rideshare pickup/dropoff zones shift during SXSW, so check sxsw.com/attend for maps

## Error Handling

- If the data files cannot be loaded, report the error and suggest re-running the scraper
- If a search returns no results, suggest broadening the query or trying web search
- If the user asks about something not in the dataset, use web search to find the answer

## External Endpoints

| Endpoint | Data Sent | Data Received |
|----------|-----------|---------------|
| Web search (agent-initiated) | Search query text | Search results for schedule changes, cancellations, breaking news |
| `schedule.sxsw.com/<year>` and `schedule.sxsw.com/api/web/<year>/events/<id>` (`check` command only) | Two GETs, no data beyond the URL | HTTP status codes only |
| `schedule.sxsw.com/<year>`, `/<year>/search` and `/api/web/<year>/events/<id>` or `/films/<id>` (`refresh` command only) | A GET for a session token, two search POSTs with an empty query, then one GET per event | The public schedule |

Every command except `check` and `refresh` reads only local JSON data files and makes no network request. `check` makes the two GETs above and reads only their status codes; `refresh` fetches the public schedule as the scraper does. However, the skill instructions direct the agent to use its built-in web search as a fallback when local data is insufficient (e.g., last-minute schedule changes, queries not found in the dataset).

## Security & Privacy

- No API keys or credentials required
- No external network requests from the skill scripts, except the two GETs `check` makes and the schedule fetch `refresh` makes, both to schedule.sxsw.com
- No user data collected or transmitted
- Data is read from local JSON files; only `refresh` writes, into the data folder
- Source data is publicly available at schedule.sxsw.com

## Trust Statement

This skill reads a pre-scraped copy of the publicly available SXSW schedule for each loaded festival year. It makes no network requests (except `check` and `refresh`, both to schedule.sxsw.com), requires no API keys, and stores no user data. The scraped data can be refreshed with `refresh` or the included scraper.
