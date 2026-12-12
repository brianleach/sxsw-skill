# Contributing

Thanks for helping. Issues and pull requests are welcome.

## Before you open a pull request

- Use Node 22.18 or later (or 23.6 or later); the `.ts` files run directly.
- From the repository root run `npm ci`, `npx tsc -p .` and `npm test`, and paste the tail of each in the pull request.
- Keep one change per pull request, and describe what you did not test.
- Commit messages are plain imperative sentences in sentence case, with no prefixes.
- No em dashes in code, docs or commit messages.
- Do not commit secrets, credentials or personal data.

## AI-assisted contributions

AI-assisted contributions are welcome on these terms:

- Say in the pull request that an AI tool helped, and roughly how (drafted the code, wrote the tests, edited docs).
- You are the author: read and understand every line before you submit it, and be ready to explain it in review.
- Run the checks above yourself; do not submit output you have not run.
- Do not submit text or code the tool may have copied from a source whose license does not allow it.
- Keep pull requests small enough to review. Large generated changes with no explanation will be closed.

## Data

The bundled schedule data is scraped from the public schedule at schedule.sxsw.com. Changes to the data should come from the scraper in `scraper/`, not hand edits.
