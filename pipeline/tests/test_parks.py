"""Which park polygons are parts of one park. Needs no downloaded data."""

from shapely.geometry import box

from parks import group_split_parks


def park(id, name, errand="park"):
    return {"id": id, "name": name, "errand": errand}


def test_split_polygons_share_one_polygon_id():
    # Three parts in a row, 40 m apart: joined through the middle one.
    parks = [park("c", "Mission Creek Park"), park("a", "Mission Creek Park"), park("b", "Mission Creek Park")]
    shapes = [box(0, 0, 50, 50), box(90, 0, 140, 50), box(180, 0, 230, 50)]
    assert group_split_parks(parks, shapes) == 1
    assert [p["group"] for p in parks] == ["a", "a", "a"]


def test_unnamed_parks_stay_distinct():
    parks = [park("a", "Park"), park("b", "Park"), park("c", "Playground", "playground"), park("d", "Playground", "playground")]
    shapes = [box(0, 0, 10, 10), box(12, 0, 22, 10), box(0, 20, 10, 30), box(12, 20, 22, 30)]
    assert group_split_parks(parks, shapes) == 0
    assert not any("group" in p for p in parks)


def test_same_name_far_apart_or_another_kind_is_another_park():
    parks = [park("a", "Lincoln Park"), park("b", "Lincoln Park"), park("c", "Lincoln Park", "playground")]
    shapes = [box(0, 0, 10, 10), box(500, 0, 510, 10), box(12, 0, 22, 10)]
    assert group_split_parks(parks, shapes) == 0
    assert not any("group" in p for p in parks)
