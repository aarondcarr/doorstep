# Golden queries

Real CLI output from Overture release 2026-11-18.0 (default errands, 1.3 m/s,
stairs allowed, **times include hills**; the flat-ground numbers are in the
"Hills" section below). The same names and minutes are frozen in
`web/tests/golden.test.ts`.

```bash
./pipeline/run.sh
cd web
npx tsx scripts/cli.ts "<query>"
```

Each cell is `nearest place · minutes · count within 10 min`. `<1` means under a
minute. "Within 10 min" uses the same rounding as the minutes: a walk that
prints as 10 (up to 10 min 29 s) counts.

| Errand | `402 43rd Ave` | `2000 Fillmore St` | `1 Dr Carlton B Goodlett Pl` | `3420 20th St` | `Ferry Building` |
|---|---|---|---|---|---|
| Resolved as | address, 43rd Avenue | address, Fillmore Street | address, Dr. Carlton B. Goodlett Place | address, 20th Street | place name, Herb Caen Way |
| grocery | Oceanview Market & Deli · 7 · 1 | Nijiya Market · 6 · 7 | Sf Organica · 7 · 8 | Mission Food Center · 3 · 12 | Village Market · <1 · 10 |
| pharmacy | Walgreens Pharmacy · 3 · 1 | Walgreens Pharmacy · 2 · 5 | Walgreens · 6 · 3 | Farmacia Remedios · 3 · 5 | Walgreens · 7 · 3 |
| coffee | La Promenade Café · 13 · 0 | The Grove · <1 · 24 | Bi-Rite Cafe · 3 · 50 | Rodger's Coffee & Tea · 3 · 24 | Tsar Nicoulai Caviar Cafe · <1 · 70 |
| park | Lincoln Park · 4 · 2 | Cottage Row Mini Park · 4 · 7 | Civic Center Plaza · <1 · 8 | Alioto Mini Park · <1 · 5 | Embarcadero Plaza · 1 · 8 |
| laundromat | Sparkle Laundry Services · 8 · 1 | WashClub Bay Area · 8 · 4 | Eighth Street Laundry · 9 · 2 | Fiesta Laundromat · <1 · 5 | none within 20 min |
| gym | Jazzercise - Outer Richmond · 13 · 0 | Pacific Heights Health Club · 1 · 4 | Argenta Gym · 5 · 12 | Folk 20th Street · 3 · 9 | Wheel House - Soma · 5 · 12 |

## Name rules

| Rule | Detail |
|---|---|
| Back-office words always drop (retail errands) | Management, Holdings, Headquarters, HQ, Corporate, Office(s), Logistics, Wholesale, Distribut…, Consulting, Solutions |
| Trailing LLC, LLP, Inc, Corp, Corporation, Ltd, Co, Services drop | only when the name has no storefront word for its errand. Grocery: supermarket, market, grocer…, produce, deli, mart, bodega, foods. Pharmacy: pharmac…, drug(s), drugstore, apothecary. Hardware: hardware, lumber, supply. Laundromat: laundr…, wash…, coin. Coffee, gym and bakery have none |
| Liquor, smoke, vape, tobacco, cigar names are not groceries | unless the name says supermarket or grocer… |
| Florists and flower shops are not groceries | |
| Farmers markets | count only as farmers markets |
| Dry cleaners are not laundromats | unless the name also says laundromat, coin, self service, or "wash and dry/fold" (but not "wash and dry cleaners") |

`./pipeline/run.sh` writes every removed name to
`data/raw/work/excluded-names.json`.

