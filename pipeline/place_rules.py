"""Which places count as errands, and how they are filtered. Standard library only."""

from __future__ import annotations

import math
import re

from common import haversine_m, normalize_name

# errand key -> Overture taxonomy.primary values
ERRANDS: dict[str, list[str]] = {
    "grocery": ["grocery_store"],
    "pharmacy": ["pharmacy", "drugstore"],
    "coffee": ["coffee_shop", "cafe"],
    "park": ["park"],
    "laundromat": ["laundromat"],
    "gym": ["gym"],
    "elementary_school": ["elementary_school"],
    "preschool": ["preschool"],
    "playground": ["playground"],
    "dog_park": ["dog_park"],
    "library": ["library"],
    "post_office": ["post_office"],
    "hardware": ["hardware_store"],
    "vet": ["veterinarian"],
    "bakery": ["bakery"],
    "farmers_market": ["farmers_market"],
    "urgent_care": ["urgent_care_clinic"],
}
CATEGORY_TO_ERRAND = {category: key for key, values in ERRANDS.items() for category in values}

CLOSED = {"permanently_closed", "temporarily_closed"}
MIN_CONFIDENCE = 0.5
DEDUPE_M = 30
MAX_SNAP_M = 150

# Name rules for categories that are noisy in the source data. All patterns run
# on normalize_name(): upper case, no punctuation or accents.
RETAIL_ERRANDS = {"grocery", "pharmacy", "coffee", "laundromat", "gym", "hardware", "bakery"}
# A back-office name is an office, not a shop front, whatever else it says.
BACK_OFFICE = re.compile(
    r"\b(MANAGEMENT|HOLDINGS|HEADQUARTERS|HQ|CORPORATE|OFFICES?|LOGISTICS|WHOLESALE|DISTRIBUT\w*"
    r"|CONSULTING|SOLUTIONS)\b"
)
# A trailing legal suffix is only a hint: many shops are listed by their legal
# name ("PW Supermarkets, Inc."). It drops a place only when the name has no
# storefront word for its errand. Errands without such words always drop.
LEGAL_SUFFIX = re.compile(r"\b(LLC|LLP|INC|INCORPORATED|CORP|CORPORATION|LTD|CO|SERVICES)$")
STOREFRONT = {
    "grocery": re.compile(r"\b(SUPERMARKETS?|MARKETS?|GROCER\w*|PRODUCE|DELI|MART|BODEGA|FOODS)\b"),
    "pharmacy": re.compile(r"\b(PHARMAC\w*|DRUGS?|DRUGSTORE|APOTHECARY)\b"),
    "hardware": re.compile(r"\b(HARDWARE|LUMBER|SUPPLY)\b"),
    # WASH is anchored at the start of a word: "WashGoods", not "Carwash".
    "laundromat": re.compile(r"\b(LAUNDR\w*|WASH\w*|COIN)\b"),
}
NOT_A_GROCERY = re.compile(r"\b(LIQUORS?|SMOKES?|VAPES?|VAPOR|TOBACCO|CIGARS?)\b")
# A supermarket that also sells liquor is still a supermarket.
FULL_GROCERY = re.compile(r"\b(SUPERMARKETS?|GROCER\w*)\b")
FLORIST = re.compile(r"\b(FLORISTS?|FLOWERS?)\b")
FLORIST_CHINESE = "花店"  # normalize_name() keeps Latin letters only
FARMERS_MARKET = re.compile(r"\bFARMERS? (MARKET|MKT)\b")
DRY_CLEANER = re.compile(r"\b(DRY ?CLEAN\w*|CLEANERS?|CLEANING)\b")
# Words that show machines for the customer despite a dry-cleaner word. "Wash"
# counts only as "wash and dry/fold" that does not run on into "dry cleaners".
SELF_SERVICE = re.compile(
    r"LAUNDROMAT|LAUNDRYMAT|LAUNDERETTE|LAUNDRETTE|LAUNDERLAND|\bCOIN\b|\bSELF SERVICE\b"
    r"|\bWASH AND (FOLD\b|DRY\b(?! CLEAN))"
)


