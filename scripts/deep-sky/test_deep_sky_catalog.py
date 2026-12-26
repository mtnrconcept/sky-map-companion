from __future__ import annotations

from io import BytesIO
import json

from astropy.io import fits
from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image
import pytest

import deep_sky_catalog as catalog
from sky_worker.hips_geometry import hips_pixel_sky_coordinates


CELL = 4_394_464
RNG = np.random.default_rng(4)


def moc_file(cells: dict[int, list[int]]) -> bytes:
    uniq = [4 * 4**order + index for order, indexes in cells.items() for index in indexes]
    table = fits.BinTableHDU.from_columns(
        [fits.Column(name="UNIQ", format="1K", array=np.array(uniq, dtype=np.int64))]
    )
    table.header["ORDERING"] = "NUNIQ"
    output = BytesIO()
    fits.HDUList([fits.PrimaryHDU(), table]).writeto(output)
    return output.getvalue()


def star_tile(positions: np.ndarray, width: float, mask: np.ndarray | None = None) -> bytes:
    y, x = np.mgrid[0:512, 0:512]
    image = 20 + RNG.normal(0, 1.5, (512, 512))
    for column, row in positions:
        image += 180 * np.exp(-((x - column) ** 2 + (y - row) ** 2) / (2 * (width / 2.3548) ** 2))
    alpha = np.full((512, 512), 255) if mask is None else np.where(mask, 0, 255)
    pixels = np.stack([np.clip(image, 0, 255)] * 3 + [alpha], axis=-1).astype(np.uint8)
    output = BytesIO()
    Image.fromarray(pixels, "RGBA").save(output, format="PNG")
    return output.getvalue()


def test_coverage_is_read_at_any_order():
    moc = catalog.read_moc(moc_file({3: [5], 11: [4**8 * 9 + 1, 4**8 * 9 + 2]}))
    assert {order: list(cells) for order, cells in moc.items()} == {
        3: [5],
        11: [4**8 * 9 + 1, 4**8 * 9 + 2],
    }
    assert list(catalog.cells_at_order(moc, 3)) == [5, 9]
    assert list(catalog.cells_at_order(moc, 4)) == [20, 21, 22, 23, 36]


def test_only_cells_without_hole_are_filled():
    moc = {3: np.array([5]), 5: np.array([0, 1, 2, 3, 4, 5, 6])}
    assert list(catalog.filled_cells(moc, 4)) == [0, 20, 21, 22, 23]


def test_pictures_are_separated_and_compacted():
    grid = HEALPix(nside=1 << 10, order="nested")
    around = [CELL, *(int(cell) for cell in grid.neighbours([CELL])[:, 0])]
    far = CELL + 100_000
    groups = catalog.split_pictures(np.unique([*around, far]), 10)
    assert sorted(len(group) for group in groups) == [1, len(set(around))]
    assert catalog.compact_cells([8, 9, 10, 11, 40], 4) == {"3": [2], "4": [40]}
    assert catalog.compact_cells([], 4) == {}


def test_star_positions_follow_the_published_tile_orientation():
    expected = np.array([[100.0, 60.0], [400.0, 300.0], [220.0, 440.0]])
    tile = catalog.read_tile(lambda _url: star_tile(expected, 3), "https://sky", 10, CELL)
    assert tile is not None
    found = catalog.star_positions(tile, 10, CELL)
    ra, dec = hips_pixel_sky_coordinates(10, CELL, 512)
    for column, row in expected.astype(int):
        separation = np.hypot(
            (found[:, 0] - ra[row, column]) * np.cos(np.radians(dec[row, column])),
            found[:, 1] - dec[row, column],
        )
        assert separation.min() * 3600 < 0.1


def test_the_shared_offset_is_found_among_wrong_pairs():
    reference = np.column_stack([150 + RNG.uniform(0, 0.05, 40), 2 + RNG.uniform(0, 0.05, 40)])
    shifted = reference[:12] + np.array([0.6 / np.cos(np.radians(2)), -0.8]) / 3600
    clutter = np.column_stack([150 + RNG.uniform(0, 0.05, 60), 2 + RNG.uniform(0, 0.05, 60)])
    votes = catalog.OffsetVotes()
    votes.add(np.vstack([shifted, clutter]), reference)
    offset, stars = votes.result() or (None, 0)
    assert offset == pytest.approx(1.0, abs=0.05)
    assert stars >= 12


def test_chance_alone_never_proves_a_position():
    accepted = 0
    for _trial in range(30):
        votes = catalog.OffsetVotes()
        votes.add(
            np.column_stack([150 + RNG.uniform(0, 0.05, 40), 2 + RNG.uniform(0, 0.05, 40)]),
            np.column_stack([150 + RNG.uniform(0, 0.05, 40), 2 + RNG.uniform(0, 0.05, 40)]),
        )
        accepted += votes.result() is not None
    assert accepted <= 2


