#!/usr/bin/env bash
# Rebuild every data asset: ./pipeline/run.sh [--force]
# --force downloads the Overture extracts again. The elevation crop
# (data/raw/dem-sf.npz) is kept: delete it to rebuild it from the USGS tile.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
fi
.venv/bin/python -m pip install --quiet -r requirements.txt

.venv/bin/python fetch.py "$@"
for stage in boundary dem graph places parks names addresses report; do
  .venv/bin/python "$stage.py"
done
