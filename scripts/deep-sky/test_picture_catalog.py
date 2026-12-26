from __future__ import annotations

from dataclasses import replace
from io import BytesIO
import math
from urllib.parse import parse_qs, urlsplit

import numpy as np
from PIL import Image
import pytest

import picture_catalog as catalog


RIGHTS = "Creative Commons Attribution 4.0 International License"


def record(**changes) -> dict:
    spatial = {
        "ReferenceValue": [150.0, 2.0],
        "ReferenceDimension": [2000.0, 1500.0],
        "ReferencePixel": [1000.5, 750.5],
        "Scale": [-1.4e-05, 1.4e-05],
        "Rotation": 30.0,
        **changes.pop("spatial", {}),
    }
    item = {
        "ID": "heic0001a",
        "Title": "A spiral galaxy",
        "Credit": "<p>NASA,\n ESA</p>",
        "Rights": RIGHTS,
        "PublicationDate": "2015-01-05T00:00:00Z",
        "Assets": [
            {
                "Resources": [{"ResourceType": "Large", "Dimensions": [4000, 3000]}],
                "ObservationData": {"Facility": ["Hubble Space Telescope"], "Spatial": spatial},
            }
        ],
    }
    item.update(changes)
    return item


def photo(**changes) -> catalog.Photo:
    found = catalog.read_photo("esahubble", record(**changes))
    assert found is not None
    return found


def test_the_plane_and_the_sky_are_inverse() -> None:
    plane = np.array([[0.3, -0.2], [-0.5, 0.4], [0.0, 0.0]])
    for ra, dec in ((10.0, 60.0), (359.99, -5.0), (120.0, -89.0)):
        lon, lat = catalog.to_sky(plane, ra, dec)
        assert np.allclose(catalog.to_plane(lon, lat, ra, dec), plane, atol=1e-10)


def test_the_paragraphs_of_a_credit_are_not_glued() -> None:
    credit = "<p>NASA &amp; ESA, P.\n Sell ( Leiden)Acknowledgement: L. ShatzImage processing: A. Bo</p>"
    assert catalog.plain_text(credit) == (
        "NASA & ESA, P. Sell (Leiden). Acknowledgement: L. Shatz. Image processing: A. Bo"
    )


def test_the_published_position_is_read_at_the_size_of_the_original() -> None:
    item = photo()
    assert item.size == (4000, 3000)
    assert item.credit == "NASA, ESA"
    # The reference was given for a picture half as large.
    assert item.scale_arcsec == pytest.approx(1.4e-05 * 3600 / 2)
    lon, lat = item.published_sky([[2000, 1500]])
    assert (lon[0], lat[0]) == (pytest.approx(150.0), pytest.approx(2.0))
    # Rotated by 30 degrees: the top of the picture leans to the east.
    lon, lat = item.published_sky([[2000, 2500]])
    assert lon[0] < 150 and lat[0] > 2


@pytest.mark.parametrize(
    "changes",
    [
        {"Title": "A spiral galaxy (annotated)"},
        {"Title": "Comet ISON"},
        {"Title": "Jupiter and its rings"},
        {"Rights": "All rights reserved"},
        {"spatial": {"Scale": [-0.001, 0.001]}},
        {"spatial": {"Scale": None}},
    ],
)
def test_unsuitable_pictures_are_left_out(changes) -> None:
    assert catalog.read_photo("esahubble", record(**changes)) is None


@pytest.mark.parametrize(
    "title",
    ["The Ghost of Jupiter nebula", "Cometary globules in Carina", "A galaxy in transition",
     "A poster-size image of the barred spiral galaxy NGC 1300"],
)
def test_ordinary_titles_are_not_mistaken_for_drawings(title) -> None:
    assert catalog.read_photo("esahubble", record(Title=title)) is not None


def test_crops_of_a_finer_picture_are_dropped() -> None:
    whole = photo()
    crop = photo(
        ID="heic0001b",
        Assets=[
            {
                "Resources": [{"ResourceType": "Large", "Dimensions": [1200, 1000]}],
                "ObservationData": {
                    "Spatial": {"ReferenceValue": [150.0, 2.0], "Scale": [-7e-06, 7e-06]}
                },
            }
        ],
    )
    elsewhere = photo(ID="heic0001c", spatial={"ReferenceValue": [151.0, 2.0]})
    kept = catalog.without_duplicates([crop, whole, elsewhere])
    assert {item.id for item in kept} == {"heic0001a", "heic0001c"}