@pytest.mark.parametrize(
    ("offset", "size", "accepted", "reason"),
    [
        ((0.1, 9), 0.3, True, "verified"),
        ((0.1, 9), None, True, "verified"),
        ((0.9, 9), 0.3, False, "misplaced"),
        (None, 0.3, False, "position cannot be verified"),
        ((0.1, 9), 1.2, False, "not sharper than the background"),
    ],
)
def test_verdicts(offset, size, accepted, reason):
    verdict = catalog.judge(offset, size)
    assert (verdict.accepted, verdict.reason) == (accepted, reason)


class FakeSky:
    """A background and a picture showing the same stars, optionally shifted."""

    def __init__(self, shift_px: float, width: float = 3.0, gaia: bool = False) -> None:
        self.stars = RNG.uniform(40, 470, (25, 2))
        self.shift, self.width, self.gaia = shift_px, width, gaia

    def __call__(self, url: str) -> bytes | None:
        if url.startswith(catalog.GAIA_URL):
            if not self.gaia:
                return b"# no star\n"
            tile = catalog.read_tile(
                lambda _url: star_tile(self.stars + self.shift, 3), "x", 10, CELL
            )
            assert tile is not None
            rows = catalog.star_positions(tile, 10, CELL)
            return "\n".join(f"{ra:.7f}\t{dec:.7f}\t\t" for ra, dec in rows).encode()
        if "Pan-STARRS" in url:
            return star_tile(self.stars, 3)
        if url.endswith("Moc.fits"):
            return moc_file({10: [CELL]})
        if "Norder12" in url:
            return star_tile(RNG.uniform(40, 470, (25, 2)), self.width)
        return star_tile(self.stars + self.shift, 3)


def test_a_well_placed_sharp_picture_is_accepted():
    verdict = catalog.verify(FakeSky(0), "https://pictures", np.array([CELL]))
    assert verdict.accepted
    assert verdict.offset_arcsec == pytest.approx(0, abs=0.05)
    assert verdict.star_size_arcsec == pytest.approx(0.3, abs=0.06)


def test_a_shifted_or_blurred_picture_is_refused():
    # 2 pixels of 0.4 arcsec on both axes.
    shifted = catalog.verify(FakeSky(2), "https://pictures", np.array([CELL]))
    assert shifted.reason == "misplaced"
    assert shifted.offset_arcsec == pytest.approx(1.14, abs=0.1)
    blurred = catalog.verify(FakeSky(0, width=12), "https://pictures", np.array([CELL]))
    assert blurred.reason == "not sharper than the background"


def test_gaia_wins_over_a_misplaced_background():
    verdict = catalog.verify(FakeSky(2, gaia=True), "https://pictures", np.array([CELL]))
    assert verdict.accepted


def test_targets_are_the_middle_of_the_picture_not_of_its_cell():
    corner = [CELL * 16 + child for child in (0, 1, 2)]
    sky = FakeSky(0)
    result = catalog.check_survey(
        lambda url: moc_file({12: corner}) if url.endswith("Moc.fits") else sky(url),
        catalog.DeepSurvey("s", "A/s", "https://pictures", True),
    )
    ra, dec = result["targets"][0]
    grid = HEALPix(nside=1 << 12, order="nested")
    assert int(grid.lonlat_to_healpix(ra * u.deg, dec * u.deg)) in corner


def test_an_outage_refuses_the_picture_without_stopping_the_search():
    def outage(url):
        if url.endswith("Moc.fits"):
            return moc_file({10: [CELL]})
        raise catalog.SourceUnavailable(url)

    result = catalog.check_survey(outage, catalog.DeepSurvey("s", "A/s", "https://down", True))
    assert (result["checked"], result["accepted"], result["coverage"]) == (1, 0, {})


def test_the_coverage_file_keeps_unchecked_surveys(tmp_path, monkeypatch):
    survey = catalog.DeepSurvey("first", "A/first", "https://pictures", True)
    other = catalog.DeepSurvey("second", "A/second", "https://others", True)
    monkeypatch.setattr(catalog, "DEEP_SURVEYS", (survey, other))
    monkeypatch.setattr(catalog, "Downloader", lambda _cache: FakeSky(0))
    output = tmp_path / "deep-sky.json"
    output.write_text(json.dumps({"surveys": [{"slot": "second", "accepted": 3}]}))
    catalog.main(["verify", "--output", str(output), "--slot", "first"])
    first, second = json.loads(output.read_text())["surveys"]
    assert (first["accepted"], first["checked"], first["coverage"]) == (1, 1, {"10": [CELL]})
    assert len(first["targets"]) == 1
    assert second == {"slot": "second", "accepted": 3}


def test_downloads_are_cached_and_missing_tiles_are_not_errors(tmp_path, monkeypatch):
    calls = []

    def download(_self, url):
        calls.append(url)
        return None if "missing" in url else b"content"

    monkeypatch.setattr(catalog.Downloader, "_download", download)
    fetch = catalog.Downloader(tmp_path)
    assert [fetch("a"), fetch("a"), fetch("missing"), fetch("missing")] == [
        b"content",
        b"content",
        None,
        None,
    ]
    assert calls == ["a", "missing"]
