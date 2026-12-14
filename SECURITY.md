# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub's "Report a vulnerability" form on this repository's Security tab, rather than in a public issue or pull request. Include what you found, how to reproduce it, and which version or commit you used. You should get a reply within a week.

## What not to post

Never paste secrets into issues, pull requests or discussions: no API keys, tokens, passwords, session cookies or private configuration. This project needs none of them to run, so a report should not need them either. If one was posted by mistake, say so in a private report and rotate it.

## Scope

The skill reads bundled JSON files and makes no network request, except the `check` command's two GETs to schedule.sxsw.com and the scraper, which fetches the public schedule. Reports about those requests, the bundled data, or the instructions in `skill/SKILL.md` are all in scope.