def test_a_refused_picture_does_not_hide_the_one_below() -> None:
    whole = photo(ID="heic0001a")
    copy = photo(ID="heic0001b")
    # The same field, three times coarser.
    copy = replace(
        copy,
        size=tuple(side // 3 for side in copy.size),
        pixel=tuple(place / 3 for place in copy.pixel),
        matrix=tuple(tuple(3 * step for step in row) for row in copy.matrix),
    )
    placement = catalog.Placement(150.0, 2.0, 0.02, [0.5, 1, 0], [0.5, 0, 1], 30, 0.05, 0.1, "")

    def placed(refused: set[str]) -> tuple[list[str], list[str]]:
        asked: list[str] = []

        def locate(photos):
            for item in photos:
                asked.append(item.id)
                bad = item.id in refused
                yield catalog.Placed(item, placement=None if bad else placement)

        found = catalog.place_all([copy, whole], locate)
        return asked, [item.photo.id for item in found if item.placement is not None]

    assert placed(set()) == (["heic0001a"], ["heic0001a"])
    assert placed({"heic0001a"}) == (["heic0001a", "heic0001b"], ["heic0001b"])
    assert placed({"heic0001a", "heic0001b"})[1] == []


def star_field(
    item: catalog.Photo, count: int, seed: int, *, shift=(0.0, 0.0), turn=0.0, bend=0.0
) -> tuple[np.ndarray, catalog.Reference, np.ndarray]:
    """Stars of a picture whose published position is wrong, and their true places."""
    generator = np.random.default_rng(seed)
    pixels = generator.uniform(0.02, 0.98, (count, 2)) * item.size
    plane = item.published_plane(pixels) * 3600
    angle = math.radians(turn)
    rotation = np.array([[math.cos(angle), math.sin(angle)], [-math.sin(angle), math.cos(angle)]])
    true = plane @ rotation + shift
    true = true + bend * (plane / 60) ** 2
    lon, lat = catalog.to_sky(true / 3600, *item.reference)
    return pixels, catalog.Reference("Gaia DR3", lon, lat, 0.05), pixels


def error_arcsec(item: catalog.Photo, found: catalog.Placement, reference, pixels) -> float:
    place = catalog.picture_place(found, reference.lon, reference.lat)
    expected = np.stack([pixels[:, 0] / item.size[0], 1 - pixels[:, 1] / item.size[1]], axis=-1)
    return float(np.hypot(*((place - expected) * item.size).T).max() * item.scale_arcsec)


def test_a_misplaced_picture_finds_its_place() -> None:
    item = photo()
    pixels, reference, truth = star_field(item, 60, 1, shift=(4.2, -7.5), turn=0.2)
    generator = np.random.default_rng(9)
    # Half of the detections are knots of galaxies, unknown to the catalogue.
    detected = np.concatenate(
        [pixels + generator.normal(0, 0.4, pixels.shape), generator.uniform(0, 3000, (60, 2))]
    )
    found = catalog.place(item, detected, reference, 0.1)
    assert found is not None
    assert found.shift_arcsec == pytest.approx(math.hypot(4.2, 7.5), abs=0.4)
    assert found.stars >= 45
    assert error_arcsec(item, found, reference, truth) < 0.02


def test_the_distortion_of_a_wide_mosaic_is_followed() -> None:
    item = photo()
    pixels, reference, truth = star_field(item, 300, 2, shift=(1.0, 0.5), bend=0.25)
    found = catalog.place(item, pixels, reference, 0.05)
    assert found is not None
    assert len(found.across) >= 6
    assert error_arcsec(item, found, reference, truth) < 0.02


def test_the_error_of_a_panorama_is_in_arcseconds() -> None:
    wide = photo()
    wide = replace(wide, size=(16000, 2000), pixel=(8000.0, 1000.0))
    generator = np.random.default_rng(12)
    pixels, reference, _ = star_field(wide, 200, 11, shift=(1.0, 0.5))
    noise = 1.0
    found = catalog.place(wide, pixels + generator.normal(0, noise, pixels.shape), reference, 0.1)
    assert found is not None
    expected = math.sqrt(2) * noise * wide.scale_arcsec
    assert found.error_arcsec == pytest.approx(expected, rel=0.05)


def test_few_stars_keep_the_published_shape() -> None:
    item = photo()
    pixels, reference, truth = star_field(item, 5, 3, shift=(-2.0, 3.0))
    generator = np.random.default_rng(4)
    detected = np.concatenate([pixels, generator.uniform(0, 3000, (12, 2))])
    found = catalog.place(item, detected, reference, 0.05)
    assert found is not None
    assert error_arcsec(item, found, reference, truth) < 0.05


@pytest.mark.parametrize(("turn", "mirror"), [(180.0, 1), (97.0, 1), (25.0, -1)])
def test_a_picture_published_in_the_wrong_direction_is_recognised(turn, mirror) -> None:
    item = photo()
    pixels, reference, truth = star_field(item, 45, 6)
    plane = catalog.to_plane(reference.lon, reference.lat, *item.reference)
    angle = math.radians(turn)
    rotation = np.array([[math.cos(angle), math.sin(angle)], [-math.sin(angle), math.cos(angle)]])
    lon, lat = catalog.to_sky(plane * [mirror, 1] @ rotation, *item.reference)
    turned = catalog.Reference("Gaia DR3", lon, lat, 0.05)
    assert catalog.place(item, pixels, turned, 0.05) is None
    found = catalog.place(item, pixels, turned, 0.05, lost=True)
    assert found is not None
    assert error_arcsec(item, found, turned, truth) < 0.05


def test_unrelated_stars_never_place_a_picture() -> None:
    item = photo()
    for seed in range(12):
        generator = np.random.default_rng(100 + seed)
        detected = generator.uniform(0, 1, (150, 2)) * item.size
        _, reference, _ = star_field(item, 40, 200 + seed)
        assert catalog.place(item, detected, reference, 0.15) is None
        if seed < 4:
            assert catalog.place(item, detected, reference, 0.15, lost=True) is None


def test_tiles_follow_the_layout_of_the_agencies() -> None:
    pyramid = catalog.Pyramid(6780, 7071, "cut")
    assert pyramid.levels[0] == (211, 220) and pyramid.levels[-1] == (6780, 7071)
    assert pyramid.address(5, 0, 0) == "TileGroup1/5-0-0.jpg"
    assert pyramid.address(5, 26, 27) == "TileGroup3/5-26-27.jpg"
    assert pyramid.address(3, 2, 1) == "TileGroup0/3-2-1.jpg"


def test_stars_are_found_at_their_place() -> None:
    generator = np.random.default_rng(5)
    rows, columns = np.mgrid[:400, :500]
    truth = generator.uniform(20, 380, (30, 2))
    light = generator.normal(20, 1.5, (400, 500))
    for x, y in truth:
        light += 160 * np.exp(-((columns + 0.5 - x) ** 2 + (400 - rows - 0.5 - y) ** 2) / 6)
    found = catalog.find_stars(np.repeat(light[..., None], 3, axis=2))
    distances = np.hypot(*(found[:, None] - truth[None]).transpose(2, 0, 1)).min(axis=0)
    assert np.median(distances) < 0.08
    assert (distances < 0.5).sum() >= 27


def test_a_picture_must_be_exact_and_sharper_than_the_background() -> None:
    def verdict(error: float, star: float | None) -> str:
        placement = catalog.Placement(150.0, 2.0, 0.02, [0.5, 1, 0], [0.5, 0, 1], 30, error, 0.1, "")
        return catalog.judged(catalog.Placed(photo(), (4000, 3000), placement, star)).refusal

    assert verdict(0.05, 0.2) == ""
    assert verdict(0.05, None) == ""
    assert verdict(0.5, 0.2) == "not exact enough"
    assert verdict(0.05, 1.6) == "not sharper than the background"


def test_wide_fields_only_ask_for_enough_bright_stars() -> None:
    asked: list[str] = []

    def fetch(url: str) -> bytes:
        asked.append(url)
        count = 100 if "MAGRANGE=0%2C12.5" in url else 700
        lines = ["#Objects found : 700", "ra,name,dec,pmra,pmdec,phot_g_mean_mag"]
        lines += [f"{150 + row / 1e4},x,2.0, ,-3.5,{14 - row / 1e3}" for row in range(count)]
        return "\n".join(lines).encode()

    stars = catalog.gaia_table(fetch, 150.0, 2.0, 0.4)
    assert len(asked) == 2 and "MAGRANGE=0%2C14.5" in asked[1]
    assert stars.shape == (700, 5)
    assert (np.diff(stars[:, 4]) >= 0).all()
    assert stars[-1].tolist() == [150.0, 2.0, 0.0, -3.5, 14.0]


def test_black_and_white_pictures_are_recognised() -> None:
    light = np.random.default_rng(1).uniform(0, 255, (40, 40, 1))
    assert catalog.is_grey(np.repeat(light, 3, axis=2))
    assert not catalog.is_grey(light * [1.0, 0.9, 0.8])


def test_the_widest_fields_are_asked_in_seven_overlapping_circles() -> None:
    rng = np.random.default_rng(3)
    turn, far = rng.uniform(0, 2 * np.pi, 900), 1.4 * np.sqrt(rng.uniform(0, 1, 900))
    plane = np.stack([far * np.cos(turn), far * np.sin(turn)], axis=-1)
    lon, lat = catalog.to_sky(plane, 200.0, -60.0)

    def fetch(url: str) -> bytes:
        query = {key: value[0] for key, value in parse_qs(urlsplit(url).query).items()}
        assert float(query["SR"]) <= 0.75
        near = catalog.to_plane(lon, lat, float(query["RA"]), float(query["DEC"]))
        seen = np.hypot(*near.T) < float(query["SR"])
        rows = [f"{a},{b},0,0,11" for a, b in zip(lon[seen], lat[seen], strict=True)]
        return "\n".join(["ra,dec,pmra,pmdec,phot_g_mean_mag", *rows]).encode()

    assert len(catalog.gaia_table(fetch, 200.0, -60.0, 1.4)) == 900


@pytest.mark.parametrize(
    ("site", "last_tile", "halving", "middle"),
    [
        ("esahubble", (140, 170), "stretched", 355),
        ("esahubble", (139, 170), "cut", 709.75 / 2),
        ("noirlab", (140, 170), "padded", 709.75 / 2),
    ],
)
def test_the_way_an_odd_size_was_halved_is_recognised(
    site: str, last_tile: tuple[int, int], halving: str, middle: float
) -> None:
    asked = []

    def fetch(url: str) -> bytes:
        asked.append(url)
        if url.endswith(".xml"):
            return b'<IMAGE_PROPERTIES WIDTH="2839" HEIGHT="2388" NUMTILES="164" TILESIZE="256" />'
        content = BytesIO()
        Image.new("RGB", last_tile).save(content, "JPEG")
        return content.getvalue()

    photo = catalog.read_photo("esahubble", record())
    assert photo is not None
    photo = replace(photo, site=site)
    pyramid = catalog.read_pyramid(fetch, photo)
    assert pyramid is not None and pyramid.halving == halving
    assert asked[1].endswith("/3-5-4.jpg") and len(asked) == 2
    level = len(pyramid.levels) - 3
    assert pyramid.extent(level)[0] / 2 == middle


@pytest.mark.parametrize(
    ("tiles", "size"), [(301, (4096, 3411)), (77, (2048, 1706)), (302, None), (224, None)]
)
def test_only_known_layouts_of_the_published_tiles_are_used(tiles: int, size) -> None:
    def fetch(url: str) -> bytes:
        if url.endswith(".xml"):
            return (
                f'<IMAGE_PROPERTIES WIDTH="4096" HEIGHT="3411" NUMTILES="{tiles}" TILESIZE="256" />'
            ).encode()
        content = BytesIO()
        Image.new("RGB", (256, 170)).save(content, "JPEG")
        return content.getvalue()

    photo = catalog.read_photo("esahubble", record())
    assert photo is not None
    pyramid = catalog.read_pyramid(fetch, photo)
    assert (pyramid and (pyramid.width, pyramid.height)) == size


@pytest.mark.parametrize("quote", ['"', "'"])
def test_both_ways_of_writing_the_size_of_a_picture_are_read(quote: str, monkeypatch) -> None:
    layout = lambda fetch, photo, size: catalog.Pyramid(*size, "cut")  # noqa: E731
    monkeypatch.setattr(catalog, "_recognised", layout)
    tiles = catalog.Pyramid(4000, 3000, "cut").tiles
    written = f'<X WIDTH="4000" HEIGHT="3000" NUMTILES="{tiles}" VERSION="1.8" TILESIZE="256" />'
    pyramid = catalog.read_pyramid(lambda url: written.replace('"', quote).encode(), photo())
    assert pyramid is not None
    assert (pyramid.width, pyramid.height) == (4000, 3000)


def test_a_known_star_is_found_among_the_stars_of_a_galaxy() -> None:
    generator = np.random.default_rng(8)
    rows, columns = np.mgrid[:256, :256] + 0.5
    light = np.full((256, 256), 30.0)
    for x, y in generator.uniform(0, 256, (900, 2)):
        light += 25 * np.exp(-((columns - x) ** 2 + (rows - y) ** 2) / 4)
    known = np.array([[60.3, 80.7], [150.2, 40.4], [200.6, 190.1]])
    for x, y in known:
        light += 170 * np.exp(-((columns - x) ** 2 + (rows - y) ** 2) / 8)
    pixels = np.repeat(np.clip(light, 0, 255)[..., None], 3, axis=2)
    # Published a little further, and one more where there is nothing bright.
    places = np.concatenate([known + [2.0, -1.5], [[100.0, 220.0]]])
    found = catalog.brightest_near(pixels, places, 6.0)
    near = np.hypot(*(found[:, None] - known[None]).transpose(2, 0, 1))
    assert (near.min(axis=0) < 0.5).all()
    assert len(found) == 3
