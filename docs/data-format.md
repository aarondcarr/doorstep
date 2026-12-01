# Data formats

The pipeline writes everything to `web/public/data/<release>/`. Binary files are
**little-endian**. Coordinates are WGS84 **micro-degrees** (degrees × 1,000,000)
stored as Int32.

## graph.bin

CSR walking graph. Each undirected edge appears as two half-edges (a self-loop
appears twice in the same node's list), so `H = 2E`. Parallel edges are allowed.

Header (32 bytes):

| Offset | Type | Field |
|---|---|---|
| 0 | 4 bytes | magic `DSG2` |
| 4 | u32 | version = 2 |
| 8 | u32 | N, node count |
| 12 | u32 | H, half-edge count |
| 16 | u32 | E, undirected edge count |
| 20 | u32 | K, name count (index 0 is the empty "unnamed" name) |
| 24 | u32 | B, byte length of the names blob |
| 28 | u32 | reserved, 0 |

Body, in order. Every section starts on a 4-byte boundary (zero padded).

| Section | Type | Length |
|---|---|---|
| node longitude | i32 | N |
| node latitude | i32 | N |
| offsets (half-edges of node `n` are `offsets[n] .. offsets[n+1]-1`) | u32 | N+1 |
| targets | u32 | H |
| meters (length along the real geometry) | f32 | H |
| edgeId (shared by both half-edges of one edge) | u32 | H |
| flags (bit0 = steps) | u8 | H, padded |
| factor: walking cost of this half-edge relative to flat ground, x1000 | u16 | H, padded |
| ascent: climb walking this half-edge's way, in decimetres | u16 | H, padded |
| edge name id, indexed by edgeId | u16 | E, padded |
| names, UTF-8, joined with `\n` | bytes | B |

### Hills (new in `DSG2`; `DSG1` had no factor or ascent sections)

Both new sections are **per half-edge**, so they know which way you walk. Each
half-edge's walking cost in "flat metres" is `meters * factor / 1000`; routing
divides it by the pace, so Relaxed, Typical and Brisk still work. A factor of
1000 is flat ground, where the cost is exactly the length.

- **factor**: the length-weighted mean of Tobler's hiking function over samples
  about 10 m apart along the street, relative to flat ground:
  `f(S) = exp(3.5 * (|S + 0.05| - 0.05))`, with the slope `S` (rise over run)
  clamped to +/-0.5. `f(0) = 1`, a gentle downhill (`S = -0.05`) is the fastest
  (0.84), steep downhill and any uphill are slower. Stored as u16 (a street can
  cost up to `f(0.5) = 5.75` times its length, 5,750, well inside u16).
- **ascent**: the sum of the rises walking that way, in decimetres (capped at
  6,553.5 m, never reached by one edge). The elevation profile is lightly
  smoothed (a (1, 2, 1)/4 filter, ends fixed) and wiggles under 0.5 m are
  ignored, so DEM noise does not invent climb. Descent walking one way is the
  ascent walking the other, so it is not stored.
- Which half-edge runs which way: for an edge between `edgeFrom` (lower node) and
  `edgeTo`, the half-edge in `edgeFrom`'s list is the forward one. A self-loop's
  two half-edges sit together in the node's list; the first is forward.
- Elevation is the USGS 3DEP 1/3 arc-second DEM (about 10 m), sampled bilinearly.
  Stretches flagged bridge or tunnel by Overture's `road_flags` are not on the
  ground, so their elevation is interpolated between the heights where the
  structure starts and ends instead.

## edges-geom.bin

One simplified (about 2 m) polyline per undirected edge, indexed by `edgeId`.
A polyline always runs from the edge's **lower-numbered node to its
higher-numbered node**, and includes both end points.

Header (16 bytes): magic `DSE1`, u32 version = 1, u32 E, u32 P (total points).

| Section | Type | Length |
|---|---|---|
| point offsets (edge `e` owns points `offsets[e] .. offsets[e+1]-1`) | u32 | E+1 |
| longitude | i32 | P |
| latitude | i32 | P |

Within each edge the first point is absolute and every later point is a **delta**
from the point before it (this compresses much better).

## JSON files

- `meta.json`: `{ release, releaseUsed, bbox, builtAt, counts, boundary }`.
  `boundary` is a GeoJSON Polygon or MultiPolygon (mainland SF buffered 300 m).
- `places.json`: `{ places: [{ id, name, errand, category, lon, lat, node,
  snapMeters, confidence, sources, address }] }`.
- `parks.json`: `{ parks: [{ id, name, errand, lon, lat, nodes, snapMeters,
  sources }] }`, where `errand` is `park`, `dog_park` or `playground` and `nodes`
  are the graph nodes within 25 m of the polygon edge (`snapMeters` = 0). A
  polygon with no such node gets its single nearest node within 100 m, and
  `snapMeters` is that gap. These three errands come only from this file. The
  parts of a split park (same kind and name, within 100 m of each other) also
  carry `group`, the id of one of those polygons; they count as one park.
  Unnamed polygons are never grouped.
- `addr/index.json`: `{ shards: { "<key>": rowCount } }`.
  `addr/<key>.json`: `[[number, street, lon, lat], ...]`. The key is the first two
  characters of the normalized street name, with a space (or a missing second
  character) written as `_`. Lettered house numbers have no space (`123A`).
- `names/park-areas.json`: `[[name, errand, lon, lat], ...]`, one row per named
  park, dog-park or playground polygon (the largest polygon of that name), with a
  point inside it. Largest first. Search matches these at any word and ranks them
  first for park-like queries.
- `names/index.json`: `{ shards: { "<key>": rowCount }, parkAreas: rowCount }`.
  `names/<key>.json`: `[[name, category, lon, lat], ...]`. The key is the first
  character of the normalized name (a leading "THE" is ignored), or `_` if that
  character is not A–Z or 0–9.

Coordinates in JSON files are decimal degrees.

## Text normalization

`pipeline/common.py` and `web/src/core/normalize.ts` implement the same rules.
Both are tested against `pipeline/tests/normalize_cases.json`.
