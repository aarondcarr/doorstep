"""Write the address index, addr/<shard>.json."""

from __future__ import annotations

import shutil

from common import OUT_DIR, write_json, write_stats
from geo import load_boundary, rows
from shards import shard_addresses


def main() -> None:
    boundary = load_boundary()
    outside = 0

    def records():
        nonlocal outside
        for row in rows("address", ["number", "street", "geometry"]):
            point = row["geometry"]
            if not boundary.contains(point):
                outside += 1
                continue
            yield row["number"], row["street"], point.x, point.y

    shards, dropped = shard_addresses(records())
    dropped["outsideBoundary"] = outside
    target = OUT_DIR / "addr"
    shutil.rmtree(target, ignore_errors=True)
    for key, entries in shards.items():
        write_json(target / f"{key}.json", entries)
    write_json(target / "index.json", {"shards": {k: len(v) for k, v in sorted(shards.items())}})
    write_stats("addresses", {"kept": sum(map(len, shards.values())), "dropped": dict(dropped)})


if __name__ == "__main__":
    main()
