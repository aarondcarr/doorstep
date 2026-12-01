"""Write data-report.md and fail when an asset is over its budget. Standard library only."""

from __future__ import annotations

import random
import sys
from collections import Counter
from pathlib import Path

from common import OUT_DIR, WORK_DIR, gzip_size, read_json, write_json
from place_rules import ERRANDS

KB = 1000
MB = 1000 * KB

# (label, glob, limit on gzipped bytes, "total" across matches or "each" file)
BUDGETS = [
    ("graph.bin", "graph.bin", 3 * MB, "total"),
    ("edges-geom.bin", "edges-geom.bin", 3 * MB, "total"),
    ("places.json", "places.json", 400 * KB, "total"),
    ("parks.json", "parks.json", 300 * KB, "total"),
    ("names/ (all shards)", "names/*.json", int(1.5 * MB), "total"),
    ("addr/ (largest shard)", "addr/*.json", 150 * KB, "each"),
    ("addr/ (all shards)", "addr/*.json", 6 * MB, "total"),
]


def check_budgets(out_dir: Path) -> list[dict]:
    results = []
    for label, pattern, limit, mode in BUDGETS:
        files = sorted(out_dir.glob(pattern))
        sizes = [gzip_size(f) for f in files]
        raw = [f.stat().st_size for f in files]
        measure = max if mode == "each" else sum
        gz = measure(sizes) if files else 0
        results.append(
            {
                "label": label,
                "raw": measure(raw) if files else 0,
                "gzip": gz,
                "limit": limit,
                "ok": bool(files) and gz <= limit,
                "missing": not files,
            }
        )
    return results


def main() -> None:
    stats = {p.stem: read_json(p) for p in sorted(WORK_DIR.glob("*.json")) if p.stem not in ("taxonomy", "excluded-names")}
    places = read_json(OUT_DIR / "places.json")["places"]
    parks = read_json(OUT_DIR / "parks.json")["parks"]

    meta = read_json(OUT_DIR / "meta.json")
    meta["counts"] = {
        "nodes": stats["graph"]["nodes"],
        "edges": stats["graph"]["edges"],
        "places": len(places),
        "parks": len(parks),
        "addresses": stats["addresses"]["kept"],
        "names": stats["names"]["kept"],
    }
    write_json(OUT_DIR / "meta.json", meta)

    lines = [f"# Data report: Overture {meta['releaseUsed']}", "", f"Built {meta['builtAt']}.", ""]

    point_counts = Counter(p["errand"] for p in places)
    polygon_counts = Counter(p["errand"] for p in parks)
    lines += ["## Errands", "", "| Errand | Point places | Polygons |", "|---|---|---|"]
    lines += [f"| {key} | {point_counts[key]} | {polygon_counts[key]} |" for key in ERRANDS]

    lines += ["", "## Rows dropped, by reason", "", "| Stage | Reason | Rows |", "|---|---|---|"]
    for stage, values in stats.items():
        lines += [f"| {stage} | {reason} | {count} |" for reason, count in values.get("dropped", {}).items()]
    lines += [
        "",
        f"Places kept with `operating_status = null` (open status unknown): "
        f"**{stats['places']['keptWithNullStatus']}**",
    ]

    graph = stats["graph"]
    lines += [
        "",
        "## Parks, dog parks and playgrounds",
        "",
        f"- Point places replaced by polygons: {stats['parks']['pointPlacesReplacedByPolygons']}",
        f"- Polygons using the nearest-node fallback (no node within 25 m): {stats['parks']['nearestNodeFallback']}",
        "",
        "## Walking graph",
        "",
        f"- Nodes: {graph['nodes']}, edges: {graph['edges']}, step edges: {graph['stepEdges']}",
        f"- Components before pruning: {graph['components']}",
        f"- Largest component: {graph['largestComponentNodes']} of {graph['nodesBefore']} nodes "
        f"({graph['largestComponentShare']:.1%})",
    ]

    hills = graph["elevation"]
    lines += [
        "",
        "## Elevation (USGS 3DEP 1/3 arc-second, public domain)",
        "",
        f"- Node elevations: {hills['elevationMinM']} m to {hills['elevationMaxM']} m (NAVD88)",
        f"- Nodes with no DEM value (interpolated from neighbours): {hills['nodesWithoutDem']}",
        f"- Edges with a bridge or tunnel stretch (interpolated): {hills['bridgeOrTunnelEdges']}",
        f"- Edges with |end-to-end grade| > 10%: {hills['edgesOver10PercentShare']:.1%}",
        f"- Total climb (the rises of every street, both directions): {hills['totalClimbM'] / 1000:.1f} km",
    ]

    budgets = check_budgets(OUT_DIR)
    lines += ["", "## Asset sizes vs. budgets", "", "| Asset | Raw bytes | Gzip bytes | Budget | OK |", "|---|---|---|---|---|"]
    lines += [
        f"| {b['label']} | {b['raw']} | {b['gzip']} | {b['limit']} | {'yes' if b['ok'] else 'NO'} |" for b in budgets
    ]

    lines += ["", "## 20 random places for spot checks", "", "| Errand | Name | Address | Lat, lon | Confidence |",
              "|---|---|---|---|---|"]
    for place in random.Random(20261118).sample(places, min(20, len(places))):
        name = place["name"].replace("|", "/")
        address = (place["address"] or "").replace("|", "/")
        lines.append(
            f"| {place['errand']} | {name} | {address} | {place['lat']}, {place['lon']} | {place['confidence']} |"
        )

    (OUT_DIR / "data-report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    over = [b["label"] for b in budgets if not b["ok"]]
    if over:
        sys.exit(f"over budget or missing: {', '.join(over)}")
    print(f"[report] {OUT_DIR / 'data-report.md'}")


if __name__ == "__main__":
    main()