def errand_for(category: str | None, name: str | None) -> str | None:
    """The errand a place serves. A part-week farmers market is not a grocery."""
    errand = CATEGORY_TO_ERRAND.get(category)
    if errand == "grocery" and FARMERS_MARKET.search(normalize_name(name or "")):
        return "farmers_market"
    return errand


def name_exclusion(errand: str | None, name: str) -> str | None:
    """Why a place's name says it does not serve the errand, or None."""
    normalized = normalize_name(name)
    if errand in RETAIL_ERRANDS:
        if BACK_OFFICE.search(normalized):
            return "corporateName"
        storefront = STOREFRONT.get(errand)
        if LEGAL_SUFFIX.search(normalized) and not (storefront and storefront.search(normalized)):
            return "corporateName"
    if errand == "grocery":
        if NOT_A_GROCERY.search(normalized) and not FULL_GROCERY.search(normalized):
            return "liquorOrSmokeShop"
        if FLORIST.search(normalized) or FLORIST_CHINESE in name:
            return "florist"
    if errand == "laundromat" and DRY_CLEANER.search(normalized) and not SELF_SERVICE.search(normalized):
        return "dryCleaner"
    return None


def drop_reason(place: dict, inside_boundary: bool) -> str | None:
    """Why a candidate errand place is rejected, or None to keep it."""
    if place["operating_status"] in CLOSED:
        return place["operating_status"]
    if (place["confidence"] or 0) < MIN_CONFIDENCE:
        return "lowConfidence"
    if not place["name"]:
        return "unnamed"
    if not inside_boundary:
        return "outsideBoundary"
    return name_exclusion(place.get("errand"), place["name"])


def dedupe(places: list[dict], radius_m: float = DEDUPE_M) -> list[dict]:
    """Drop same-named places within radius_m of a more confident one.

    Deduped per errand, so one business can still serve two errands.
    """
    kept: list[dict] = []
    seen: dict[tuple[str, str], list[dict]] = {}
    for place in sorted(places, key=lambda p: (-p["confidence"], p["id"])):
        group = seen.setdefault((place["errand"], normalize_name(place["name"])), [])
        if any(haversine_m(place["lon"], place["lat"], o["lon"], o["lat"]) <= radius_m for o in group):
            continue
        group.append(place)
        kept.append(place)
    return kept


class NodeGrid:
    """Nearest-node lookup over graph node coordinates."""

    CELL = 0.002  # degrees, roughly 200 m

    def __init__(self, lons: list[float], lats: list[float]):
        self.lons, self.lats = lons, lats
        self.cells: dict[tuple[int, int], list[int]] = {}
        for i, (lon, lat) in enumerate(zip(lons, lats)):
            self.cells.setdefault(self._cell(lon, lat), []).append(i)

    def _cell(self, lon: float, lat: float) -> tuple[int, int]:
        return (math.floor(lon / self.CELL), math.floor(lat / self.CELL))

    def nearest(self, lon: float, lat: float, max_rings: int = 20) -> tuple[int, float] | None:
        cx, cy = self._cell(lon, lat)
        # Smallest width of one cell in meters (the east-west direction).
        cell_m = self.CELL * 111_000 * math.cos(math.radians(lat))
        best: tuple[float, int] | None = None
        for ring in range(max_rings + 1):
            for x in range(cx - ring, cx + ring + 1):
                for y in range(cy - ring, cy + ring + 1):
                    if max(abs(x - cx), abs(y - cy)) != ring:
                        continue
                    for i in self.cells.get((x, y), []):
                        distance = haversine_m(lon, lat, self.lons[i], self.lats[i])
                        if best is None or distance < best[0]:
                            best = (distance, i)
            if best and best[0] <= ring * cell_m:
                break
        return (best[1], best[0]) if best else None
