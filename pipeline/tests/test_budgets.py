"""Budget enforcement itself, on temporary files."""

import os

from report import check_budgets


def test_oversize_and_missing_assets_fail(tmp_path):
    (tmp_path / "parks.json").write_bytes(os.urandom(400_000))  # incompressible
    (tmp_path / "places.json").write_text("{}")
    results = {b["label"]: b for b in check_budgets(tmp_path)}
    assert not results["parks.json"]["ok"]
    assert results["places.json"]["ok"]
    assert results["graph.bin"]["missing"] and not results["graph.bin"]["ok"]
