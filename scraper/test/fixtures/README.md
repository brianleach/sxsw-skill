# Scraper fixtures

Recorded-shape fixtures for the parse tests. The search hits and detail
payloads follow the field shapes the scraper reads from schedule.sxsw.com,
rebuilt from public event fields in the 2026 data (`skill/data/`). Speaker
names are generic stand-ins, and one film (`000001`) is invented to cover the
screening path. No network is used by the tests.

- `schedule-page.html`: a published schedule page head with a CSRF meta tag
- `schedule-404.html`: a 404 page, which still carries a CSRF token
- `search-events.json`, `search-films.json`: the two search POST responses
- `details.json`: detail API payloads by id (tags as objects, as the API returns them)