The rules are still blunt. "Co" removes real coffee and bakery names ("Martha
and Bros Coffee Co", "Réveille Coffee Co.", "Black Jet Baking Co.") and
grocers whose names have no storefront word ("Wing Lung Co", "Wo Chong Co.").
"Wholesale" removes "R & H Wholesale Supply".

### Golden results the rules have changed

| Origin, errand | Without name rules | Now | Why |
|---|---|---|---|
| 3420 20th St, grocery | Bi-rite Management Services, Llc. · 3 | Mission Food Center · 3 | back-office name |
| 2000 Fillmore St, grocery | Friends Liquor · 3 | Nijiya Market · 6 | liquor store |
| 1 Dr Carlton B Goodlett Pl, grocery | Farmers Market At Civic Center · 6 | Sf Organica · 7 | farmers market |
| Ferry Building, laundromat | Davis Cleaners · 9 | none within 20 min (was Self-Service Laundromat · 19 on flat ground) | dry cleaner; then hills |

## Park searches

| Query | Before | After |
|---|---|---|
| Dolores Park | a point at latitude 37.718, then one in the Tenderloin | Mission Dolores Park polygon, near 37.760 |
| Golden Gate Park | a point at 37.8015, north of the park | Golden Gate Park polygon, inside the park |

Searching a large park starts the walk at a point inside it, so "park" can read
several minutes away (8 min for Golden Gate Park): distances to parks are
measured to streets along their edges.

## Avoid stairs: 224 Filbert St

Beside the Filbert Steps on Telegraph Hill. Found with
`npx tsx scripts/find-stairs.ts`, which compares both settings for every address
on streets near known stairways.

| Errand | Stairs allowed | Avoiding stairs |
|---|---|---|
| grocery | RJ's Market · 3 | The Nature Stop · 9 |
| pharmacy | Kee Cheung Company · 12 | Kee Cheung Company · 12 |
| coffee | Court Cafe · 5 | Peet's Coffee · 6 |
| park | Levi's Plaza · 3 | Pioneer Park · 3 |
| laundromat | Coin-Op Wash & Dry · 4 | Coin-Op Wash & Dry · 3 |
| gym | Bay Club San Francisco · 3 | Tribe Fitness, Yoga & Coaching · 10 |

Avoiding stairs also moves the start from Napier Lane to Filbert Street (the
nearest street that is not part of a stairway), which is why the laundromat can
come out a minute shorter.

## Plausibility

The place coordinates and categories are Overture's; nothing here was checked on
the ground or against another map.

- **402 43rd Ave:** plausible for the quiet north-west corner of the city:
  Lincoln Park and a pharmacy are close, coffee and gym are far. "Sparkle
  Laundry Services" has not been checked to be self-service.
- **2000 Fillmore St:** a shopping street, so coffee and pharmacy at 2 min or less
  fit.
- **1 Dr Carlton B Goodlett Pl:** City Hall; Civic Center Plaza is across the
  street. "Sf Organica" has not been checked to be a full grocery.
- **3420 20th St:** Mission District, everything within 4 min.
- **Ferry Building:** shops inside the building at under a minute; pharmacy and
  laundry are inland. A 19 min laundromat is what is left once dry cleaners go.

## Pace

`402 43rd Ave --avoid-stairs --pace=relaxed` (1.0 m/s) gives grocery 9, pharmacy
4, coffee 17, park 5, laundromat 10, gym 18: the same places, each about 1.3
times longer, as the slower pace predicts.

## Hills

Walking minutes now use Tobler's hiking function on a 10 m elevation model (see
the README). Changes to the table above, flat ground → with hills:

| Origin, errand | Flat ground | With hills |
|---|---|---|
| 402 43rd Ave, coffee | The Butterfly Joint · 13 | La Promenade Café · 13 |
| 402 43rd Ave, gym | Jazzercise - Outer Richmond · 14 | · 13 (a downhill) |
| 2000 Fillmore St, laundromat | Washmeister · 8 | WashClub Bay Area · 8 |
| 2000 Fillmore St, gym | Pacific Heights Health Club · 2 | · 1 |
| 1 Dr Carlton B Goodlett Pl, laundromat | Rainbow Coin Laundromat · 10 | Eighth Street Laundry · 9 |
| 3420 20th St, gym | Folk 20th Street · 4 | · 3 |
| Ferry Building, laundromat | Self-Service Laundromat · 19 | none within 20 min |
| 224 Filbert St, gym (stairs allowed) | Bay Club San Francisco · 3 | · 5 |
| 224 Filbert St, gym (avoiding stairs) | Tribe Fitness, Yoga & Coaching · 10 | Casa Fugazi · 12 |

Steep pairs, seconds at 1.3 m/s, `npx tsx scripts/cli.ts "<lat,lon>" --to "<lat,lon>"`.
The flat column is the old model and is the same both ways; frozen in
`web/tests/golden.test.ts`.

| Pair (A → B) | Flat | A → B | B → A | Climb A → B | Climb B → A |
|---|---|---|---|---|---|
| Filbert St, Hyde (37.800139,-122.419257) → Leavenworth (37.800347,-122.417609) | 113 | 153 (downhill) | 213 (uphill) | 0 m | 23 m |
| 22nd St, Church (37.754901,-122.427756) → Vicksburg (37.754832,-122.428849) | 74 | 185 (uphill) | 131 (downhill) | 24 m | 0 m |
| Twin Peaks Blvd, Burnett (37.756504,-122.446948) → Clarendon (37.759044,-122.448503) | 250 | 234 (downhill) | 330 (uphill) | 0 m | 26 m |

A steep downhill (Filbert, 31%) is still slower than flat: Tobler is fastest at
about -5%.
