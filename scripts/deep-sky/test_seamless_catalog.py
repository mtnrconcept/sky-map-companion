from __future__ import annotations

from io import BytesIO

from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image
import pytest

import seamless_catalog as seamless
from deep_sky_catalog import DEEP_SURVEYS


SURVEYS = {survey.slot: survey for survey in DEEP_SURVEYS}
CENTRE = (120.0, 20.0)
HALF = 0.05


def picture(name: str, east: float = 0.0, half: float = HALF, star: float = 0.1) -> dict:
    """Square picture of half a frame on each side, straight on the sky."""
    lon, lat = seamless.Frame(*CENTRE, 1.0).sky(np.array([east]), np.array([0.0]))
    return {
        "site": "esahubble",
        "id": name,
        "title": name,
        "credit": "NASA, ESA",
        "scale": 0.05,
        "size": [4000, 4000],
        "halving": "stretched",
        "star_arcsec": star,
        "ra": float(lon[0]),
        "dec": float(lat[0]),
        "half": half,
        # From -0.65 to 0.65 in the frame, east to the left.
        "across": [0.5, -1 / 1.3, 0.0],
        "down": [0.5, 0.0, -1 / 1.3],
        "stars": 20,
        "error_arcsec": 0.02,
        "shift_arcsec": 1.0,
        "reference": "Gaia DR3",
    }


class FakeSky:
    """A uniform background, and pictures of a uniform light."""

    def __init__(self, lights: dict[str, float], background: float = 60.0) -> None:
        self.lights = lights
        self.background = background

    def __call__(self, url: str) -> bytes | None:
        if "/screen/" in url:
            light = self.lights[url.rsplit("/", 1)[1].split(".")[0]]
            pixels = np.full((640, 640, 3), light, dtype=np.uint8)
        elif url.endswith(".jpg") and "/DSS/" in url:
            pixels = np.full((512, 512, 3), self.background, dtype=np.uint8)
        else:
            return None
        stream = BytesIO()
        # Lossless: only the values matter here.
        Image.fromarray(pixels).save(stream, "PNG")
        return stream.getvalue()


def seen_along(workshop, entries, reach: float = 0.06) -> tuple[np.ndarray, np.ndarray]:
    """What the viewer shows on a line from west to east."""
    axis = np.linspace(-reach, reach, 241)
    lon, lat = seamless.Frame(*CENTRE, 1.0).sky(axis[None], np.zeros((1, 241)))
    restored = seamless.decode(seamless.encode(entries))
    return axis, workshop.background(lon, lat, 1.8, restored, [])[0, :, 0]


@pytest.mark.parametrize("light", [15.0, 60.0, 200.0])
def test_a_picture_melts_into_the_background(light: float) -> None:
    workshop = seamless.Workshop(FakeSky({"a": light}), SURVEYS)
    result = workshop.blend("space", picture("a"), [])
    assert result is not None
    entry, halo = result
    assert halo is None
    axis, seen = seen_along(workshop, [entry])
    # Never a visible step, whatever the difference of 45 to 140 levels.
    assert np.abs(np.diff(seen)).max() < 4
    assert np.allclose(seen[np.abs(axis) > 0.65 * HALF], 60, atol=0.5)
    # The picture is really there, and alone, in its middle.
    opacity = seamless.alpha_at(
        entry.alpha, entry.frame, np.array([entry.frame.ra]), np.array([entry.frame.dec])
    )
    assert opacity[0] > 0.99


def test_overlapping_pictures_of_different_colours_become_one_image() -> None:
    workshop = seamless.Workshop(FakeSky({"a": 180, "b": 40}), SURVEYS)
    entries: list[seamless.Entry] = []
    for name, east in (("a", -0.015), ("b", 0.015)):
        result = workshop.blend("space", picture(name, east), entries)
        assert result is not None
        entries.append(result[0])
    _, seen = seen_along(workshop, entries)
    assert np.abs(np.diff(seen)).max() < 4


