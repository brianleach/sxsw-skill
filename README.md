# :guitar: SXSW Schedule: OpenClaw Skill and Claude Code Plugin

> **Your personal guide to SXSW.** Search thousands of events, find speakers, browse music showcases, film screenings, and keynotes for the March conference and festivals in Austin, TX, for any festival year whose schedule is loaded.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js 22.18+](https://img.shields.io/badge/node-22.18%2B-green.svg)](https://nodejs.org)
[![ClawdHub](https://img.shields.io/badge/ClawdHub-Skill-green.svg)](https://clawhub.ai)

---

## Why This Skill?

SXSW is massive: the 2026 festival, for example, had 3,400+ events across 195 venues over 7 days. Finding what you actually want to see is a project in itself. This skill gives your OpenClaw agent instant access to the full schedule so you can:

- **Ask in plain English** — "What AI panels are on Friday?" instead of scrolling through pages
- **Get recommendations** — Keynotes, featured sessions, and fireside chats highlighted automatically
- **Search by anything** — Date, track, venue, format, speaker, or free-text keywords
- **Plan your day** — "What's happening today?" groups events by time slot with venues

**How it works:** The skill ships with a pre-scraped copy of the SXSW schedule from [schedule.sxsw.com](https://schedule.sxsw.com), one data file per festival year, plus a festival calendar (`skill/data/festivals.json`). Ask about a year whose dates are known but whose schedule is not loaded yet and the skill says so instead of reporting no events. Your agent reads the local data for instant answers and can supplement with web search for last-minute changes and breaking news. No API keys, no accounts, no setup beyond install.

---

## Quick Start (2 Minutes)

**1. Install the skill**

```bash
clawhub install brianleach/sxsw-skill
```

**2. That's it.**

No API keys. No accounts. No configuration. The schedule data is bundled with the skill; `sxsw.ts info` names the loaded year and when it was scraped.

> **What just happened?** The skill installed a pre-scraped SXSW schedule dataset with a search index. Your agent can now answer any SXSW schedule question instantly from local data.

---

## What You Can Do

### :calendar: Browse by Date
- "What's happening at SXSW on Saturday March 14?"
- "Show me Thursday's schedule"
- "What's on tomorrow?"

### :mag: Search Events
- "Find AI panels at SXSW"
- "Any sessions about climate change?"
- "What film screenings are there?"
- "Music showcases on 6th Street"

### :studio_microphone: Find Speakers
- "When does Mark Rober speak?"
- "Find all sessions with keynote speakers"
- "Who's speaking about machine learning?"

### :star2: Get Recommendations
- "What are the must-see SXSW events?"
- "Show me the keynotes"
- "What are the featured sessions this year?"

---

## Usage (via OpenClaw Chat)

Just ask naturally — your agent knows when to use this skill:

> **"What's happening at SXSW on Friday?"**
> Shows all events on March 13, grouped by time slot with venues.

> **"Any good AI sessions?"**
> Searches events by the AI track and related tags, sorted by date.

> **"When does Mark Rober speak?"**
> Finds all sessions featuring Mark Rober with times and venues.

> **"What are the must-see keynotes?"**
> Lists all keynotes, featured sessions, and fireside chats.

> **"What music showcases are at Flamingo Cantina?"**
> Filters events by venue name.

> **"I'm interested in climate and sustainability topics"**
> Full-text searches across titles, descriptions, tags, and tracks.

The skill checks local data first for instant results, then supplements with web search if something isn't found or you ask about last-minute changes.

---

## Command Cheat Sheet

| Command | Description |
|---------|-------------|
| `sxsw.ts events --date 2026-03-14` | Events on a specific date (2026 as an example) |
| `sxsw.ts events --track "AI"` | Filter by track/category |
| `sxsw.ts events --venue "JW Marriott"` | Filter by venue |
| `sxsw.ts events --format "keynote"` | Filter by format type |
| `sxsw.ts events --search "machine learning"` | Full-text search |
| `sxsw.ts events --search "climate" --verbose` | Search with descriptions |
| `sxsw.ts speakers --search "Amy Webb"` | Find speaker sessions |
| `sxsw.ts venues` | List all venues |
| `sxsw.ts tracks` | List all tracks/categories |
| `sxsw.ts today` | Today's events |
| `sxsw.ts tomorrow` | Tomorrow's events |
| `sxsw.ts recommend` | Keynotes & featured sessions |
| `sxsw.ts info` | Dataset info & key dates |

Filters can be combined. Add `--verbose` for descriptions and speaker details. Add `--limit N` to cap results.

Every command takes `--year <YYYY>`; without it the CLI uses `SXSW_YEAR`, else the latest year with data. A year in the festival calendar without a loaded schedule prints "The SXSW <year> schedule is not loaded yet" and exits with code 3 (`--json`: `{"status": "no_data"}`). `today` and `tomorrow` outside the festival say how many days until or since it.

---

## Key Dates Reference

Festival dates, key dates and venue notes live per year in `skill/data/festivals.json`. `sxsw.ts info` prints them for the selected year.

---

## Installation as a Claude Code plugin

The repository root is a Claude Code plugin named `sxsw` (`.claude-plugin/plugin.json`), whose skill is the same `skill/` folder ClawHub installs. From a local checkout:

```bash
git clone https://github.com/brianleach/sxsw-skill.git
claude --plugin-dir ./sxsw-skill
```

That loads the plugin for one session, with the skill listed as `sxsw:sxsw-skill`. The skill runs its CLI as `node ${CLAUDE_SKILL_DIR}/scripts/sxsw.ts`, so it works from any working directory, and the CLI finds its data next to itself, reading `SXSW_DATA_DIR` (else `CLAUDE_PLUGIN_DATA`) first when that is set; `refresh` writes there, so in the plugin refreshed data survives updates. To check the layout, run `claude plugin validate ./sxsw-skill`.

---

## Installation for ClawdHub

```bash
clawhub install brianleach/sxsw-skill
```

**Manual install:**
```bash
git clone https://github.com/brianleach/sxsw-skill.git
cd sxsw-skill/skill
# Done — no dependencies to install, no API keys needed
```

---

## Requirements

| Requirement | Version | Notes |
|-------------|---------|-------|
| Node.js | 22.18+ (or 23.6+) | Runs the `.ts` scripts directly with built-in type stripping |
| npm | any | No runtime dependencies |
| API keys | none | Zero-config — schedule data is bundled |

---

## Data Sources

| Source | Type | Events | Updated |
|--------|------|--------|---------|
| [schedule.sxsw.com](https://schedule.sxsw.com) | Scraped JSON | Per year | Pre-bundled |
| Web search | Live supplement | As needed | Real-time |

The bundled dataset includes the SXSW schedule scraped from the official site, one file per festival year. Web search supplements the local data for schedule changes, cancellations, and breaking news.

**Want to refresh the data?** Run the included scraper:
```bash
cd scraper
./scrape.sh 2027              # runs check, then the scrape
```

The scraper writes straight into `skill/data/`, the one copy the skill reads.

**During the festival:** refresh one year in place and see what moved:
```bash
node skill/scripts/sxsw.ts refresh --year 2026   # one search pass, then the detail pages, paced
node skill/scripts/sxsw.ts changes --year 2026   # added, removed, rescheduled, newly dated, by day
```

`refresh` writes to `SXSW_DATA_DIR` (else `CLAUDE_PLUGIN_DATA`, else `skill/data/`) and keeps the data it replaces as `sxsw-<year>.prev.json`. Every answer states the data's age, and during the festival data older than 24 hours says to refresh or check the web.

**Demo:** `npm run demo` runs the CLI from a temporary folder against a local stub of the schedule host (no request leaves the machine): `info` from the bundled data, `check` on an unpublished year, two refreshes of an invented year with a change report between them, the data age, and the plugin.json check.

---

## Troubleshooting

### No events found for my search

**Solution:** Try broader terms. The search matches keywords in titles, descriptions, and tags. Try `--track` for category-level filtering or `--search` for free-text.

### Events showing wrong times

**Solution:** All times are displayed in Central Time (Austin). The raw data stores UTC timestamps — the CLI converts automatically.

### The schedule for this year is not loaded yet

**Solution:** The festival calendar knows the year's dates, but no schedule file for it ships with the skill yet. Use `--year` with a loaded year, or refresh the data once the schedule publishes.

### Data seems outdated

**Solution:** Every command prints the data's scrape time and age. To refresh one year, run `node skill/scripts/sxsw.ts refresh --year <YYYY>`, then `changes --year <YYYY>` to see what moved; for a full scrape, run the scraper:
```bash
cd scraper && ./scrape.sh <YYYY>
```

### Film screenings missing dates

**Solution:** Some film screening times are announced closer to the festival. Run `refresh` as the event approaches; `changes` lists them as newly dated.

---

## Learn More

- [SXSW Official Schedule](https://schedule.sxsw.com)
- [SXSW Attend Guide](https://www.sxsw.com/attend/)
- [OpenClaw Documentation](https://docs.openclaw.ai)
- [ClawdHub Skills](https://clawhub.ai)

---

## About This Skill

| | |
|---|---|
| **Author** | Brian Leach |
| **LinkedIn** | [linkedin.com/in/bleach](https://www.linkedin.com/in/bleach/) |
| **License** | MIT |
| **Source** | [github.com/brianleach/sxsw-skill](https://github.com/brianleach/sxsw-skill) |

**Built with data from [schedule.sxsw.com](https://schedule.sxsw.com): your AI agent's guide to SXSW.**
