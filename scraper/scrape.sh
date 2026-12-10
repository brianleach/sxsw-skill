#!/usr/bin/env bash
# Re-run the SXSW 2026 schedule scraper
# Output goes to skill/data/ (the one copy the skill reads)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "Starting SXSW 2026 schedule scrape..."
echo "Output directory: $SCRIPT_DIR/../skill/data/"
echo ""

node scrape.ts

echo ""
echo "Done. Files written:"
ls -lh ../skill/data/sxsw-*.json 2>/dev/null || echo "  (no output files found, check errors above)"