def test_only_the_border_follows_every_detail_of_the_background() -> None:
    inside = np.ones((40, 60), dtype=bool)
    image = np.full((40, 60, 3), 100.0)
    # A background with bands, which must not be printed on the picture.
    target = np.repeat(np.where(np.arange(60) // 5 % 2, 130.0, 70.0)[None, :, None], 40, axis=0)
    target = np.repeat(target, 3, axis=2)
    pull = np.full(inside.shape, 1e-4)
    pull[:3] = 1e3
    correction = seamless.solve_correction(inside, image, target, pull)
    assert np.allclose(correction[0], target[0] - image[0], atol=0.1)
    assert np.abs(correction[20:]).max() < 5


def test_a_small_grid_reproduces_a_smooth_correction() -> None:
    generator = np.random.default_rng(1)
    x, y = generator.random((2, 4000))
    values = np.column_stack([30 * x - 12 * y, 40 * np.sin(2 * x) * y])
    grid = seamless.fit_grid(x, y, values, 14, 12)
    found = seamless.read_grid(grid, x, y)
    assert np.abs(found - values).max() < 0.5


def test_black_corners_and_white_margins_are_not_part_of_a_picture() -> None:
    generator = np.random.default_rng(2)
    pixels = generator.uniform(30, 200, (120, 120, 3))
    pixels[:40, 80:] = 1
    pixels[100:] = 255
    # A dark cloud in the middle is real.
    pixels[60:80, 40:60] = 2
    empty = seamless.empty_border(pixels, np.ones((120, 120), dtype=bool))
    assert empty[5:35, 85:115].all()
    assert empty[106:, 10:110].all()
    assert not empty[60:80, 40:60].any()
    assert not empty[:90, :70].any()


def test_a_black_corner_is_not_filled_like_a_narrow_gap() -> None:
    published = np.zeros((120, 120), dtype=bool)
    published[10:110, 10:110] = True
    observed = published.copy()
    observed[10:50, 70:110] = False
    observed[60:63, 10:110] = False
    blank = seamless.wide_blanks(published, observed, 100.0)
    assert blank[10:50, 70:110].all()
    assert not blank[60:63, 25:95].any()
    assert not (blank & observed).any()
    assert not (blank & ~published).any()


@pytest.mark.parametrize("light", [200.0, 5.0])
def test_a_black_corner_leaves_no_trace_on_a_bright_background(monkeypatch, light) -> None:
    count = seamless.PICTURE_RASTER
    pixels = np.full((count, count, 4), 0.0, dtype=np.float32)
    pixels[30:270, 30:270] = [150, 140, 130, 255]
    pixels[30:120, 180:270, :3] = 0
    workshop = seamless.Workshop(lambda _: None, {})
    monkeypatch.setattr(workshop, "picture_pixels", lambda *_: pixels)
    monkeypatch.setattr(workshop, "halo", lambda *_: None)
    monkeypatch.setattr(workshop, "background", lambda *_: np.full((count, count, 3), light))
    entry, _ = workshop.blend("space", picture("notched", half=0.02, star=0.1), [])
    lon, lat = entry.frame.sky(*entry.frame.grid(count))
    opacity = seamless.alpha_at(entry.alpha, entry.frame, lon, lat)
    assert opacity[200, 100] > 0.6
    assert (opacity[30:120, 180:270].max() < 0.004) == (light > 100)


def test_pictures_are_piled_from_the_least_to_the_most_detailed() -> None:
    wide = picture("wide", half=0.2, star=0.8)
    medium = picture("medium", east=0.1, half=0.06, star=0.15)
    fine = picture("fine", half=0.02, star=0.08)
    alone = picture("alone", east=2.0)
    piles = sorted(seamless.stacks([fine, alone, wide, medium]), key=len)
    names = [[item["id"] for item in pile] for pile in piles]
    assert names == [["alone"], ["wide", "medium", "fine"]]
    grey = {**picture("grey", half=0.01, star=0.05), "grey": True}
    (pile,) = seamless.stacks([fine, grey, wide])
    assert [item["id"] for item in pile] == ["grey", "wide", "fine"]
    assert [seamless.slot_of(item) for item in (wide, medium)] == ["ground", "space"]


def test_files_keep_the_corrections_and_credits() -> None:
    frame = seamless.Frame(10.0, -60.0, 0.05)
    grid = np.random.default_rng(4).uniform(-60, 250, (5, 7, 6))
    alpha = np.linspace(0, 1, 36).reshape(6, 6)
    entry = seamless.Entry("space", frame, alpha, (-0.5, -0.5, 0.5, 0.7), grid, picture("Éta"))
    survey = seamless.Entry("phat", frame, alpha, (-1, -1, 1, 1), grid)
    halo = seamless.Halo(frame, np.eye(4))
    first, second, third = seamless.decode(seamless.encode([entry, survey, halo]))
    assert isinstance(first, seamless.Entry) and isinstance(third, seamless.Halo)
    assert first.frame == frame and first.box == entry.box
    assert first.picture is not None
    assert first.picture["title"] == "Éta" and first.picture["across"] == [0.5, -1 / 1.3, 0.0]
    assert "stars" not in first.picture
    assert isinstance(second, seamless.Entry) and second.picture is None
    assert np.abs(first.alpha - alpha).max() < 0.0021
    clipped = np.clip(grid[..., :3], -204, 203)
    assert np.abs(first.grid[..., :3] - clipped).max() <= 0.81
    assert np.abs(first.grid[..., 3:] - np.maximum(grid[..., 3:], -76.8)).max() <= 0.81
    assert np.allclose(third.strength, np.eye(4))


def test_a_picture_is_listed_in_every_file_it_touches() -> None:
    # The first meridian on the equator separates cells.
    assert len(seamless.shards_of(seamless.Frame(0.0, 0.0, 0.1), 2)) > 1
    assert len(seamless.shards_of(seamless.Frame(20.0, 15.0, 0.1), 1)) == 1


def test_only_opaque_cells_hide_the_background() -> None:
    frame = seamless.Frame(*CENTRE, 0.3)
    x, y = np.meshgrid(np.linspace(-1, 1, 60), np.linspace(-1, 1, 60))
    alpha = np.clip((0.8 - np.hypot(x, y)) * 5, 0, 1)
    entry = seamless.Entry("space", frame, alpha, (-1, -1, 1, 1), np.zeros((2, 2, 6)))
    visible, opaque = seamless.seen_cells([entry], seamless.INTERIOR_ORDER)
    grid = HEALPix(nside=1 << seamless.INTERIOR_ORDER, order="nested")

    def cell(east: float) -> int:
        lon, lat = frame.sky(np.array([east]), np.array([0.0]))
        return int(grid.lonlat_to_healpix(lon * u.deg, lat * u.deg)[0])

    assert cell(0.0) in opaque and cell(0.0) in visible
    assert cell(0.72) in visible and cell(0.72) not in opaque
    assert cell(0.9) not in visible


@pytest.mark.parametrize("light", [10.0, 60.0, 240.0])
def test_targets_never_burn_the_pictures(light: float) -> None:
    toned = seamless.calm(np.full((1, 1, 3), light))
    assert toned.max() <= seamless.BRIGHTEST_TARGET
    if light < 60:
        assert np.allclose(toned, light)
    # The bright core of a galaxy stays as bright as the background.
    own = np.full((1, 1, 1), 230.0)
    assert np.allclose(seamless.calm(np.full((1, 1, 3), light), own), min(light, 230), atol=0.1)


def test_the_light_of_another_image_is_followed_exactly() -> None:
    light = np.full((1, 1, 3), 170.0)
    assert np.allclose(seamless.calm(light, brightest=seamless.BRIGHTEST_PICTURE), light)
    burnt = seamless.calm(np.full((1, 1, 3), 255.0), brightest=seamless.BRIGHTEST_PICTURE)
    assert 170 < burnt.max() <= seamless.BRIGHTEST_PICTURE


def test_a_field_of_stars_has_no_corner() -> None:
    size = 200
    filled = np.pad(np.ones((size, size), dtype=bool), 20)
    depth = np.minimum.outer(np.arange(240), np.arange(240)) - 19.0
    depth = np.minimum(depth, depth[::-1, ::-1]).clip(0)
    grey = np.full((*filled.shape, 3), 40.0)

    def corner(starry: float) -> float:
        fade = seamless.Workshop.fade(filled, depth, size, grey, grey, starry)
        # As far from the centre as the middle of a side, or in the corner.
        return float(fade[20 + 40, 20 + 40] / fade[20 + 40, 120])

    assert corner(0.6) < 0.75 * corner(0.1)


def test_a_galaxy_with_holes_is_left_to_the_background() -> None:
    rng = np.random.default_rng(1)
    row, column = np.mgrid[:200, :200]
    pixels = 38 + rng.normal(0, 1.5, (200, 200, 3))
    for middle in (50, 150):
        pixels += 90 * np.exp(-np.hypot(row - 100, column - middle) / 9)[..., None]
    pixels[95:101, 58:66, 2] = 4  # more than the sky was taken from the first galaxy
    damaged = seamless.subtracted_areas(pixels, np.ones((200, 200), dtype=bool))
    assert damaged[100, 50] and damaged[100, 40]
    assert not damaged[:, 110:].any()
    assert damaged.mean() < 0.12


def test_a_black_field_around_a_bright_star_is_left_to_the_background() -> None:
    pixels = np.full((200, 200, 3), 24.0)
    pixels[20:24, 150:154] = 0  # no more than a dead pixel
    pixels[90:130, 60:110] = 0
    gaps = seamless.painted_gaps(pixels, np.ones((200, 200), dtype=bool))
    assert gaps[90:130, 60:110].all() and gaps[84, 80]
    assert not gaps[:60].any() and not gaps[:, 140:].any()


@pytest.mark.parametrize(("slot", "tinted"), [("euclid-bulge", False), ("euclid-q1", True)])
def test_a_survey_with_natural_colours_keeps_its_hues(slot: str, tinted: bool) -> None:
    workshop = seamless.Workshop(FakeSky({}), SURVEYS)
    golden = np.array([200.0, 140.0, 80.0])
    count = 120
    pixels = np.dstack([np.tile(golden, (count, count, 1)), np.full((count, count), 255.0)])
    observed = np.zeros((count, count), dtype=bool)
    observed[10:-10, 10:-10] = True
    frame = seamless.Frame(*CENTRE, 0.5)
    background = np.full((count, count, 3), 60.0)
    entry = workshop.correct(slot, frame, pixels, observed, 60.0, background)
    middle = entry.grid[entry.grid.shape[0] // 2, entry.grid.shape[1] // 2]
    after = middle[:3] + middle[3:]
    assert after.mean() < golden.mean() - 10
    assert (abs(after[0] / after[2] - 2.5) > 0.2) == tinted


class StainedSky:
    """A cluster burnt out in DSS2, that other surveys see as a softer glow."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, others: dict[str, float], radius=0.07):
        self.radius = radius
        self.others = others
        self.workshop = seamless.Workshop(FakeSky({"a": 90}), SURVEYS)
        monkeypatch.setattr(seamless, "sample", self.sample)
        # So smooth a glow would be taken for a nebula.
        monkeypatch.setattr(self.workshop, "halo", lambda *_: None)

    def sample(self, fetch, root, extension, order, lon, lat) -> np.ndarray:
        x, y = seamless.Frame(*CENTRE, 1.0).project(lon, lat)
        glow = np.clip((self.radius - np.hypot(x, y)) / 0.01, 0, 1)
        name = next((slot for slot in self.others if root in seamless.PATCH_SURVEYS[slot]), "")
        light = 30 + 220 * glow if "/DSS/" in root else 30 + self.others.get(name, 0.0) * glow
        return np.dstack([light, light, light, np.full(light.shape, 255.0)])


def test_a_burnt_background_is_replaced_around_a_picture(monkeypatch) -> None:
    sky = StainedSky(monkeypatch, {"patch-north": 110.0})
    patch = sky.workshop.patch(picture("a"), [])
    assert patch is not None and patch.slot == "patch-north" and patch.picture is None
    result = sky.workshop.blend("space", picture("a"), [patch])
    assert result is not None and result[1] is None
    _, before = seen_along(sky.workshop, [result[0]], reach=0.12)
    axis, seen = seen_along(sky.workshop, [patch, result[0]], reach=0.12)
    assert before.max() > 240
    assert seen.max() < 185
    # The background comes back unchanged beyond the stain.
    assert np.allclose(seen[np.abs(axis) > 0.09], 30, atol=0.5)


def test_a_patch_is_never_worse_than_the_background(monkeypatch) -> None:
    # Blind to this object, then as burnt as DSS2.
    for light in (0.0, 225.0):
        sky = StainedSky(monkeypatch, {"patch-north": light})
        assert sky.workshop.patch(picture("a"), []) is None
    # Entirely under the picture: nothing to repair.
    sky = StainedSky(monkeypatch, {"patch-north": 110.0}, radius=0.012)
    assert sky.workshop.patch(picture("a"), []) is None


def test_a_nebula_keeps_the_relief_of_pan_starrs(monkeypatch) -> None:
    sky = StainedSky(monkeypatch, {"patch-north": 110.0})
    monkeypatch.setattr(sky.workshop, "halo", lambda *_: "halo")
    assert sky.workshop.patch(picture("a"), []) is None


def test_one_patch_serves_all_the_pictures_of_a_cluster(monkeypatch) -> None:
    sky = StainedSky(monkeypatch, {"patch-north": 110.0})
    first = sky.workshop.patch(picture("a"), [])
    assert first is not None
    assert sky.workshop.patch(picture("a", half=0.04), [first]) is None


def test_pierced_stars_and_loud_colours_are_repaired() -> None:
    y, x = np.mgrid[:60, :60]
    distance = np.hypot(x - 30, y - 30)
    pixels = np.full((60, 60, 4), 255.0)
    pixels[..., :3] = np.where(distance[..., None] < 7, 235.0, 35.0)
    pixels[distance < 2, :3] = (0, 0, 90)
    clean = seamless.clean_patch(pixels, 0.4)
    assert clean[30, 30, :3].min() > 190
    assert np.allclose(clean[5, 5, :3], 35)
    # Too small a core: the compression has filled it a little.
    pixels[..., :3] = 230.0
    pixels[distance < 1.2, :3] = (200, 80, 200)
    assert seamless.clean_patch(pixels, 0.4)[30, 30, :3].min() > 200
    pixels[..., :3] = (60, 180, 60)
    red, green, blue, _ = seamless.clean_patch(pixels, 0.4)[10, 10]
    assert red + green + blue == pytest.approx(300) and 0 < green - red < 45


def test_a_patch_is_not_laid_on_the_smooth_glow_of_a_nebula() -> None:
    x = np.linspace(-1, 1, 200)
    alpha = np.tile(np.clip(0.5 - 4 * x, 0, 1), (200, 1))
    glow = np.full((200, 200, 3), 190.0)
    stars = glow + np.random.default_rng(5).normal(0, 60, (200, 200, 1))
    darker = np.full((200, 200, 3), 110.0)
    assert not seamless.melts(glow, darker, alpha, 1.5)
    assert seamless.melts(stars, darker, alpha, 1.5)
    assert seamless.melts(glow, glow - 20, alpha, 1.5)


def test_the_outline_and_the_slits_of_a_mosaic_are_left_out() -> None:
    generator = np.random.default_rng(3)
    # One arcsecond per pixel: a sky full of stars, black below, and a slit from there.
    light = 60 + generator.normal(0, 12, (300, 300))
    light[220:] = generator.uniform(0, 5, (80, 300))
    slit = np.zeros(light.shape, dtype=bool)
    slit[150:220, 100:103] = True
    light[slit] = generator.uniform(4, 18, slit.sum())
    # A dark cloud, wider than a slit, and one far from the outline are real.
    light[40:60, 200:240] = 22
    blank = seamless.blank_areas(np.clip(light, 0, 255).astype(np.float32), 1.0)
    assert blank[225:].all()
    assert blank[160:215, 100:103].mean() > 0.95
    assert not blank[:120].any()
    # Nothing else, not even along the sides of the picture.
    assert blank[:215].sum() < 3 * slit.sum()


def test_a_picture_without_outline_has_no_slit() -> None:
    light = np.full((120, 120), 70.0, dtype=np.float32)
    light[50:53] = 5
    assert not seamless.blank_areas(light, 1.0).any()


def test_a_part_of_a_panorama_finds_the_same_pixels() -> None:
    whole = seamless.Frame(10.7, 41.3, 1.2)
    generator = np.random.default_rng(4)
    # Straight, then with the distortions of a wide mosaic.
    bends = generator.normal(0, 2e-3, (2, 7))
    panorama = {
        "across": [0.5, -0.4, 0.3, *bends[0]],
        "down": [0.5, 0.8, 1.1, *bends[1]],
    }
    part = seamless.Frame(11.4, 41.9, seamless.PART_HALF_DEG)
    x, y = part.grid(30)
    lon, lat = part.sky(x, y)

    def place(frame, axes) -> np.ndarray:
        placement = seamless.Placement(
            frame.ra, frame.dec, frame.half, axes["across"], axes["down"], 0, 0.0, 0.0, ""
        )
        return seamless.picture_place(placement, lon, lat)

    smaller = seamless.placed_in(panorama, whole, part)
    # A hundredth of a pixel of a mosaic 42 000 pixels wide.
    assert np.abs(place(part, smaller) - place(whole, panorama)).max() < 2.5e-7


MOSAIC = picture("heic2501a", half=0.55)


class Panorama(seamless.Workshop):
    """A mosaic 0.9 degree wide and half as high, with a glow and a missing field."""

    def panorama_pixels(self, item, frame, lon, lat) -> np.ndarray:
        x, y = seamless.Frame(*CENTRE, 1.0).project(lon, lat)
        light = 80 + 60 * np.exp(-np.hypot(x - 0.1, y) / 0.15)
        seen = (np.abs(x) < 0.45) & (np.abs(y) < 0.22) & ~((x < -0.3) & (y > 0.1))
        return np.dstack([light, light, light, 255.0 * seen])


def test_the_parts_of_a_panorama_show_no_seam() -> None:
    workshop = Panorama(FakeSky({}), SURVEYS)
    assert seamless.slot_of(MOSAIC) == "panorama"
    parts = workshop.panorama("panorama", MOSAIC, [])
    assert len(parts) > 3
    assert all(part.picture["id"] == "heic2501a" for part in parts)
    axis = np.linspace(-0.5, 0.5, 801)
    frame = seamless.Frame(*CENTRE, 1.0)
    lon, lat = frame.sky(axis[None], np.full((1, 801), 0.03))
    pixels = workshop.panorama_pixels({}, frame, lon, lat)
    seen = np.full((1, 801, 3), 60.0)
    opacity = np.zeros((1, 801))
    for part in seamless.decode(seamless.encode(parts)):
        drawn = seamless.apply(part, lon, lat, pixels)
        share = drawn[..., 3:]
        seen = seen * (1 - share) + drawn[..., :3] * share
        opacity = opacity + (1 - opacity) * share[..., 0]
    assert np.abs(np.diff(seen[0, :, 0])).max() < 3
    # Whole in the middle, where several parts meet, and gone at the border.
    assert opacity[0, np.abs(axis) < 0.3].min() > 0.98
    assert opacity[0, np.abs(axis) > 0.46].max() < 0.01
    # The missing field stays transparent.
    hole = frame.sky(np.array([[-0.38]]), np.array([[0.16]]))
    assert max(seamless.apply(part, *hole, pixels[:, :1])[0, 0, 3] for part in parts) < 0.01


def test_the_boldness_of_a_survey_keeps_its_level() -> None:
    size = 40
    flat = np.full((size, size, 3), 100.0)
    everywhere = np.ones((size, size), dtype=bool)
    frame = seamless.Frame(*CENTRE, HALF)
    lon, lat = frame.sky(np.array([[0.0]]), np.array([[0.0]]))

    def shown(slot: str, light: float) -> float:
        entry = seamless.Workshop(FakeSky({}), SURVEYS).entry(
            slot, frame, everywhere, np.ones((size, size)), flat * 0, flat, size, 1.0
        )
        return seamless.apply(entry, lon, lat, np.array([[[light] * 3 + [255.0]]]))[0, 0, 0]

    assert shown("phat", 100) == pytest.approx(100, abs=0.5)
    assert shown("space", 110) == pytest.approx(110, abs=0.5)
    assert shown("phat", 110) == pytest.approx(122, abs=0.5)


def test_what_stays_white_around_a_panorama_is_replaced(monkeypatch) -> None:
    workshop = Panorama(FakeSky({}), SURVEYS)

    def sample(fetch, root, extension, order, lon, lat) -> np.ndarray:
        x, y = seamless.Frame(*CENTRE, 1.0).project(lon, lat)
        # Burnt across the upper border of the mosaic, and far away from it.
        near = np.clip((0.06 - np.hypot(x, y - 0.22)) / 0.02, 0, 1)
        far = np.clip((0.06 - np.hypot(x, y - 0.42)) / 0.02, 0, 1)
        glow = np.maximum(near, far)
        light = 60 + (195 if "/DSS/" in root else 90) * glow
        return np.dstack([light, light, light, np.full(light.shape, 255.0)])

    monkeypatch.setattr(seamless, "sample", sample)
    patches = workshop.panorama_patches(MOSAIC)
    assert [patch.slot for patch in patches] == ["patch-sloan"]
    assert patches[0].picture is None
    x, y = seamless.Frame(*CENTRE, 1.0).project(
        np.array([patches[0].frame.ra]), np.array([patches[0].frame.dec])
    )
    assert abs(x[0]) < 0.03 and 0.2 < y[0] < 0.28
