from make_web_fixture import FIXTURE_DIR, write


def test_committed_web_fixture_matches_the_encoder(tmp_path):
    write(tmp_path)
    fresh = {p.relative_to(tmp_path): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    committed = {p.relative_to(FIXTURE_DIR): p.read_bytes() for p in FIXTURE_DIR.rglob("*") if p.is_file()}
    assert fresh == committed
