#!/usr/bin/env bash
# Cut San Francisco extracts of Overture's basemap PMTiles into web/public/tiles/<release>/.
# Needs go-pmtiles (go install github.com/protomaps/go-pmtiles@latest). About 75 MB total.
set -euo pipefail
RELEASE="${RELEASE:-2026-11-18.0}"
BBOX="-122.53,37.70,-122.34,37.83"
PMTILES="${PMTILES:-$(command -v go-pmtiles || command -v pmtiles)}"
OUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/web/public/tiles/$RELEASE"
mkdir -p "$OUT"
for theme in base transportation buildings; do
  "$PMTILES" extract "https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/$RELEASE/$theme.pmtiles" \
    "$OUT/sf-$theme.pmtiles" --bbox="$BBOX" --maxzoom=15
done
ls -la "$OUT"
