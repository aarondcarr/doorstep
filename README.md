# Doorstep

Compare San Francisco apartments by the real walking minutes from each one to
the errands you actually do.

## Live

<https://aarondcarr.github.io/doorstep/>

## Why this

It is for people in San Francisco choosing between rentals. They have two or
three listings and little time.

A single walkability score cannot answer their questions:

- Which of these is closer to a grocery, a laundromat and a park?
- Which place is that, and is it one I would use?
- Does that change with a stroller or a bad knee, when stairs are out?

Doorstep answers each errand separately, side by side, and names the place in
every cell so you can judge it.

## How to use

- Type up to three addresses or place names, tap the map, or press **Try an example**.
- Read the table: ★ marks the closest in each row. Tap a time to draw the walk.
  Tap ↻ if the place is wrong.
- Choose errands, pace and **Avoid stairs**, then **Copy link** to share the
  same view.

## How it works

### Architecture

- A static site (Vite, React, TypeScript). There is no server and no account.
- A Web Worker loads the walking network and runs Dijkstra's algorithm from each
  address, with a 20 minute limit. One run takes a few milliseconds on a desktop.
- MapLibre draws the map from Overture's own PMTiles (base, transportation,
  buildings). The site serves its own San Francisco extracts of those tiles
  (about 75 MB, read in small byte ranges), so the map does not depend on
  Overture keeping an old release online. Map labels use publicly hosted fonts.
- Search is static too: address and place-name files are fetched as you type.
- The URL holds the addresses and settings. Your errand picks are also kept in
  the browser's local storage; a link's picks win.

### Data pipeline

`./pipeline/run.sh` runs these steps in order:

1. **fetch**: download the Overture extracts for a San Francisco bounding box.
2. **boundary**: take the mainland city and county polygon, buffered by 300 m.
3. **dem**: crop the USGS elevation tile to San Francisco
   (`data/raw/dem-sf.npz`). If the crop exists, it does nothing.
4. **graph**: build the walking network from road segments. Drop motorways and
   foot-denied stretches, mark stairs, keep the largest connected part, then
   give every street a slope-aware cost and climb in each direction.
5. **places**: map categories to errands, filter, remove duplicates, snap each
   place to the network.
6. **parks**: turn park, dog park and playground polygons into points of access
   along their edges.
7. **names** and **addresses**: build the search files.
8. **report**: write a data report and fail if a file is over its size budget.

### Hills

Walking minutes include slope, and they know the direction: uphill is slower than
downhill, and the walk back can differ.

- **Elevation source:** USGS 3D Elevation Program (3DEP), the seamless 1/3
  arc-second DEM (about 10 m grid, tile `n38w123`, NAVD88 metres). It is
  **public domain** (USGS asks for acknowledgement, which the site's footer and
  this README give). Our modification: cropped to San Francisco plus a 0.01°
  margin, sampled along streets. Source:
  `https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/n38w123/USGS_13_n38w123.tif`.
- **Sampling:** bilinear, at every graph node and about every 10 m along each
  street's real shape. Where Overture flags a stretch as a bridge or tunnel
  (`road_flags` `is_bridge` or `is_tunnel`, with its `between` range), the ground
  is the wrong surface, so those heights are interpolated between the stretch's
  ends.
- **Model:** Tobler's hiking function (Tobler 1993, "Three presentations on
  geographical analysis and modeling", NCGIA Technical Report 93-1),
  `v = 6 * exp(-3.5 * |S + 0.05|)` km/h for slope `S` (rise over run). We use it
  relative to flat ground, so flat keeps today's speeds exactly:
  `f(S) = v(0) / v(S) = exp(3.5 * (|S + 0.05| - 0.05))`, and the walking cost of a
  piece is its length times `f(S)`. So `f(0) = 1`; a gentle downhill of about 5%
  is a little faster (`f = 0.84`); a steep downhill is slower than flat; 10%
  uphill takes `f = 1.42` times as long.
- **Stored per half-edge** (so each direction has its own): the cost factor
  (u16, x1000) and the ascent in decimetres (u16). Routing divides the cost by
  the pace as before, so Relaxed, Typical and Brisk still work. Steps use the
  same model; Avoid stairs is unchanged.
