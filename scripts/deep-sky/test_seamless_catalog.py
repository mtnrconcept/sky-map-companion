from __future__ import annotations

from io import BytesIO
import json

from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image
import pytest

import seamless_catalog as seamless
from deep_sky_catalog import DEEP_SURVEYS


SURVEYS = {survey.slot: survey for survey in DEEP_SURVEYS}
CENTRE = (120.0, 20.0)


def square(name: str, east: float, north: float, half: float) -> seamless.Picture:
    """Picture placed around the test position, in degrees. Corners from the bottom left."""
    frame = seamless.Frame(*CENTRE, 1.0)
    x = np.array([east + half, east - half, east - half, east + half])
    y = np.array([north - half, north - half, north + half, north + half])
    return seamless.Picture(name, np.column_stack(frame.sky(x, y)))


class FakeSky:
    """Published tiles painted from a function of the position in degrees."""

    def __init__(self, deep, background=60.0) -> None:
        self.deep = deep
        self.background = background

    def __call__(self, url: str) -> bytes | None:
        if "/Npix" not in url:
            return None
        name, extension = url.rsplit("/Npix", 1)[1].split(".")
        order = int(url.split("Norder")[1].split("/")[0])
        rows, columns = np.meshgrid(np.arange(512), np.arange(512), indexing="ij")
        grid = HEALPix(nside=1 << order, order="nested")
        lon, lat = grid.healpix_to_lonlat(
            np.full(512 * 512, int(name)),
            dx=(rows.ravel() + 0.5) / 512,
            dy=(columns.ravel() + 0.5) / 512,
        )
        x, y = seamless.Frame(*CENTRE, 1.0).project(lon.to_value(u.deg), lat.to_value(u.deg))
        pixels = np.zeros((512 * 512, 4), dtype=np.uint8)
        if extension == "jpg":
            pixels[:] = [self.background, self.background, self.background, 255]
        else:
            light = self.deep(np.nan_to_num(x, nan=9.0), np.nan_to_num(y, nan=9.0))
            pixels[:, :3] = np.nan_to_num(light)[:, None]
            pixels[:, 3] = np.where(np.isnan(light), 0, 255)
        stream = BytesIO()
        # Lossless in both cases: only the values matter here.
        Image.fromarray(pixels.reshape(512, 512, 4)).save(stream, "PNG")
        return stream.getvalue()


def test_outlines_are_read_from_the_index() -> None:
    record = {
        "name": "heic1015a",
        "stc": "POLYGON J2000 270.938 -24.369 270.910 -24.321 270.936 -24.308 270.965 -24.356",
    }
    content = (json.dumps(record) + "\nnot json\n").encode()
    (picture,) = seamless.read_index(content)
    assert picture.name == "heic1015a"
    assert picture.corners.shape == (4, 2)
    assert picture.corners[1].tolist() == [270.910, -24.321]


def test_only_overlapping_pictures_are_corrected_together() -> None:
    pictures = [
        square("a", 0, 0, 0.02),
        square("b", 0.03, 0, 0.02),
        square("c", 0.06, 0, 0.02),
        square("alone", 0.3, 0, 0.02),
        # Its circle touches the others, its outline does not.
        square("corner", 0.041, 0.041, 0.0195),
    ]
    groups = seamless.group_pictures("hubble", pictures)
    names = sorted([picture.name for picture in group.pictures] for group in groups)
    assert names == [["a", "b", "c"], ["alone"], ["corner"]]


def test_the_correction_cancels_the_jump_and_nothing_else() -> None:
    labels = np.zeros((40, 60), dtype=int)
    labels[:, 30:] = 1
    slope = np.linspace(0, 30, 60)[None, :, None] * np.ones((40, 1, 3))
    image = slope + np.where(labels == 1, 150.0, 40.0)[..., None]
    correction = seamless.solve_correction(
        labels, image, np.full(image.shape, 90.0), np.full(labels.shape, 1e-6)
    )
    result = image + correction
    steps = np.diff(result, axis=1)
    # The slope of the image is kept, the jump of 110 is gone.
    assert np.abs(steps - np.diff(slope, axis=1)).max() < 1.0


def test_a_small_grid_reproduces_a_smooth_correction() -> None:
    generator = np.random.default_rng(1)
    x, y = generator.random((2, 4000))
    values = np.column_stack([30 * x - 12 * y, 40 * np.sin(2 * x) * y])
    grid = seamless.fit_grid(x, y, values, 14, 12)
    found = seamless.read_grid(grid, x, y)
    assert np.abs(found - values).max() < 0.5


def test_empty_corner_of_a_camera_is_outlined() -> None:
    generator = np.random.default_rng(2)
    preview = generator.integers(40, 200, (300, 300, 4)).astype(np.float32)
    preview[:120, 180:] = 1
    (corner,) = seamless.empty_corners(preview)
    assert np.allclose(corner.min(axis=0), [0.6, 0], atol=0.02)
    assert np.allclose(corner.max(axis=0), [1, 0.4], atol=0.02)
    assert len(corner) <= 6


def test_the_dark_sky_of_a_picture_is_not_an_empty_corner() -> None:
    generator = np.random.default_rng(3)
    preview = np.full((300, 300, 4), 120, dtype=np.float32)
    preview[:150] = generator.integers(0, 11, (150, 300, 1))
    assert seamless.empty_corners(preview) == []


