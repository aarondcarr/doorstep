"""Crop the USGS 3DEP elevation tile to San Francisco: data/raw/dem-sf.npz.

The crop is part of the raw snapshot; the 223 MB tile is not. Once the crop
exists this stage does nothing, so CI never needs the tile.
"""

from __future__ import annotations

import datetime
import math
import shutil
import urllib.request
from pathlib import Path

import numpy as np

from common import BBOX, RAW_DIR, write_stats

SOURCE_URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/n38w123/USGS_13_n38w123.tif"
TILE = RAW_DIR / "dem" / "USGS_13_n38w123.tif"
CROP = RAW_DIR / "dem-sf.npz"
MARGIN_DEG = 0.01
NODATA = -999999.0


def download(url: str, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(".partial")
    print(f"downloading {url}")
    with urllib.request.urlopen(url, timeout=120) as response, partial.open("wb") as out:
        shutil.copyfileobj(response, out, 1 << 20)
        expected = response.headers.get("Content-Length")
    if expected and partial.stat().st_size != int(expected):
        raise SystemExit(f"incomplete download: {partial.stat().st_size} of {expected} bytes")
    partial.replace(target)


def read_tile(path: Path):
    """(heights, west, north, pixel size); west and north are the outer edges."""
    import tifffile  # only this stage needs it, and only without a crop

    with tifffile.TiffFile(path) as tif:
        page = tif.pages[0]
        scale = page.tags["ModelPixelScaleTag"].value
        tie = page.tags["ModelTiepointTag"].value
        keys = tif.geotiff_metadata or {}
        heights = page.asarray()
    if not math.isclose(scale[0], scale[1], rel_tol=1e-6) or tie[0] or tie[1]:
        raise SystemExit("unexpected GeoTIFF layout: need square pixels tied at the corner")
    pixel = float(scale[0])
    west, north = float(tie[3]), float(tie[4])
    if int(keys.get("GTRasterTypeGeoKey", 1)) == 2:  # PixelIsPoint
        west, north = west - pixel / 2, north + pixel / 2
    return heights, west, north, pixel


def crop(heights, west: float, north: float, pixel: float, bbox, margin: float = MARGIN_DEG):
    """Whole pixels covering bbox plus margin, with nodata as NaN."""
    min_lon, min_lat, max_lon, max_lat = bbox
    left = math.floor((min_lon - margin - west) / pixel)
    right = math.ceil((max_lon + margin - west) / pixel)
    top = math.floor((north - max_lat - margin) / pixel)
    bottom = math.ceil((north - min_lat + margin) / pixel)
    if left < 0 or top < 0 or right > heights.shape[1] or bottom > heights.shape[0]:
        raise SystemExit("the tile does not cover the bounding box")
    part = np.array(heights[top:bottom, left:right], dtype=np.float32)
    part[part <= NODATA + 1] = np.nan
    return part, west + left * pixel, north - top * pixel


def bilinear(heights, west: float, north: float, pixel: float, lons, lats):
    """Heights at points, interpolated between pixel centres; NaN outside."""
    x = (np.asarray(lons, dtype=np.float64) - west) / pixel - 0.5
    y = (north - np.asarray(lats, dtype=np.float64)) / pixel - 0.5
    rows, cols = heights.shape
    inside = (x >= 0) & (y >= 0) & (x <= cols - 1) & (y <= rows - 1)
    col = np.clip(np.floor(x).astype(np.int64), 0, cols - 2)
    row = np.clip(np.floor(y).astype(np.int64), 0, rows - 2)
    tx, ty = x - col, y - row
    upper = heights[row, col] * (1 - tx) + heights[row, col + 1] * tx
    lower = heights[row + 1, col] * (1 - tx) + heights[row + 1, col + 1] * tx
    return np.where(inside, upper * (1 - ty) + lower * ty, np.nan)


def load_sampler(path: Path = CROP):
    """A function from [(lon, lat), ...] to elevations, as grade.py expects."""
    with np.load(path) as data:
        heights = data["elevation"].astype(np.float64)
        west, north, pixel = float(data["west"]), float(data["north"]), float(data["pixel"])

    def sample(points):
        xy = np.asarray(points, dtype=np.float64)
        return bilinear(heights, west, north, pixel, xy[:, 0], xy[:, 1]).tolist()

    return sample


def main() -> None:
    if CROP.exists():
        write_stats("dem", {"crop": CROP.name, "built": False})
        return
    if not TILE.exists():
        download(SOURCE_URL, TILE)
    heights, west, north, pixel = read_tile(TILE)
    part, west, north = crop(heights, west, north, pixel, BBOX)
    partial = CROP.with_name("dem-sf.partial.npz")
    np.savez_compressed(
        partial,
        elevation=part,
        west=west,
        north=north,
        pixel=pixel,
        source=SOURCE_URL,
        date=datetime.date.fromtimestamp(TILE.stat().st_mtime).isoformat(),
    )
    partial.replace(CROP)
    write_stats(
        "dem",
        {
            "crop": CROP.name,
            "built": True,
            "shape": list(part.shape),
            "nodataPixels": int(np.isnan(part).sum()),
        },
    )


if __name__ == "__main__":
    main()