- **Clamps and noise:** slopes are clamped to +/-50% (the factor tops out at
  5.75). The elevation profile is lightly smoothed (a 1-2-1 filter, ends kept so
  streets agree at their shared nodes), and rises under 0.5 m that are undone
  within the street are ignored, so DEM noise does not invent climb. Ascent is the
  sum of the rises along the walk, and the details card shows it ("↑ 45 m climb").
- Format: [docs/data-format.md](docs/data-format.md) (`graph.bin` is now `DSG2`).

### Asset sizes

Gzipped, from `npm run size`:

| Asset | Size | Budget |
|---|---|---|
| App JavaScript | 96 KB | 100 KB |
| All JavaScript, with MapLibre | 379 KB | 400 KB |
| Walking graph (with slope) | 2.6 MB | 3 MB |
| Street shapes | 1.3 MB | 3 MB |
| Places and parks | 0.23 MB | 0.7 MB |
| Place-name search (all files) | 1.0 MB | 1.5 MB |
| Address search (all files) | 1.5 MB | 6 MB |
| Largest address file | 42 KB | 150 KB |

Search files are fetched only as needed.

## Data

- **Source:** Overture Maps, release **2026-11-18.0**, fetched 2026-11-30.
- **Used:** places; addresses; transportation (segments and connectors);
  divisions (the city boundary); base `land_use` (parks and playgrounds); and the
  base, transportation and buildings PMTiles for the basemap.
- **Freshness:** Overture publishes a release every month. This site stays on its
  pinned release until it is changed and rebuilt. `./pipeline/run.sh --force`
  downloads and rebuilds everything with one command.
- **Retention:** Overture keeps only its two latest releases online (checked on
  2026-11-30: 2026-10-21.0 and 2026-11-18.0). So the raw Overture extracts, the
  built data and the SF tile extracts are kept as a snapshot attached to this
  repository's `data-2026-11-18.0-elev` release. CI deploys from that snapshot, so
  the live site keeps working after Overture drops this release. Running the
  workflow by hand with `rebuild` reruns the whole pipeline from the snapshot's
  raw extracts (`./pipeline/run.sh --force` downloads fresh ones instead). To
  move to a new release, search the repository for `2026-11-18.0` (pipeline, web
  source, scripts and tests), rebuild, and check the golden results again.

### Licenses and attribution