def test_two_overlapping_pictures_become_one_image() -> None:
    # The collection averages the pictures where they overlap: 180, 110, 40.
    first, second = (-0.015, 0.02), (0.015, 0.02)

    def published(x, y):
        a = (np.abs(x - first[0]) < first[1]) & (np.abs(y) < 0.02)
        b = (np.abs(x - second[0]) < second[1]) & (np.abs(y) < 0.02)
        light = np.where(a & b, 110.0, np.where(a, 180.0, 40.0))
        return np.where(a | b, light, np.nan)

    workshop = seamless.Workshop(FakeSky(published), SURVEYS)
    pictures = [square("a", first[0], 0, 0.02), square("b", second[0], 0, 0.02)]
    (group,) = seamless.group_pictures("hubble", pictures)
    result = workshop.blend(group, [])
    assert result is not None
    entry, halo = result
    assert halo is None

    axis = np.linspace(-0.04, 0.04, 161)
    x, y = np.meshgrid(axis, axis)
    lon, lat = seamless.Frame(*CENTRE, 1.0).sky(x, y)
    (restored,) = seamless.decode(seamless.encode([entry]))
    blended = seamless.apply(restored, lon, lat, workshop.pixels("hubble", 1.8, lon, lat))
    alpha = blended[..., 3:]
    seen = blended[..., :3] * alpha + 60 * (1 - alpha)

    # Opaque in the middle, transparent on the outline, and never a visible step.
    assert alpha[80, 80, 0] > 0.99
    assert alpha[(np.abs(x) > 0.0345) | (np.abs(y) > 0.0195)].max() < 0.03
    # Pixels on an outline are left to the viewer: compare both sides, 4 pixels apart.
    row = seen[80, :, 0]
    outlines = [int(np.argmin(np.abs(axis - edge))) for edge in (-0.005, 0.005)]
    assert max(abs(row[i + 2] - row[i - 2]) for i in outlines) < 6
    before = np.nan_to_num(published(x, y), nan=60)[80]
    assert min(abs(before[i + 2] - before[i - 2]) for i in outlines) >= 70
    clean = np.ones(len(axis), dtype=bool)
    for i in outlines:
        clean[i - 1 : i + 2] = False
    assert np.abs(np.diff(row[clean])).max() < 6


def test_files_keep_the_outlines_and_grids() -> None:
    frame = seamless.Frame(10.0, -60.0, 0.05)
    grid = np.random.default_rng(4).uniform(-60, 250, (5, 7, 6))
    entry = seamless.Entry(
        "webb",
        frame,
        np.linspace(0, 1, 36).reshape(6, 6),
        [np.array([[-0.5, -0.5], [0.5, -0.5], [0, 0.7]])],
        [0.001],
        [seamless.Piece([[0]], (-0.5, -0.5, 0.5, 0.7), grid)],
    )
    halo = seamless.Halo(frame, np.eye(4))
    first, second = seamless.decode(seamless.encode([entry, halo]))
    assert isinstance(first, seamless.Entry) and isinstance(second, seamless.Halo)
    assert first.slot == "webb" and first.frame == frame and first.bands == [0.001]
    assert np.abs(first.alpha - entry.alpha).max() < 0.0021
    clipped = np.clip(grid[..., :3], -204, 203)
    assert np.abs(first.pieces[0].grid[..., :3] - clipped).max() <= 0.81
    assert np.abs(first.pieces[0].grid[..., 3:] - np.maximum(grid[..., 3:], -76.8)).max() <= 0.81
    assert np.allclose(first.shapes[0], entry.shapes[0])
    assert np.allclose(second.strength, np.eye(4))


def test_a_group_is_listed_in_every_file_it_touches() -> None:
    # The first meridian on the equator separates cells of order 1.
    assert len(seamless.shards_of(seamless.Frame(0.0, 0.0, 0.1))) > 1
    assert len(seamless.shards_of(seamless.Frame(20.0, 15.0, 0.1))) == 1


def test_only_opaque_cells_hide_the_background() -> None:
    frame = seamless.Frame(*CENTRE, 0.3)
    x, y = np.meshgrid(np.linspace(-1, 1, 60), np.linspace(-1, 1, 60))
    entry = seamless.Entry("webb", frame, np.clip((0.8 - np.hypot(x, y)) * 5, 0, 1))
    grid = HEALPix(nside=1 << seamless.INTERIOR_ORDER, order="nested")
    middle = int(grid.lonlat_to_healpix(CENTRE[0] * u.deg, CENTRE[1] * u.deg))
    border = int(grid.lonlat_to_healpix((CENTRE[0] + 0.23) * u.deg, CENTRE[1] * u.deg))
    cells = np.array([middle, border])
    assert seamless.opaque_cells([entry], cells).tolist() == [middle]


@pytest.mark.parametrize("light", [10.0, 60.0, 240.0])
def test_targets_never_burn_the_pictures(light: float) -> None:
    toned = seamless.calm(np.full((1, 1, 3), light))
    assert toned.max() <= seamless.BRIGHTEST_TARGET
    if light < 70:
        assert np.allclose(toned, light)
