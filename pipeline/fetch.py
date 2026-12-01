"""Download the Overture extracts for the SF bbox into data/raw/."""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

from common import BBOX, RAW_DIR, RELEASE, write_stats

TYPES = ("place", "address", "segment", "connector", "division_area", "land_use")


def cli() -> str:
    local = Path(sys.executable).parent / "overturemaps"
    return str(local) if local.exists() else "overturemaps"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="download again")
    force = parser.parse_args().force

    help_text = subprocess.run([cli(), "download", "--help"], check=True, capture_output=True, text=True).stdout
    pinned = re.search(r"(?<![\w-])--release\b|\s-r[, ]", help_text) is not None
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    release_file = RAW_DIR / "release.txt"
    previous = release_file.read_text().strip() if release_file.exists() else None

    downloaded = []
    for kind in TYPES:
        target = RAW_DIR / f"{kind}.parquet"
        if target.exists() and not force:
            continue
        partial = target.with_suffix(".partial")
        command = [cli(), "download", f"--bbox={','.join(map(str, BBOX))}", "-f", "geoparquet", f"--type={kind}"]
        if pinned:
            command += ["--release", RELEASE]
        command += ["-o", str(partial)]
        print(" ".join(command))
        subprocess.run(command, check=True)
        partial.replace(target)
        downloaded.append(kind)

    if downloaded:
        if pinned:
            used = RELEASE
        else:
            # Without --release the CLI takes the latest one; record which that was.
            latest = subprocess.run([cli(), "releases", "latest"], check=True, capture_output=True, text=True)
            used = latest.stdout.strip()
    else:
        used = previous or "unknown"
    if previous and downloaded and previous != used and len(downloaded) < len(TYPES):
        raise SystemExit(f"raw files mix releases {previous} and {used}; rerun with --force")
    release_file.write_text(used + "\n")
    write_stats("fetch", {"releaseUsed": used, "downloaded": downloaded})


if __name__ == "__main__":
    main()