- Data: [Overture Maps Foundation](https://overturemaps.org/).
- Transportation, divisions, base and buildings are under the
  [ODbL](https://opendatacommons.org/licenses/odbl/). They include OpenStreetMap
  data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Places are mostly under
  [CDLA-Permissive-2.0](https://cdla.dev/permissive-2-0/). Some place sources use
  Apache-2.0 or CC0-1.0.
- Address licenses vary by source.
- Each source's required credit is listed in
  [Overture's attribution notes](https://docs.overturemaps.org/attribution/).
- Elevation: [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program)
  (public domain), cropped to San Francisco and sampled along streets.

## Limits (honest)

- **Hills come from a 10 m ground model.** The grid smooths short steep bits (a
  31% block reads as less), it is the ground, so bridges, tunnels and overpasses
  are interpolated, and building interiors, ramps and elevators are not modelled.
  Very short edges can show grade noise.
- **Pace is for flat ground.** The slope model slows or speeds each street from
  that pace; people who are fitter or slower on hills will differ.
- **No waits** at crossings or signals. Stairs are the only obstacle modeled.
- **One pace** at a time: 1.0, 1.3 or 1.6 m/s for the whole walk.
- **Avoid stairs is not an accessibility guarantee.** Curbs, slopes and surfaces
  are unknown.
- **No transit** and **no opening hours.**
- **Data age.** A shop that closed or opened after the release is wrong here.
- **San Francisco only.** Treasure Island is not covered.
- **Category noise.** Open data sometimes files a business under the wrong
  category. Some wrong places remain.
- **Name rules** try to remove that noise, and they also remove some real shops:
  - Back-office words (such as Management, Holdings, HQ, Office, Wholesale,
    Logistics) drop a shop-type errand's place.
  - A trailing LLC, Inc, Corp, Ltd, Co or Services drops it only if the name has
    no storefront word, such as Market, Pharmacy, Hardware or Laundry. Coffee,
    gym and bakery have no such words, so some real "… Co." shops are missing.
  - Liquor and smoke shops are not groceries unless the name says supermarket or
    grocery. Florists are not groceries.
  - Farmers markets count only as farmers markets. Dry cleaners are not
    laundromats.
- **Next nearest (↻)** is the escape hatch: it cycles through the three nearest.
  The choice is not saved in the shared link.
- **Unknown open status.** Places marked closed are removed. Places whose
  `operating_status` is empty are kept, since most are likely to be open.
- **Rounding.** Minutes are rounded to the nearest whole minute ("<1" under one).
  "Within 10 min" uses the same rounding, so it includes walks up to 10 min 29 s.
- **Parks** are reached at their edge, not at an entrance. Playgrounds and parks
  with no mapped polygon are missing.

## Trade-offs and cuts

- **Computed in the browser, not on a server.** Nothing to run or pay for. The
  first visit downloads several megabytes before times appear.
- **Own routing, not a routing service.** Stairs and pace are under control, and
  it needs no key. It knows nothing about turns or crossings.
- **Three addresses at most.** More does not fit a phone, and a shortlist is small.
- **Times, not a score.** There is no single number to hide behind, so you do the
  weighing.
- **Name rules instead of a model or hand review.** Simple, tested and easy to
  read, but blunt.
- **Cut:** transit, opening hours, other cities, accounts, listing sites
  and cross-street search.

## Run locally

Needs Python 3.13 and Node 24. The first run downloads the data.

```bash
./pipeline/run.sh          # data, from Overture (about a minute)
./pipeline/tiles.sh        # SF basemap tiles; needs go-pmtiles
cd web && npm ci && npm run dev
```

Or skip both scripts and unpack the snapshot from the `data-2026-11-18.0-elev`
release at the repository root:
`gh release download data-2026-11-18.0-elev -R aarondcarr/doorstep`, then
`tar -xzf doorstep-raw-2026-11-18.0-elev.tar.gz && tar -xzf doorstep-data-2026-11-18.0-elev.tar.gz`.

The raw snapshot holds the small elevation crop (`data/raw/dem-sf.npz`, 6.9 MB),
not the 223 MB USGS tile. Deleting the crop makes `./pipeline/run.sh` download the
tile once (to `data/raw/dem/`, ignored by git) and crop it again.

The same routing works in a terminal: `npx tsx scripts/cli.ts "402 43rd Ave"`
(from `web/`). Add `--to "<address or lat,lon>"` for the minutes and climb both
ways between two places, next to the flat-ground time.

## Tests

| Suite | Covers | Latest count |
|---|---|---|
| pytest | normalization, graph building and invariants, the slope model (Tobler factor, climb, bridges, DEM sampling, `DSG2` round trip, up/down asymmetry), place and name rules, split parks, asset budgets | 143 passed |
| Vitest | decoding, direction-aware routing and climb, snapping, search, URL state, golden queries and steep pairs on real data, components, worker, sub-path | 172 passed |
| Playwright | the main flows on desktop and phone sizes, the `/doorstep/` build, accessibility checks, screenshots | 52 passed |

```bash
(cd pipeline && .venv/bin/pytest -q)     # after ./pipeline/run.sh
cd web
npm run typecheck && npm run lint
npm test -- --run                        # needs the built data
npm run build && npm run size
npx playwright install chromium
npx playwright test                      # after npm run build
```

The CI workflow runs pytest, type checks, lint, Vitest and the size budgets, and
then deploys to GitHub Pages. **Playwright does not run in CI.** It runs on a
development machine and needs network access for the label fonts.

To build as published: `DOORSTEP_BASE=/doorstep/ npm run build`.

## Screenshots

![Comparing three addresses on a desktop](docs/screenshots/compare-1280.png)

![Comparing three addresses on a phone](docs/screenshots/compare-390.png)

## Built with AI assistance

An AI coding assistant wrote much of the code, tests and documentation here.

See also `docs/data-format.md` and `docs/golden.md`.
