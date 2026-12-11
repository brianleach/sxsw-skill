#!/usr/bin/env bash
# Re-run the SXSW schedule scraper for one festival year.
# Usage: ./scrape.sh <year> [scraper options], or set SXSW_YEAR.
# Output goes to skill/data/ (the one copy the skill reads).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

YEAR="${1:-${SXSW_YEAR:-}}"
if [ -z "$YEAR" ]; then
  echo "Usage: ./scrape.sh <year> [options]   (or set SXSW_YEAR)" >&2
  exit 1
fi
[ $# -gt 0 ] && shift

echo "Checking whether the SXSW $YEAR schedule is published..."
node scrape.ts check --year "$YEAR"

echo "Starting SXSW $YEAR schedule scrape..."
echo "Output directory: $SCRIPT_DIR/../skill/data/"
echo ""

node scrape.ts --year "$YEAR" "$@"

echo ""
echo "Done. Files written:"
ls -lh ../skill/data/sxsw-"$YEAR"-*.json 2>/dev/null || echo "  (no output files found, check errors above)"
