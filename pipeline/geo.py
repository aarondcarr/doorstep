"""GeoParquet reading and small shapely helpers."""

from __future__ import annotations

import math

import pyarrow.parquet as pq
import shapely
from shapely.geometry import mapping, shape
from shapely.ops import transform
from shapely.prepared import prep

from common import EARTH_RADIUS_M, OUT_DIR, RAW_DIR, read_json

METERS_PER_DEG_LAT = math.radians(1) * EARTH_RADIUS_M
METERS_PER_DEG_LON = METERS_PER_DEG_LAT * math.cos(math.radians(37.76))


def rows(kind: str, columns: list[str]):
    """Yield rows of data/raw/<kind>.parquet as dicts, geometry parsed from WKB."""
    parquet = pq.ParquetFile(RAW_DIR / f"{kind}.parquet")
    available = set(parquet.schema_arrow.names)
    missing = [c for c in columns if c not in available]
    if missing:
        raise SystemExit(f"{kind}.parquet is missing columns: {missing}")
    for batch in parquet.iter_batches(batch_size=20_000, columns=columns):
        for row in batch.to_pylist():
            if "geometry" in row:
                row["geometry"] = shapely.from_wkb(row["geometry"])
            yield row


def to_meters(geometry):
    return transform(lambda x, y, z=None: (x * METERS_PER_DEG_LON, y * METERS_PER_DEG_LAT), geometry)


def to_degrees(geometry):
    return transform(lambda x, y, z=None: (x / METERS_PER_DEG_LON, y / METERS_PER_DEG_LAT), geometry)


def load_boundary():
    """The buffered boundary written by boundary.py, prepared for point tests."""
    return prep(shape(read_json(OUT_DIR / "meta.json")["boundary"]))


def geojson(geometry) -> dict:
    return mapping(geometry)


def name_of(row: dict) -> str | None:
    return (row.get("names") or {}).get("primary")


def datasets(row: dict) -> list[str]:
    return sorted({s["dataset"] for s in row.get("sources") or [] if s.get("dataset")})
