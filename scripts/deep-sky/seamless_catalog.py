"""Prepare the seamless blending of the deep images into the background.

The pictures of ESA/Hubble, ESA/Webb, ESO and NOIRLab, placed by
picture_catalog.py, and the large surveys all have their own colours and hard
edges. This tool measures, once and for all, how each one must be corrected so
that no edge can be seen. The viewer applies the result in the browser.

Pictures are laid one over the other, the finest on top. For each of them:
  1. a smooth correction brings its colours to those of what lies underneath,
     entirely at its border and only partly in its middle;
  2. it becomes gradually transparent towards its border, without the shape of
     a frame;
  3. where DSS2 is burnt out around it, another survey takes its place: only the
     relief seen by Pan-STARRS in a nebula ("halo"), the survey itself in a
     cluster of stars or a galaxy ("patch").

Only the corrections are written: smooth grids of about a kilobyte for each
picture. No image is copied.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
import gzip
from io import BytesIO
import json
import logging
import math
from pathlib import Path
import struct
from typing import Any

from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image
from scipy import ndimage, sparse
from scipy.signal import fftconvolve
from scipy.sparse.linalg import splu, spsolve

from deep_sky_catalog import (
    DEEP_SURVEYS,
    TILE_SIZE,
    DeepSurvey,
    Downloader,
    cells_at_order,
    compact_cells,
    split_pictures,
)
from picture_catalog import AGENCIES, Placement, Pyramid, picture_place, terms


logger = logging.getLogger("sky_seamless_catalog")

_CDS = "https://alasky.cds.unistra.fr"
DSS2 = (f"{_CDS}/DSS/DSSColor", "jpg", 9)
PAN_STARRS = (f"{_CDS}/Pan-STARRS/DR1/color-i-r-g", "jpg", 9)
PAN_STARRS_LIMIT_DEG = -29.5
# What replaces a burnt DSS2 under the pictures, on each side of this limit. The
# bright areas of the DESI Legacy Surveys are full of holes and of pure colours.
PATCH_SURVEYS = {
    "patch-north": (f"{_CDS}/Pan-STARRS/DR1/color-i-r-g", "jpg", 11),
    "patch-south": (f"{_CDS}/Skymapper/DR4/CDS_P_Skymapper_DR4_color", "png", 10),
    # Never burnt, even near the core of Andromeda, but only a part of the sky.
    "patch-sloan": (f"{_CDS}/SDSS/DR9/color", "jpg", 10),
}
# Large surveys are described by cells of this order.
SURVEY_ORDER = 4
FINEST_ORDER = 13
# Order of the cells into which the files read by the viewer are divided.
SHARD_ORDER = 2
# From the bottom to the top.
SLOTS = (
    *PATCH_SURVEYS,
    "rubin",
    "ground",
    "euclid-q1",
    "euclid-dr1",
    "euclid-south",
    "euclid-north",
    "euclid-bulge",
    "panorama",
    "phat",
    "cosmos-web",
    "space",
)
# In degrees. Surveys with beautiful colours keep them away from their border.
FIELD_SIZES = {"rubin": 1.5, "euclid-south": 1.5, "euclid-north": 1.5, "euclid-bulge": 1.5}
# Sharpness of the stars, in arcseconds: the sharpest pictures are laid on top.
STAR_CLASSES = (0.12, 0.2, 0.4, 0.8)
INTERIOR_ORDER = 11
# Level of the empty sky in Euclid DR1, the same in all its 228 parts.
EUCLID_SKY = (37.0, 38.0, 42.0)
# Pixels across the frame of a picture while it is corrected.
PICTURE_RASTER = 300
DARK_BACKGROUND = 20

# Mosaics of hundreds of fields, far wider than the screen when they appear. Their
# outline is a staircase with narrow slits, too fine for a single small grid: they
# are corrected as a whole, then cut into parts that overlap.
PANORAMAS = {("esahubble", "heic2501a")}
PANORAMA_PIXEL_ARCSEC = 6.0
# Size that rules the look of a panorama, then half of the side of a part.
PANORAMA_FIELD_DEG = 0.3
# A finer survey of the same stars follows the colours of the panorama closely.
FOLLOWER = "phat"
FOLLOWER_FIELD_DEG = 0.1
# Its stars, faint and grey, are shown with more contrast. Also in seamless/blend.ts.
BOLDNESS = {FOLLOWER: 2.2}
PART_HALF_DEG = 0.2
PART_RASTER = 241
# Ten cells of its colour grid across this size.
PART_DETAIL_DEG = 0.14
# Black of a panorama: larger than the shadows of its dust, slits of this length.
DARKEST_SKY = 8
SMALLEST_BLANK_ARCSEC = 25.0
SLIT_ARCSEC = 25.0
LONGEST_SLIT_ARCSEC = 90.0
# Stains of pure white along the outline of a panorama.
WHITE = 205.0
SMALLEST_WHITE_ARCSEC = 30.0
WHITE_MARGIN_DEG = 0.04
WHITE_REACH_ARCSEC = 240.0
# A part is entirely opaque up to this share of its frame, then fades out.
PART_CORE = 0.84

# Shares of the size of a picture.
INNER_REACH = 0.35
EDGE_REACH = 0.08
FEATHER = 0.3
PULL = 0.3
# The border of a wide picture is treated like that of one of this size: the
# screen shows a few arcminutes when these images appear.
WIDEST_BORDER_DEG = 0.17
# Pictures are not brightened beyond this level, even over a burnt background.
BRIGHTEST_TARGET = 110.0
# The smooth light of the stars of a galaxy has nothing to lose.
BRIGHTEST_STARLIGHT = 225.0
# Prepared by hand, with colours as natural as those of the background.
OWN_HUES = ("euclid-south", "euclid-north", "euclid-bulge")
STARLIGHT = OWN_HUES
# Another image underneath is never burnt out: its light can be followed.
BRIGHTEST_PICTURE = 215.0
BRIGHTEST_FOLLOWER = 190.0
DARKEST_FOLLOWER = 30.0
# A correction brightens the shadows of a picture, never its highlights.
HIGHLIGHT = 185.0
SHADOW_LIFT = 0.8
CONTRAST_FLOOR = 60.0
CONTRAST_RANGE = (0.55, 1.6)

# Around a picture, in shares of its size, itself of at least three arcminutes.
PATCH_REACH = 1.3
SMALLEST_PATCH_DEG = 0.05
# Share of the area of a picture under which a patch is not worth it.
SMALLEST_GAIN = 0.03
LOUDEST_TINT = 26.0
# In arcseconds: holes in the stars, the smallest burnt area, the coarsest patch.
PIERCED_CORE = 2.4
BURNT_GRAIN = 8.0
WIDEST_PATCH_PIXEL = 8.0

PIXEL_ORDER_9_ARCSEC = math.sqrt(4 * math.pi / 12) * 180 / math.pi * 3600 / (2**9 * TILE_SIZE)
Fetch = Callable[[str], bytes | None]


# --- Geometry -----------------------------------------------------------------


@dataclass(frozen=True)
class Frame:
    """A square of the sky seen on its tangent plane, from -1 to 1."""

    ra: float
    dec: float
    #: Half of the side, in degrees.
    half: float

    def _axes(self) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        ra, dec = math.radians(self.ra), math.radians(self.dec)
        centre = np.array(
            [math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)]
        )
        east = np.array([-math.sin(ra), math.cos(ra), 0.0])
        return centre, east, np.cross(centre, east)

    def project(self, lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        centre, east, north = self._axes()
        vectors = unit_vectors(lon, lat)
        depth = vectors @ centre
        with np.errstate(divide="ignore", invalid="ignore"):
            scale = np.where(depth > 0.1, 1 / (depth * math.radians(self.half)), np.nan)
        return (vectors @ east) * scale, (vectors @ north) * scale

    def sky(self, x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        centre, east, north = self._axes()
        size = math.radians(self.half)
        vectors = (
            centre
            + np.asarray(x)[..., None] * size * east
            + np.asarray(y)[..., None] * size * north
        )
        vectors /= np.linalg.norm(vectors, axis=-1, keepdims=True)
        lon = np.degrees(np.arctan2(vectors[..., 1], vectors[..., 0])) % 360
        return lon, np.degrees(np.arcsin(np.clip(vectors[..., 2], -1, 1)))

    def grid(self, count: int) -> tuple[np.ndarray, np.ndarray]:
        axis = np.linspace(-1, 1, count)
        y, x = np.meshgrid(axis, axis, indexing="ij")
        return x, y


def unit_vectors(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    lon, lat = np.radians(lon), np.radians(lat)
    return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], axis=-1)


def _deinterleave(value: np.ndarray, bits: int) -> tuple[np.ndarray, np.ndarray]:
    x, y = np.zeros_like(value), np.zeros_like(value)
    for bit in range(bits):
        x |= ((value >> (2 * bit)) & 1) << bit
        y |= ((value >> (2 * bit + 1)) & 1) << bit
    return x, y


def read_pixels(content: bytes | None) -> np.ndarray | None:
    if not content:
        return None
    with Image.open(BytesIO(content)) as image:
        return np.asarray(image.convert("RGBA"), dtype=np.float32)


def sample(
    fetch: Fetch, root: str, extension: str, order: int, lon: np.ndarray, lat: np.ndarray
) -> np.ndarray:
    """Nearest pixels of a HiPS, RGBA. Transparent where it has no tile."""
    pixels = HEALPix(nside=1 << (order + 9), order="nested")
    index = np.asarray(pixels.lonlat_to_healpix(lon.ravel() * u.deg, lat.ravel() * u.deg))
    tiles = index >> 18
    rows, columns = _deinterleave(index & (4**9 - 1), 9)
    result = np.zeros((index.size, 4), dtype=np.float32)
    wanted = np.unique(tiles)

    def download(tile: int) -> np.ndarray | None:
        name = f"Norder{order}/Dir{tile // 10_000 * 10_000}/Npix{tile}.{extension}"
        return read_pixels(fetch(f"{root}/{name}"))

    with ThreadPoolExecutor(6) as executor:
        images = list(executor.map(download, (int(tile) for tile in wanted)))
    for tile, image in zip(wanted, images, strict=True):
        if image is not None:
            inside = tiles == tile
            result[inside] = image[rows[inside], columns[inside]]
    return result.reshape(*lon.shape, 4)


def order_for(pixel_arcsec: float, finest: int) -> int:
    """First order at least as fine as a pixel size."""
    return int(np.clip(math.ceil(9 + math.log2(PIXEL_ORDER_9_ARCSEC / pixel_arcsec)), 3, finest))


# --- Correction ---------------------------------------------------------------


def blur(values: np.ndarray, sigma: float) -> np.ndarray:
    spread = (sigma, sigma) + (0,) * (values.ndim - 2)
    return ndimage.gaussian_filter(values, spread, mode="nearest")


def smoothstep(values: np.ndarray) -> np.ndarray:
    values = np.clip(values, 0, 1)
    return values * values * (3 - 2 * values)


def calm(
    target: np.ndarray,
    own: np.ndarray | float = 0.0,
    brightest: np.ndarray | float = BRIGHTEST_TARGET,
) -> np.ndarray:
    """Same colours, without the burnt whites that would wash the pictures out.

    A picture as bright as the background, such as the core of a galaxy, stays bright.
    The higher the limit, the longer the target is followed exactly.
    """
    light = target.mean(axis=-1, keepdims=True)
    knee = 60.0 + 1.1 * (np.maximum(brightest, BRIGHTEST_TARGET) - BRIGHTEST_TARGET)
    room = brightest - knee
    toned = np.where(light < knee, light, knee + room * (1 - np.exp(-(light - knee) / room)))
    toned = np.maximum(toned, np.minimum(light, own))
    return target * toned / np.maximum(light, 1e-3)


def smooth_inside(image: np.ndarray, inside: np.ndarray, sigma: float) -> np.ndarray:
    """Blur a picture alone: nothing leaks in from outside."""
    weight = ndimage.gaussian_filter(inside.astype(float), sigma) + 1e-9
    smooth = blur(np.where(inside[..., None], image, 0), sigma) / weight[..., None]
    return np.where(inside[..., None], smooth, 0)


def solve_correction(
    inside: np.ndarray, image: np.ndarray, target: np.ndarray, pull: np.ndarray
) -> np.ndarray:
    """Smooth correction that leans towards the target, more or less strongly.

    Screened Poisson equation: where the pull is weak, the correction only
    continues its surroundings and the picture keeps its own look.
    """
    rows, columns = inside.shape
    count = int(inside.sum())
    number = np.full(inside.shape, -1)
    number[inside] = np.arange(count)
    diagonal = pull[inside].astype(float)
    right = (pull[..., None] * (target - image))[inside].astype(float)
    entries: list[tuple[np.ndarray, np.ndarray]] = []
    for dy, dx in ((0, 1), (1, 0)):
        here = (slice(0, rows - dy), slice(0, columns - dx))
        there = (slice(dy, rows), slice(dx, columns))
        linked = inside[here] & inside[there]
        one, two = number[here][linked], number[there][linked]
        np.add.at(diagonal, one, 1)
        np.add.at(diagonal, two, 1)
        entries += [(one, two), (two, one)]
    row = np.concatenate([a for a, _ in entries] + [np.arange(count)])
    column = np.concatenate([b for _, b in entries] + [np.arange(count)])
    links = sum(len(a) for a, _ in entries)
    values = np.concatenate([np.full(links, -1.0), diagonal])
    matrix = sparse.csc_matrix((values, (row, column)), shape=(count, count))
    result = np.zeros(image.shape)
    result[inside] = splu(matrix).solve(right)
    return result


def contrast_gain(before: np.ndarray, after: np.ndarray) -> np.ndarray:
    gain = (np.maximum(after, 0) + CONTRAST_FLOOR) / (before + CONTRAST_FLOOR)
    return np.clip(gain, *CONTRAST_RANGE)


def fit_grid(
    x: np.ndarray, y: np.ndarray, values: np.ndarray, columns: int, rows: int
) -> np.ndarray:
    """Values of a small grid, from 0 to 1, whose interpolation gives the samples."""
    left = np.clip(np.floor(x * (columns - 1)).astype(int), 0, columns - 2)
    low = np.clip(np.floor(y * (rows - 1)).astype(int), 0, rows - 2)
    fx, fy = x * (columns - 1) - left, y * (rows - 1) - low
    lines = np.arange(len(x))
    parts = [
        ((1 - fx) * (1 - fy), low * columns + left),
        (fx * (1 - fy), low * columns + left + 1),
        ((1 - fx) * fy, (low + 1) * columns + left),
        (fx * fy, (low + 1) * columns + left + 1),
    ]
    matrix = sparse.csr_matrix(
        (
            np.concatenate([weight for weight, _ in parts]),
            (np.tile(lines, 4), np.concatenate([node for _, node in parts])),
        ),
        shape=(len(x), rows * columns),
    )
    # Nodes outside the piece continue the slope of the others.
    number = np.arange(rows * columns).reshape(rows, columns)
    bends = []
    for a, b, c in (
        (number[:, :-2], number[:, 1:-1], number[:, 2:]),
        (number[:-2], number[1:-1], number[2:]),
    ):
        if a.size:
            line = np.arange(a.size)
            bends.append(
                sparse.csr_matrix(
                    (
                        np.concatenate([np.ones(a.size), np.full(a.size, -2.0), np.ones(a.size)]),
                        (np.tile(line, 3), np.concatenate([a.ravel(), b.ravel(), c.ravel()])),
                    ),
                    shape=(a.size, rows * columns),
                )
            )
    density = len(x) / (rows * columns)
    normal = matrix.T @ matrix + 1e-9 * sparse.identity(rows * columns)
    for bend in bends:
        normal = normal + 0.01 * density * (bend.T @ bend)
    mean = values.mean(axis=0)
    solved = spsolve(normal.tocsc(), matrix.T @ (values - mean))
    return (solved.reshape(rows * columns, -1) + mean).reshape(rows, columns, -1)


@dataclass
class Entry:
    """Everything the viewer needs to blend one picture or part of a survey."""

    slot: str
    frame: Frame
    alpha: np.ndarray
    #: Part of the frame covered by the grid: left, bottom, right, top.
    box: tuple[float, float, float, float]
    #: Correction then local level, red green blue: rows x columns x 6.
    grid: np.ndarray
    #: Record of picture_catalog.py, None for a survey.
    picture: dict[str, Any] | None = None


def read_grid(grid: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Bilinear values at positions from 0 to 1."""
    rows, columns = grid.shape[:2]
    column = np.clip(x, 0, 1) * (columns - 1)
    row = np.clip(y, 0, 1) * (rows - 1)
    left = np.minimum(column.astype(int), columns - 2)
    low = np.minimum(row.astype(int), rows - 2)
    fx, fy = column - left, row - low
    if grid.ndim == 3:
        fx, fy = fx[..., None], fy[..., None]
    return (
        grid[low, left] * (1 - fx) * (1 - fy)
        + grid[low, left + 1] * fx * (1 - fy)
        + grid[low + 1, left] * (1 - fx) * fy
        + grid[low + 1, left + 1] * fx * fy
    )


def alpha_at(alpha: np.ndarray, frame: Frame, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    x, y = frame.project(lon, lat)
    known = np.isfinite(x) & (np.abs(x) <= 1) & (np.abs(y) <= 1)
    x, y = np.where(known, x, 0), np.where(known, y, 0)
    return np.where(known, read_grid(alpha, (x + 1) / 2, (y + 1) / 2), 0)


def apply(entry: Entry, lon: np.ndarray, lat: np.ndarray, pixels: np.ndarray) -> np.ndarray:
    """What the viewer computes: corrected colours, then opacity from 0 to 1."""
    result = np.zeros((*lon.shape, 4))
    alpha = alpha_at(entry.alpha, entry.frame, lon, lat)
    here = alpha > 0
    if here.any():
        x, y = entry.frame.project(lon[here], lat[here])
        left, bottom, right, top = entry.box
        values = read_grid(entry.grid, (x - left) / (right - left), (y - bottom) / (top - bottom))
        correction, level = values[:, :3], values[:, 3:]
        source = np.where(pixels[here][:, 3:] > 128, pixels[here][:, :3], level)
        after = level + correction
        gain = contrast_gain(level, after) * BOLDNESS.get(entry.slot, 1.0)
        shown = after + gain * (source - level)
        result[here, :3] = np.clip(shown, 0, 255)
    result[..., 3] = alpha
    return result


def pan_starrs_relief(pixels: np.ndarray, pixel_arcsec: float) -> np.ndarray:
    """Nebula seen by Pan-STARRS in the tones of DSS2, see sharpen/recipe.ts."""
    colours = pixels[..., :3].astype(float)
    green = np.maximum(0, colours[..., 1] - np.maximum(colours[..., 0], colours[..., 2]))
    colours[..., 1] -= green
    light = np.arcsinh(colours.mean(axis=-1) / 30) / math.asinh(255 / 30)
    # Its black patches are mostly a sky level subtracted twice: never quite black.
    light = np.hypot(light, 0.3)
    wide = blur(light, 8 / pixel_arcsec)
    fine = blur(light, 2 / pixel_arcsec)
    tone = 0.2 + 0.34 * wide + 0.24 * fine + 0.35 * (light - fine)
    stops = np.array([0, 0.25, 0.5, 0.75, 1.0])
    palette = np.array(
        [[14, 13, 16], [66, 60, 64], [136, 117, 110], [205, 180, 158], [255, 240, 224]], float
    )
    return np.stack([np.interp(tone, stops, palette[:, c]) for c in range(3)], axis=-1)


def clean_patch(pixels: np.ndarray, pixel_arcsec: float) -> np.ndarray:
    """Survey without the pierced cores of its stars nor its loud colours.

    The viewer does the same, see seamless/patch.ts.
    """
    colours = pixels[..., :3].astype(float)
    lowest = colours.min(axis=-1)
    # Closer than that, a core is less than two pixels wide: nothing is seen.
    if pixel_arcsec < 1.7:
        around = blur(lowest, PIERCED_CORE / pixel_arcsec)
        pierced = (lowest < 30) & (around > 50)
        # The compression has filled the smallest ones a little: they are left magenta.
        magenta = colours[..., [0, 2]].min(axis=-1) - colours[..., 1] > 50
        pierced |= magenta & (lowest < 0.65 * around) & (around > 200)
        reach = max(1, round(0.8 / pixel_arcsec))
        hole = ndimage.maximum_filter(pierced.astype(float), 2 * reach + 1)
        hole = np.clip(1.4 * blur(hole, 0.6), 0, 1)
        reach = max(1, round(1.6 / pixel_arcsec))
        rim = 0.95 * ndimage.maximum_filter(lowest, 2 * reach + 1)
        colours += (np.maximum(colours, rim[..., None]) - colours) * hole[..., None]
    light = colours.mean(axis=-1, keepdims=True)
    tint = 0.6 * (colours - light)
    strongest = np.abs(tint).max(axis=-1, keepdims=True)
    tint *= LOUDEST_TINT * np.tanh(strongest / LOUDEST_TINT) / np.maximum(strongest, 1e-3)
    return np.concatenate([light + tint, pixels[..., 3:]], axis=-1)


def patch_defects(
    pixels: np.ndarray, burnt: np.ndarray, surroundings: float, pixel_arcsec: float
) -> np.ndarray:
    """Gaps of a survey, pierced hearts of its brightest stars, patches of a strange colour."""
    colours = pixels[..., :3].astype(float)
    highest, lowest = colours.max(axis=-1), colours.min(axis=-1)
    light = colours.mean(axis=-1)

    def wide(defect: np.ndarray) -> np.ndarray:
        return ndimage.uniform_filter(defect.astype(float), 9) > 0.6

    tint = blur(colours - light[..., None], 3)
    usual = np.median(tint[burnt], axis=0) if burnt.any() else 0.0
    missing = (pixels[..., 3] < 128) | (highest <= 2)
    pure = (highest > 200) & (lowest < 30)
    strange = np.abs(tint - usual).max(axis=-1) > 30
    # Small dark gaps between the stars are the sky, but not in a burnt area.
    dark = (light < np.clip(0.7 * surroundings, 20, 60)) | (lowest < 20)
    width = min(5, round(4 / pixel_arcsec))
    if width > 0:
        dark = ndimage.binary_opening(dark, iterations=width)
    # The heart of a bright star, wider than what clean_patch repairs.
    pierced = (lowest < 30) & (blur(lowest, max(5 / pixel_arcsec, 1.5)) > 75)
    if pixel_arcsec < 1.7:
        pierced = ndimage.binary_opening(pierced)
    return wide(missing) | wide(pure) | strange | (dark & burnt) | pierced


def melts(
    background: np.ndarray, patch: np.ndarray, alpha: np.ndarray, pixel_arcsec: float
) -> bool:
    """Stars hide the step at the border of a patch, the smooth glow of a nebula does not."""
    border = alpha * (1 - alpha)
    glow = blur(background, 2 * BURNT_GRAIN / pixel_arcsec)
    other = blur(patch, 2 * BURNT_GRAIN / pixel_arcsec)

    def at_border(values: np.ndarray) -> float:
        return float((values.mean(axis=-1) * border).sum() / max(border.sum(), 1e-6))

    step = at_border(np.abs(glow - other))
    grain = at_border(np.abs(background - glow))
    return step < 30 or grain > 0.2 * step


@dataclass
class Halo:
    """Around a group, where the relief of Pan-STARRS replaces a burnt DSS2."""

    frame: Frame
    strength: np.ndarray


class Workshop:
    """Blends pictures one after the other, each over what lies underneath."""

    def __init__(self, fetch: Fetch, surveys: dict[str, DeepSurvey]) -> None:
        self.fetch = fetch
        self.surveys = surveys

    def background(
        self,
        lon: np.ndarray,
        lat: np.ndarray,
        pixel_arcsec: float,
        below: Sequence[Entry],
        halos: Sequence[Halo],
    ) -> np.ndarray:
        root, extension, finest = DSS2
        order = order_for(pixel_arcsec, finest)
        image = sample(self.fetch, root, extension, order, lon, lat)[..., :3].astype(float)
        for halo in halos:
            strength = alpha_at(halo.strength, halo.frame, lon, lat)
            if strength.any():
                root, extension, finest = PAN_STARRS
                seen = sample(self.fetch, root, extension, order, lon, lat)
                relief = pan_starrs_relief(seen, pixel_arcsec)
                image += (relief - image) * strength[..., None]
        for entry in below:
            if not alpha_at(entry.alpha, entry.frame, lon, lat).any():
                continue
            if entry.picture is None:
                pixels = self.survey_pixels(entry.slot, pixel_arcsec, lon, lat)
            else:
                pixels = self.picture_pixels(entry.picture, entry.frame, lon, lat)
            blended = apply(entry, lon, lat, pixels)
            image += (blended[..., :3] - image) * blended[..., 3:]
        return image

    def survey_pixels(
        self, slot: str, pixel_arcsec: float, lon: np.ndarray, lat: np.ndarray
    ) -> np.ndarray:
        if slot in PATCH_SURVEYS:
            root, extension, finest = PATCH_SURVEYS[slot]
            order = order_for(pixel_arcsec, finest)
            pixels = sample(self.fetch, root, extension, order, lon, lat)
            return clean_patch(pixels, pixel_arcsec)
        order = order_for(pixel_arcsec, FINEST_ORDER)
        pixels = sample(self.fetch, self.surveys[slot].url, "png", order, lon, lat)
        if slot == "euclid-dr1":
            # This survey paints its missing areas in opaque white.
            white = (pixels[..., :3] == 255).all(axis=-1)
            pixels[ndimage.binary_opening(white, iterations=2)] = 0
        return pixels

    def picture_pixels(
        self, picture: dict[str, Any], frame: Frame, lon: np.ndarray, lat: np.ndarray
    ) -> np.ndarray:
        """Pixels of the preview of a picture, at its measured place."""
        address = f"{AGENCIES[picture['site']].images}/screen/{picture['id']}.jpg"
        image = read_pixels(self.fetch(address))
        result = np.zeros((*lon.shape, 4), dtype=np.float32)
        if image is None:
            return result
        across, down = picture["across"], picture["down"]
        placement = Placement(frame.ra, frame.dec, frame.half, across, down, 0, 0.0, 0.0, "")
        place = picture_place(placement, lon, lat)
        height, width = image.shape[:2]
        inside = ((place >= 0) & (place < 1)).all(axis=-1)
        columns = np.clip((place[inside][:, 0] * width).astype(int), 0, width - 1)
        rows = np.clip((place[inside][:, 1] * height).astype(int), 0, height - 1)
        result[inside] = image[rows, columns]
        return result

    def observed(
        self, picture: dict[str, Any], frame: Frame
    ) -> tuple[np.ndarray, np.ndarray, float] | None:
        """Pixels of a picture, which ones are of any use, and its size in pixels."""
        lon, lat = frame.sky(*frame.grid(PICTURE_RASTER))
        pixels = self.picture_pixels(picture, frame, lon, lat)
        observed = pixels[..., 3] > 128
        size = math.sqrt(observed.sum())
        observed &= ~empty_border(pixels[..., :3], observed)
        observed = ndimage.binary_opening(observed)
        if observed.sum() < 0.1 * size**2 or size < 12:
            return None
        return pixels, observed, size

    def blend(
        self, slot: str, picture: dict[str, Any], below: Sequence[Entry]
    ) -> tuple[Entry, Halo | None] | None:
        frame = Frame(picture["ra"], picture["dec"], picture["half"])
        found = self.observed(picture, frame)
        if found is None:
            return None
        pixels, observed, size = found
        lon, lat = frame.sky(*frame.grid(PICTURE_RASTER))
        pixel = 2 * frame.half / (PICTURE_RASTER - 1) * 3600
        halo = self.halo(frame, observed, size)
        target = self.background(lon, lat, pixel, below, [halo] if halo else [])
        covered = np.zeros(lon.shape)
        for other in below:
            covered = np.maximum(covered, alpha_at(other.alpha, other.frame, lon, lat))
        brightest = BRIGHTEST_TARGET + (BRIGHTEST_PICTURE - BRIGHTEST_TARGET) * covered
        # Black on a black sky cannot be seen: the stars next to it are kept.
        notches = wide_blanks(pixels[..., 3] > 128, observed, size)
        notches &= blur(target.mean(axis=-1), 3) > DARK_BACKGROUND
        entry = self.correct(
            slot, frame, pixels, observed, size, target, brightest[..., None], notches
        )
        # The viewer reads the opacity between the nodes: those around a black
        # area must be at zero, or a trace of it would show on a bright background.
        nodes = len(entry.alpha)
        reach = 2 * math.ceil((PICTURE_RASTER - 1) / (nodes - 1)) + 1
        places = np.rint(np.linspace(0, PICTURE_RASTER - 1, nodes)).astype(int)
        entry.alpha[ndimage.maximum_filter(notches, reach)[np.ix_(places, places)]] = 0
        entry.picture = picture
        return entry, halo

    def correct(
        self,
        slot: str,
        frame: Frame,
        pixels: np.ndarray,
        observed: np.ndarray,
        size: float,
        background: np.ndarray,
        brightest: np.ndarray | float = BRIGHTEST_TARGET,
        damaged: np.ndarray | None = None,
    ) -> Entry:
        """Grids of one picture whose typical side is given in raster pixels."""
        filled, alpha, correction, level = self.solve(
            slot, frame, pixels, observed, size, background, brightest, damaged
        )
        return self.entry(slot, frame, filled, alpha, correction, level, size, 0.05 * size)

    def solve(
        self,
        slot: str,
        frame: Frame,
        pixels: np.ndarray,
        observed: np.ndarray,
        size: float,
        background: np.ndarray,
        brightest: np.ndarray | float,
        damaged: np.ndarray | None,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        """On the raster: where the picture is, its opacity, correction and level."""
        count = len(observed)
        # Narrow gaps between two halves of a picture are filled.
        reach = max(2, int(0.05 * size))
        filled = ndimage.binary_closing(np.pad(observed, reach + 2), iterations=reach)
        filled = filled[reach + 2 : -reach - 2, reach + 2 : -reach - 2] | observed
        filled = ndimage.binary_fill_holes(filled)
        if damaged is not None:
            filled &= ~damaged
        rows, columns = ndimage.distance_transform_edt(
            ~observed, return_distances=False, return_indices=True
        )
        image = pixels[..., :3].astype(float)[rows, columns]
        close = smooth_inside(image, filled, 2.0)
        depth = ndimage.distance_transform_edt(np.pad(filled, 1))[1:-1, 1:-1]
        own = smooth_inside(image, filled, 0.06 * size)
        target = calm(blur(background, 0.06 * size), own.mean(axis=-1, keepdims=True), brightest)
        border = min(size, WIDEST_BORDER_DEG / frame.half * (count - 1) / 2)
        pull = np.full(filled.shape, PULL / (INNER_REACH * size) ** 2)
        pull += np.exp(-depth / (EDGE_REACH * border)) / (0.13 * border) ** 2
        # Pure white teaches nothing: the core of a galaxy keeps its own look.
        white = smoothstep((blur(background.min(axis=-1), 0.03 * size) - 170) / 60)
        if slot == "panorama":
            pull *= 1 - 0.998 * white
        correction = solve_correction(filled, close, target, pull)
        # A panorama shows whole galaxies next to its own: each has its level.
        sharpness = 0.02 if slot == "panorama" else 0.05
        level = smooth_inside(image, filled, max(2.0, sharpness * size))
        lift = SHADOW_LIFT * np.maximum(0, HIGHLIGHT - level.max(axis=-1, keepdims=True))
        if slot != FOLLOWER:
            correction = np.minimum(correction, lift)
        if slot in OWN_HUES:
            # Lighter or darker, but not tinted: white stars stay white.
            light = level.mean(axis=-1, keepdims=True)
            change = correction.mean(axis=-1, keepdims=True)
            correction = level * np.maximum(change / (light + 1), -0.95)
        grain = (image.mean(axis=-1) - blur(image.mean(axis=-1), 0.01 * size + 2))[observed]
        starry = float(grain.std() / (image[observed].mean() + 5))
        fade = self.fade(filled, depth, border, level + correction, background, starry)
        if slot == "panorama":
            # Next to pure white, whatever is known of the galaxy is worth showing.
            fade += (np.clip(depth / (0.1 * border), 0, 1) - fade) * white
        return filled, smoothstep(fade) * filled, correction, level

    def panorama(self, slot: str, picture: dict[str, Any], below: Sequence[Entry]) -> list[Entry]:
        """Parts of a very wide mosaic, corrected together: no seam between them."""
        whole = Frame(picture["ra"], picture["dec"], picture["half"])
        lon, lat = whole.sky(*whole.grid(panorama_raster(whole)))
        pixels = self.panorama_pixels(picture, whole, lon, lat)
        parts = self.cut(slot, whole, pixels, PANORAMA_FIELD_DEG, BRIGHTEST_STARLIGHT, below)
        for part in parts:
            part.picture = {**picture, **placed_in(picture, whole, part.frame)}
        return parts

    def follower(self, slot: str, whole: Frame, below: Sequence[Entry]) -> list[Entry]:
        """The same for a finer survey laid on it, except where it is burnt."""
        lon, lat = whole.sky(*whole.grid(panorama_raster(whole)))
        pixels = self.survey_pixels(slot, PANORAMA_PIXEL_ARCSEC, lon, lat)
        glow = blur(pixels[..., :3].max(axis=-1), 60 / PANORAMA_PIXEL_ARCSEC)
        # Where it is almost black, the steps between its fields would show.
        pixels[(glow > BRIGHTEST_FOLLOWER) | (glow < DARKEST_FOLLOWER)] = 0
        # The same picture three times larger, for its slits.
        finer = 3
        count = finer * (len(lon) - 1) + 1
        pixel = PANORAMA_PIXEL_ARCSEC / finer
        light = np.zeros((count, count), dtype=np.float32)
        x, y = whole.grid(count)
        for rows in np.array_split(np.arange(count), 8):
            seen = self.survey_pixels(slot, pixel, *whole.sky(x[rows], y[rows]))
            light[rows] = np.where(seen[..., 3] > 128, seen[..., :3].min(axis=-1), 0)
        blank = ndimage.maximum_filter(blank_areas(light, pixel), 2 * finer + 1)
        pixels[blank[::finer, ::finer]] = 0
        return self.cut(slot, whole, pixels, FOLLOWER_FIELD_DEG, 255.0, below)

    def cut(
        self,
        slot: str,
        whole: Frame,
        pixels: np.ndarray,
        size_deg: float,
        brightest: float,
        below: Sequence[Entry],
    ) -> list[Entry]:
        count = len(pixels)
        lon, lat = whole.sky(*whole.grid(count))
        observed = pixels[..., 3] > 128
        size = size_deg / whole.half * (count - 1) / 2
        background = self.background(lon, lat, PANORAMA_PIXEL_ARCSEC, below, [])
        filled, *values = self.solve(
            slot, whole, pixels, observed, size, background, brightest, ~observed
        )
        step = 2 * PART_CORE * PART_HALF_DEG / whole.half * 0.98
        steps = np.arange(math.ceil(1 / step) + 1) * step
        places = np.concatenate([-steps[:0:-1], steps])
        parts: list[Entry] = []
        for north in places:
            for east in places:
                ra, dec = whole.sky(np.array(east), np.array(north))
                frame = Frame(float(ra), float(dec), PART_HALF_DEG)
                part = self.part_of(slot, frame, whole, filled, *values)
                if part is not None:
                    parts.append(part)
        return parts

    def part_of(
        self,
        slot: str,
        frame: Frame,
        whole: Frame,
        filled: np.ndarray,
        alpha: np.ndarray,
        correction: np.ndarray,
        level: np.ndarray,
    ) -> Entry | None:
        """What a frame shows of a panorama. Identical parts may overlap unseen."""
        x, y = frame.grid(PART_RASTER)
        across, up = whole.project(*frame.sky(x, y))
        known = (np.abs(across) <= 1) & (np.abs(up) <= 1)
        place = (across + 1) / 2, (up + 1) / 2
        inside = known & (read_grid(filled.astype(float), *place) > 0.5)
        reach = np.maximum(np.abs(x), np.abs(y))
        window = smoothstep((0.99 - reach) / (0.99 - PART_CORE))
        opacity = np.where(inside, read_grid(alpha, *place), 0) * window
        if (opacity > 0.02).sum() < 50:
            return None
        size = PART_DETAIL_DEG / frame.half * (PART_RASTER - 1) / 2
        return self.entry(
            slot,
            frame,
            inside,
            opacity,
            read_grid(correction, *place),
            read_grid(level, *place),
            size,
            1.0,
        )

    def panorama_pixels(
        self, picture: dict[str, Any], frame: Frame, lon: np.ndarray, lat: np.ndarray
    ) -> np.ndarray:
        """Mean colours of a panorama, transparent wherever no camera looked."""
        pyramid = Pyramid(*picture["size"], picture["halving"])
        wanted = PANORAMA_PIXEL_ARCSEC / 3
        scales = [picture["scale"] * picture["size"][0] / width for width, _ in pyramid.levels]
        level = next((n for n, scale in enumerate(scales) if scale <= wanted), len(scales) - 1)
        width, height = pyramid.levels[level]
        root = f"{AGENCIES[picture['site']].images}/zoomable/{picture['id']}"
        image = np.zeros((height, width, 3), dtype=np.float32)

        def draw(place: tuple[int, int]) -> None:
            column, row = place
            tile = read_pixels(self.fetch(f"{root}/{pyramid.address(level, column, row)}"))
            if tile is None:
                raise ValueError(f"{picture['id']}: tile {level}-{column}-{row} is missing")
            corner = np.s_[256 * row : 256 * (row + 1), 256 * column : 256 * (column + 1)]
            image[corner] = tile[: image[corner].shape[0], : image[corner].shape[1], :3]

        tiles = [(c, r) for r in range(-(-height // 256)) for c in range(-(-width // 256))]
        with ThreadPoolExecutor(6) as executor:
            list(executor.map(draw, tiles))
        reach = max(1, round(PANORAMA_PIXEL_ARCSEC / scales[level]))
        blank = ndimage.maximum_filter(blank_areas(image.max(axis=-1), scales[level]), reach)
        mean = np.stack(
            [ndimage.uniform_filter(plane, reach) for plane in np.moveaxis(image, -1, 0)], axis=-1
        )
        across, down = picture["across"], picture["down"]
        placement = Placement(frame.ra, frame.dec, frame.half, across, down, 0, 0.0, 0.0, "")
        place = picture_place(placement, lon, lat)
        inside = ((place >= 0) & (place < 1)).all(axis=-1)
        columns = np.clip((place[inside][:, 0] * width).astype(int), 0, width - 1)
        rows = np.clip((place[inside][:, 1] * height).astype(int), 0, height - 1)
        result = np.zeros((*lon.shape, 4), dtype=np.float32)
        result[inside, :3] = mean[rows, columns]
        result[inside, 3] = np.where(blank[rows, columns], 0, 255)
        return result

    @staticmethod
    def entry(
        slot: str,
        frame: Frame,
        filled: np.ndarray,
        alpha: np.ndarray,
        correction: np.ndarray,
        level: np.ndarray,
        size: float,
        finest: float,
    ) -> Entry:
        """Small grids: ten cells for the colours across a size, the opacity is finer."""
        count = len(filled)
        x, y = frame.grid(count)
        row, column = np.nonzero(filled)
        left, right = x[row, column].min(), x[row, column].max()
        bottom, top = y[row, column].min(), y[row, column].max()
        cell = 0.1 * size * 2 / (count - 1)
        if len(row) > 30_000:
            chosen = np.random.default_rng(0).choice(len(row), 30_000, replace=False)
            row, column = row[chosen], column[chosen]
        grid = fit_grid(
            (x[row, column] - left) / (right - left),
            (y[row, column] - bottom) / (top - bottom),
            np.concatenate([correction[row, column], level[row, column]], axis=1),
            int(np.clip(math.ceil((right - left) / cell) + 1, 3, 28)),
            int(np.clip(math.ceil((top - bottom) / cell) + 1, 3, 28)),
        )
        nodes = int(np.clip(math.ceil((count - 1) / finest), 20, 240))
        node_x, node_y = np.meshgrid(np.linspace(0, 1, nodes), np.linspace(0, 1, nodes))
        opacity = np.clip(read_grid(alpha, node_x, node_y), 0, 1)
        return Entry(slot, frame, opacity, (left, bottom, right, top), grid)

    @staticmethod
    def fade(
        filled: np.ndarray,
        depth: np.ndarray,
        size: float,
        corrected: np.ndarray,
        background: np.ndarray,
        starry: float,
    ) -> np.ndarray:
        """From 0 on the border to 1 inside, without the shape of a frame.

        A dark picture on a bright nebula needs more: a wider and rounder fade,
        which lasts longer where the picture looks like what surrounds it.
        """
        light = blur(np.where(filled, corrected.mean(axis=-1), 0), 0.04 * size)
        light /= blur(filled.astype(float), 0.04 * size) + 1e-6
        around = blur(background.mean(axis=-1), 0.06 * size)
        border = filled & (depth < 0.3 * size)
        gap = np.abs(light - around)
        contrast = float(smoothstep((np.median(gap[border]) - 25) / 60))
        # The dark sky between the stars of a cluster is everywhere unlike a burnt
        # background: round, but no smaller.
        shrink = 0.0 if starry > 0.3 else contrast
        fade = np.clip(depth / ((FEATHER + 0.16 * shrink) * size), 0, 1)
        # The blurred outline has no corner: neither has the fade.
        # Sharp stars over a blurred field would draw it, whatever the contrast.
        reach = (0.25 if starry > 0.3 else 0.09 + 0.11 * contrast) * size
        margin = int(3 * reach) + 2
        rounded = blur(np.pad(filled, margin).astype(float), reach)
        rounded = rounded[margin:-margin, margin:-margin]
        fade = np.minimum(fade, np.clip((rounded - 0.5) * 2.2, 0, 1))
        if shrink > 0:
            low, high = np.percentile(gap[border], [15, 85])
            likeness = np.clip((high - gap) / max(high - low, 1e-3), 0, 1)
            fade = np.clip(fade * (1 + shrink * (0.9 * likeness - 0.4)), 0, 1)
        fade = blur(fade, 0.03 * size)
        return np.minimum(fade, np.clip((depth - 1.5) / max(3.0, 0.04 * size), 0, 1))

    def halo(self, frame: Frame, observed: np.ndarray, side: float) -> Halo | None:
        """Only around pictures laid on a burnt background that Pan-STARRS can replace."""
        if frame.dec <= PAN_STARRS_LIMIT_DEG:
            return None
        size = side * 2 / (len(observed) - 1) * frame.half
        around = Frame(frame.ra, frame.dec, frame.half + 1.3 * size)
        count = 300
        x, y = around.grid(count)
        sky = around.sky(x, y)
        step = 2 * around.half / (count - 1) * 3600
        burnt = burnt_areas(self.background(*sky, step, [], []), step)
        inner_x, inner_y = frame.project(*sky)
        inside = (np.abs(inner_x) < 1) & (np.abs(inner_y) < 1)
        place = (inner_x[inside] + 1) / 2, (inner_y[inside] + 1) / 2
        near = np.zeros(x.shape, dtype=bool)
        near[inside] = read_grid(observed.astype(float), *place) > 0.5
        if not near.any():
            return None
        distance = ndimage.distance_transform_edt(~near) * step / 3600 / size
        ring = distance < 0.4
        root, extension, finest = PAN_STARRS
        order = order_for(step, finest)
        seen = sample(self.fetch, root, extension, order, *sky)
        light = seen[..., :3].mean(axis=-1)
        usable = ndimage.binary_closing(seen[..., :3].max(axis=-1) > 3, iterations=2)
        # Pan-STARRS must show a nebula there: star clusters and galaxies are
        # better left alone, it only has a flat glow to offer.
        if burnt[ring].mean() < 0.6 or usable[ring].mean() < 0.9:
            return None
        if np.median(light[ring]) < 45:
            return None
        relief = pan_starrs_relief(seen, step).mean(axis=-1)
        smooth = blur(relief, 2)
        clouds = smooth - blur(relief, 0.05 * count)
        if clouds[ring].std() < (relief - smooth)[ring].std():
            return None
        strength = burnt * np.exp(-((distance / 0.55) ** 2)) * blur(usable.astype(float), 3)
        nodes = 72
        node_x, node_y = np.meshgrid(np.linspace(0, 1, nodes), np.linspace(0, 1, nodes))
        edge = np.minimum(1 - np.abs(x), 1 - np.abs(y))
        strength *= smoothstep(edge / 0.15)
        return Halo(around, np.clip(read_grid(strength, node_x, node_y), 0, 1))

    def patch(self, picture: dict[str, Any], others: Sequence[Entry]) -> Entry | None:
        """Another survey under a picture, where it leaves a burnt DSS2 in sight.

        Star clusters and the cores of galaxies are a white stain in DSS2, and the
        picture laid over them would be surrounded by a white ring.
        """
        inner = Frame(picture["ra"], picture["dec"], picture["half"])
        found = self.observed(picture, inner)
        if found is None:
            return None
        _, observed, side = found
        depth = ndimage.distance_transform_edt(np.pad(observed, 1))[1:-1, 1:-1]
        shown = smoothstep(depth / (FEATHER * side))
        size = max(side * 2 / (PICTURE_RASTER - 1) * inner.half, SMALLEST_PATCH_DEG)
        frame = Frame(inner.ra, inner.dec, inner.half + PATCH_REACH * size)
        count = 500
        lon, lat = frame.sky(*frame.grid(count))
        pixel = 2 * frame.half / (count - 1) * 3600
        background = self.background(lon, lat, pixel, [], [])
        alpha = self.stain(background, alpha_at(shown, inner, lon, lat), size, pixel)
        left = alpha.copy()
        for other in others:
            left *= 1 - alpha_at(other.alpha, other.frame, lon, lat)
        hidden = alpha_at(shown, inner, lon, lat)

        def is_useful(replaced: np.ndarray) -> bool:
            return (replaced * (1 - hidden)).sum() > SMALLEST_GAIN * max((hidden > 0).sum(), 1)

        zone = (left > 0.3) & (hidden < 0.95)
        # In a very wide field, a survey shows nothing but its countless stars.
        if pixel > WIDEST_PATCH_PIXEL or not is_useful(left) or not zone.any():
            return None
        if self.halo(inner, observed, side) is not None:
            return None
        around = float(np.median(background.mean(axis=-1)[(alpha < 0.05) & (hidden == 0)]))
        slot = "patch-north" if frame.dec > PAN_STARRS_LIMIT_DEG else "patch-south"
        root, extension, finest = PATCH_SURVEYS[slot]
        seen = sample(self.fetch, root, extension, order_for(pixel, finest), lon, lat)
        darkest = seen[..., :3].min(axis=-1)
        defects = patch_defects(seen, alpha > 0.9, around, pixel)
        white = ndimage.uniform_filter((darkest > 248).astype(float), 9) > 0.6
        blind = np.median(seen[..., :3].mean(axis=-1)[zone]) < around + 5
        if defects[zone].mean() > 0.1 or white[zone].mean() > 0.2 or blind:
            return None
        reach = max(1, round(10 / pixel))
        damaged = ndimage.binary_dilation(defects, iterations=reach).astype(float)
        sound = 1 - blur(damaged, 0.5 * reach)
        # Where it only sees its own noise, cut at zero.
        noise = blur((darkest < 8).astype(float), BURNT_GRAIN / pixel)
        sound *= 1 - smoothstep((noise - 0.03) / 0.09)
        if not is_useful(left * sound):
            return None
        pixels = clean_patch(seen, pixel)
        patch = self.match_patch(slot, frame, pixels[..., :3], background, alpha * sound, pixel)
        result = apply(patch, lon, lat, pixels)[..., :3]
        return patch if melts(background, result, alpha * sound, pixel) else None

    def panorama_patches(self, picture: dict[str, Any]) -> list[Entry]:
        """Where pure white remains along the outline of a panorama of a galaxy."""
        whole = Frame(picture["ra"], picture["dec"], picture["half"])
        count = panorama_raster(whole)
        lon, lat = whole.sky(*whole.grid(count))
        observed = self.panorama_pixels(picture, whole, lon, lat)[..., 3] > 128
        distance = ndimage.distance_transform_edt(~observed) * PANORAMA_PIXEL_ARCSEC
        background = self.background(lon, lat, PANORAMA_PIXEL_ARCSEC, [], [])
        white = blur(background.min(axis=-1), 2) > WHITE
        labels, _ = ndimage.label(ndimage.binary_dilation(white & ~observed, iterations=5))
        patches = []
        for number, zone in enumerate(ndimage.find_objects(labels), 1):
            area = (white & ~observed & (labels == number)).sum() * PANORAMA_PIXEL_ARCSEC**2
            close = distance[zone][labels[zone] == number].min() == 0
            if not close or area < SMALLEST_WHITE_ARCSEC**2:
                continue
            north, east = ((part.start + part.stop - 1) / (count - 1) - 1 for part in zone)
            half = max(part.stop - part.start for part in zone) / (count - 1) * whole.half
            ra, dec = whole.sky(np.array(east), np.array(north))
            frame = Frame(float(ra), float(dec), half + WHITE_MARGIN_DEG)
            patch = self.white_patch(frame, whole, distance)
            if patch is not None:
                patches.append(patch)
        return patches

    def white_patch(self, frame: Frame, whole: Frame, distance: np.ndarray) -> Entry | None:
        """Another survey, made as bright as what surrounds a white stain."""
        count = 400
        x, y = frame.grid(count)
        lon, lat = frame.sky(x, y)
        pixel = 2 * frame.half / (count - 1) * 3600
        background = self.background(lon, lat, pixel, [], [])
        alpha = smoothstep((blur(background.min(axis=-1), BURNT_GRAIN / pixel) - 175) / 55)
        # Under the panorama, no further than its fade.
        away = alpha_at(distance, whole, lon, lat)
        inside = ndimage.distance_transform_edt(away <= 0) * pixel
        alpha *= smoothstep((WHITE_REACH_ARCSEC - np.maximum(away, inside)) / 60)
        alpha *= smoothstep((1 - np.maximum(np.abs(x), np.abs(y))) / 0.15)
        slot = "patch-sloan"
        pixels = self.survey_pixels(slot, pixel, lon, lat)[..., :3]
        if (pixels.max(axis=-1)[alpha > 0.05] <= 3).any():
            return None
        return self.match_patch(slot, frame, pixels, background, alpha, pixel, as_bright=True)

    @staticmethod
    def stain(
        background: np.ndarray, shown: np.ndarray, size: float, pixel_arcsec: float
    ) -> np.ndarray:
        """How burnt the background is, only in the stains that touch a picture."""
        burnt = smoothstep((blur(background.min(axis=-1), BURNT_GRAIN / pixel_arcsec) - 90) / 80)
        near = ndimage.binary_dilation(shown > 0.02, iterations=max(1, int(15 / pixel_arcsec)))
        labels, number = ndimage.label(burnt > 0.2)
        touched = np.isin(np.arange(number + 1), labels[near])
        touched[0] = False
        kept = ndimage.binary_dilation(touched[labels], iterations=3)
        burnt = burnt * np.clip(1.2 * blur(kept.astype(float), 3), 0, 1)
        far = ndimage.distance_transform_edt(shown < 0.3) * pixel_arcsec / 3600 / size
        # Nebulae may be burnt much further away.
        return blur(burnt, BURNT_GRAIN / pixel_arcsec) * smoothstep((PATCH_REACH - far) / 0.6)

    def match_patch(
        self,
        slot: str,
        frame: Frame,
        pixels: np.ndarray,
        background: np.ndarray,
        alpha: np.ndarray,
        pixel_arcsec: float,
        as_bright: bool = False,
    ) -> Entry:
        """The patch keeps its own look, in the shade and at the level of its border."""
        size = math.sqrt((alpha > 0.05).sum())
        border = alpha * (1 - alpha) + 1e-4 * (alpha > 0.02)
        weight = blur(border, 0.15 * size)[..., None] + 1e-12
        outside = blur(background * border[..., None], 0.15 * size) / weight
        inside = blur(pixels * border[..., None], 0.15 * size) / weight
        light = outside.mean(axis=-1, keepdims=True)
        shade = np.clip((outside + 1) / (light + 1), 0.6, 1.4)
        seen = inside.mean(axis=-1, keepdims=True)
        # Even its border is a little burnt: slightly darker is closer to the truth.
        change = 0.93 * light - seen if as_bright else np.clip(0.6 * (light - seen), -25, 30)
        level = blur(pixels, 0.05 * size)
        own = level.mean(axis=-1, keepdims=True)
        after = np.clip(own + change * np.clip((BRIGHTEST_PICTURE - own) / 60, 0, 1), 0, 235)
        filled = ndimage.binary_dilation(alpha > 0.002, iterations=2)
        finest = 1.2 * BURNT_GRAIN / pixel_arcsec
        return self.entry(
            slot, frame, filled, alpha, after * shade - level, level, size, finest
        )

    def survey_part(
        self, slot: str, below: Sequence[Entry], frame: Frame, size_deg: float
    ) -> Entry | None:
        """Part of a survey: only its border and its level matter."""
        count = 560
        x, y = frame.grid(count)
        lon, lat = frame.sky(x, y)
        pixel = 2 * frame.half / (count - 1) * 3600
        pixels = self.survey_pixels(slot, pixel, lon, lat)
        observed = ndimage.binary_opening(pixels[..., 3] > 128)
        damaged = None
        if slot == "euclid-dr1":
            # The last arcminute is seen by few exposures and full of noise.
            observed = ndimage.binary_erosion(observed, iterations=3, border_value=1)
        if slot in EUCLID_DAMAGE:
            finer = 4
            sky = frame.sky(*frame.grid(finer * (count - 1) + 1))
            closer = self.survey_pixels(slot, pixel / finer, *sky)
            seen = closer[..., 3] > 128
            # The border of a gap, even a narrow one, is full of cosmic rays.
            gaps = ndimage.binary_opening(~seen, iterations=2)
            damaged = EUCLID_DAMAGE[slot](closer[..., :3], seen)
            damaged |= ndimage.binary_dilation(gaps, iterations=12)
            damaged = ndimage.maximum_filter(damaged, finer + 1)[::finer, ::finer]
            observed &= ~damaged
        if observed.sum() < 50:
            return None
        size = size_deg / frame.half * (count - 1) / 2
        background = self.background(lon, lat, pixel, below, [])
        brightest = BRIGHTEST_STARLIGHT if slot in STARLIGHT else BRIGHTEST_TARGET
        return self.correct(
            slot, frame, pixels, observed, size, background, brightest, damaged
        )


def panorama_raster(whole: Frame) -> int:
    return math.ceil(2 * whole.half * 3600 / PANORAMA_PIXEL_ARCSEC) + 1


def placed_in(picture: dict[str, Any], whole: Frame, part: Frame) -> dict[str, list[float]]:
    """The place of a picture, as polynomials of the place in a smaller frame."""
    x, y = part.grid(12)
    placement = Placement(
        whole.ra, whole.dec, whole.half, picture["across"], picture["down"], 0, 0.0, 0.0, ""
    )
    place = picture_place(placement, *part.sky(x, y)).reshape(-1, 2)
    nodes = np.stack([x.ravel(), y.ravel()], axis=-1)
    solution = np.linalg.lstsq(terms(nodes, 3), place, rcond=None)[0]
    across, down = ([float(f"{value:.9g}") for value in axis] for axis in solution.T)
    return {"across": across, "down": down}


def blank_areas(light: np.ndarray, pixel_arcsec: float) -> np.ndarray:
    """Where a panorama is black around its fields, and the slits that start there."""
    labels, _ = ndimage.label(light <= DARKEST_SKY)
    sizes = np.bincount(labels.ravel()) * pixel_arcsec**2
    sizes[0] = 0
    outside = (sizes > SMALLEST_BLANK_ARCSEC**2)[labels]
    if not outside.any():
        return outside
    # The gap between two detectors: a straight dark line, lost in the noise of the
    # sky for each of its pixels but not for all of them.
    usual = ndimage.median_filter(light, 2 * round(8 / pixel_arcsec) + 1)
    missing = 1 - np.clip(light / np.maximum(usual, 1), 0, 1).astype(np.float32)
    missing[outside] = 0
    reach = max(3, round(SLIT_ARCSEC / 2 / pixel_arcsec))
    darkest = np.zeros_like(missing)
    turns = 4 * reach
    for angle in np.arange(turns) * math.pi / turns:
        steps = np.arange(-reach, reach + 1)
        line = np.zeros((2 * reach + 1, 2 * reach + 1), dtype=np.float32)
        line[
            np.rint(steps * math.sin(angle)).astype(int) + reach,
            np.rint(steps * math.cos(angle)).astype(int) + reach,
        ] = 1
        darkest = np.maximum(darkest, fftconvolve(missing, line / line.sum(), mode="same"))
    near = ndimage.distance_transform_edt(~outside) < LONGEST_SLIT_ARCSEC / pixel_arcsec
    slits = near & ~outside & (darkest > 0.45)
    # Half of a line may already be out of the slit: its end is a little further.
    return outside | ndimage.binary_dilation(slits, iterations=2)


def empty_border(pixels: np.ndarray, observed: np.ndarray) -> np.ndarray:
    """Black or white areas that touch the border: no camera covered them."""
    dark = ndimage.maximum_filter(pixels.max(axis=-1), 5) <= 6
    white = ndimage.minimum_filter(pixels.min(axis=-1), 5) >= 250
    empty = np.zeros(observed.shape, dtype=bool)
    for blank in (dark, white):
        blank = ndimage.binary_opening(blank & observed, iterations=2)
        labels, _ = ndimage.label(np.pad(blank | ~observed, 1, constant_values=True))
        empty |= blank & (labels[1:-1, 1:-1] == labels[0, 0])
    return empty


def wide_blanks(published: np.ndarray, observed: np.ndarray, size: float) -> np.ndarray:
    """Black areas around a picture, up to their corners, without its narrow gaps."""
    reach = max(2, int(0.05 * size))
    blank = np.pad(~observed, reach + 2, constant_values=True)
    wide = ndimage.binary_opening(blank, iterations=reach)
    wide = ndimage.binary_dilation(wide, iterations=reach + 1, mask=blank)
    return wide[reach + 2 : -reach - 2, reach + 2 : -reach - 2] & published


def subtracted_areas(pixels: np.ndarray, observed: np.ndarray) -> np.ndarray:
    """Objects from which Euclid took away more than the sky.

    Its processing takes the glow of a large galaxy for the light of the sky:
    whole panels of it turn green or black. The sky itself has everywhere the
    same level, so whatever is darker betrays them, and the whole object goes.
    So do the outskirts seen in one colour only, full of cosmic rays.
    """
    sky = np.array(EUCLID_SKY)
    values = np.where(observed[..., None], pixels, sky).astype(np.float32)
    calm_values = np.stack([ndimage.median_filter(plane, 3) for plane in np.moveaxis(values, -1, 0)])
    holes = (calm_values < 0.72 * sky[:, None, None]).any(axis=0)
    glow = (np.abs(blur(values, 1.5) - sky) > 6).any(axis=-1)
    labels, number = ndimage.label(glow | holes)
    size = np.bincount(labels[holes], minlength=number + 1)
    size[0] = 0
    damaged = ndimage.binary_dilation((size >= 4)[labels], iterations=4)
    # The pieces of one galaxy are joined together.
    joined = ndimage.binary_closing(np.pad(damaged, 12), iterations=12)[12:-12, 12:-12]
    return ndimage.binary_fill_holes(joined)


def painted_gaps(pixels: np.ndarray, observed: np.ndarray) -> np.ndarray:
    """Fields without images, often around a very bright star, left in opaque black."""
    black = observed & (pixels.max(axis=-1) <= 6)
    gaps = ndimage.binary_opening(black, iterations=2)
    # Wide enough for the grid of opacities, which is coarser.
    return ndimage.binary_dilation(gaps, iterations=12)


#: What to look for in the surveys of Euclid, closely enough to see it.
EUCLID_DAMAGE = {
    "euclid-dr1": subtracted_areas,
    "euclid-south": painted_gaps,
    "euclid-north": painted_gaps,
}


def burnt_areas(background: np.ndarray, pixel_arcsec: float) -> np.ndarray:
    return smoothstep((blur(background.min(axis=-1), 40 / pixel_arcsec) - 150) / 55)



# --- All the collections ------------------------------------------------------


def frame_of_cells(cells: np.ndarray, order: int, margin_deg: float) -> Frame:
    grid = HEALPix(nside=1 << order, order="nested")
    lon, lat = grid.boundaries_lonlat(cells, step=2)
    corners = unit_vectors(lon.to_value(u.deg).ravel(), lat.to_value(u.deg).ravel())
    middle = corners.min(axis=0) + corners.max(axis=0)
    middle /= np.linalg.norm(middle)
    radius = float(np.degrees(np.arccos(np.clip(corners @ middle, -1, 1)).max()))
    return Frame(
        math.degrees(math.atan2(middle[1], middle[0])) % 360,
        math.degrees(math.asin(middle[2])),
        radius + margin_deg,
    )


def coverage_cells(survey: dict[str, Any], order: int) -> np.ndarray:
    moc = {int(o): np.array(cells, dtype=np.int64) for o, cells in survey["coverage"].items()}
    return cells_at_order(moc, order)


def survey_frames(survey: DeepSurvey, verified: dict[str, Any]) -> list[tuple[Frame, float]]:
    """Parts of a survey blended separately, and the size that rules their look."""
    if survey.pictures:
        fields = split_pictures(coverage_cells(verified, 8), 8)
        return [(frame_of_cells(cells, 8, 0.02), FIELD_SIZES.get(survey.slot, 0.2)) for cells in fields]
    return [
        (frame_of_cells(np.array([cell]), SURVEY_ORDER, 0.25), FIELD_SIZES.get(survey.slot, 0.3))
        for cell in coverage_cells(verified, SURVEY_ORDER)
    ]


def slot_of(picture: dict[str, Any]) -> str:
    """Pictures as sharp as those of a space telescope are laid over everything."""
    if (picture["site"], picture["id"]) in PANORAMAS:
        return "panorama"
    return "space" if picture["star_arcsec"] <= 0.4 else "ground"


def stacks(pictures: Sequence[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Pictures that touch each other, from the bottom to the top of each stack."""
    frames = [Frame(item["ra"], item["dec"], item["half"]) for item in pictures]
    centres = unit_vectors(np.array([f.ra for f in frames]), np.array([f.dec for f in frames]))
    halves = np.array([frame.half for frame in frames])
    owner = list(range(len(pictures)))

    def root(item: int) -> int:
        while owner[item] != item:
            owner[item] = owner[owner[item]]
            item = owner[item]
        return item

    for i in range(len(pictures)):
        apart = np.degrees(np.arccos(np.clip(centres @ centres[i], -1, 1)))
        for j in np.flatnonzero(apart < halves + halves[i]):
            owner[root(i)] = root(int(j))
    groups: dict[int, list[int]] = {}
    for item in range(len(pictures)):
        groups.setdefault(root(item), []).append(item)

    def height(item: int) -> tuple[bool, int, float]:
        picture = pictures[item]
        fineness = sum(picture["star_arcsec"] >= limit for limit in STAR_CLASSES)
        return not picture.get("grey", False), -fineness, -float(halves[item])

    return [[pictures[i] for i in sorted(items, key=height)] for items in groups.values()]


_workshop: Workshop | None = None


def _start_worker(cache: Path | None) -> None:
    global _workshop
    _workshop = Workshop(Downloader(cache), {survey.slot: survey for survey in DEEP_SURVEYS})


def _blend_stack(
    slot: str, pictures: list[dict[str, Any]], lower: list[Entry]
) -> tuple[list[Entry], list[Halo]]:
    assert _workshop is not None
    entries: list[Entry] = []
    halos: list[Halo] = []
    for picture in pictures:
        frame = Frame(picture["ra"], picture["dec"], picture["half"])
        below = [entry for entry in [*lower, *entries] if _near(entry.frame, frame)]
        result = _workshop.blend(slot, picture, below)
        if result is not None:
            entries.append(result[0])
            halos += [result[1]] if result[1] is not None else []
    return entries, halos


def _blend_panorama(slot: str, picture: dict[str, Any], lower: list[Entry]) -> list[Entry]:
    assert _workshop is not None
    return _workshop.panorama(slot, picture, lower)


def _patch_stack(pictures: list[dict[str, Any]]) -> list[Entry]:
    assert _workshop is not None
    patches: list[Entry] = []
    # The largest picture comes first: its patch often serves the others.
    for picture in sorted(pictures, key=lambda item: -item["half"]):
        if slot_of(picture) == "panorama":
            patches += _workshop.panorama_patches(picture)
            continue
        patch = _workshop.patch(picture, patches)
        patches += [patch] if patch is not None else []
    return patches


def _blend_part(slot: str, frame: Frame, size: float, lower: list[Entry]) -> list[Entry]:
    assert _workshop is not None
    if slot == FOLLOWER:
        return _workshop.follower(slot, frame, lower)
    part = _workshop.survey_part(slot, lower, frame, size)
    return [] if part is None else [part]


def _near(first: Frame, second: Frame) -> bool:
    a = unit_vectors(np.array(first.ra), np.array(first.dec))
    b = unit_vectors(np.array(second.ra), np.array(second.dec))
    apart = math.degrees(math.acos(float(np.clip(a @ b, -1, 1))))
    return apart < 1.42 * (first.half + second.half)


# --- Files read by the viewer -------------------------------------------------

MAGIC = b"SKYB"
# Grids go beyond 0-255 where they continue a slope outside the picture.
VALUE_STEP = 1.6
CORRECTION_ZERO = 128
LEVEL_ZERO = 48
PICTURE_KEYS = (
    "site", "id", "title", "credit", "scale", "size", "halving", "across", "down"
)


def _pack(plane: np.ndarray) -> bytes:
    """8-bit differences between neighbours: smooth grids compress much better."""
    values = np.clip(np.round(plane), 0, 255).astype(np.uint8)
    return np.diff(values, axis=-1, prepend=np.uint8(0)).tobytes()


def _unpack(content: np.ndarray) -> np.ndarray:
    return (np.cumsum(content.astype(np.int64), axis=-1) % 256).astype(float)


def encode(entries: Sequence[Entry | Halo]) -> bytes:
    """Compressed file: magic, header length, JSON header, then 8-bit grids."""
    chunks: list[bytes] = []
    records = []
    for entry in entries:
        frame = entry.frame
        grid = entry.strength if isinstance(entry, Halo) else entry.alpha
        record: dict[str, Any] = {
            "frame": [round(frame.ra, 7), round(frame.dec, 7), round(frame.half, 7)],
            "alpha": grid.shape[0],
        }
        chunks.append(_pack(grid * 255))
        if isinstance(entry, Entry):
            record["slot"] = entry.slot
            record["box"] = [round(float(value), 6) for value in entry.box]
            record["rows"], record["columns"] = entry.grid.shape[:2]
            if entry.picture is not None:
                record["picture"] = {key: entry.picture[key] for key in PICTURE_KEYS}
            planes = entry.grid.transpose(2, 0, 1) / VALUE_STEP
            planes[:3] += CORRECTION_ZERO
            planes[3:] += LEVEL_ZERO
            chunks.append(_pack(planes))
        records.append(record)
    header = json.dumps(records, separators=(",", ":"), ensure_ascii=False).encode()
    content = MAGIC + struct.pack("<I", len(header)) + header + b"".join(chunks)
    return gzip.compress(content, 9, mtime=0)


def decode(content: bytes) -> list[Entry | Halo]:
    data = gzip.decompress(content)
    if data[:4] != MAGIC:
        raise ValueError("not a blending file")
    (length,) = struct.unpack("<I", data[4:8])
    position = 8 + length

    def take(*shape: int) -> np.ndarray:
        nonlocal position
        count = math.prod(shape)
        values = _unpack(np.frombuffer(data, np.uint8, count, position).reshape(shape))
        position += count
        return values

    entries: list[Entry | Halo] = []
    for record in json.loads(data[8 : 8 + length]):
        frame = Frame(*record["frame"])
        grid = take(record["alpha"], record["alpha"]) / 255
        if "slot" not in record:
            entries.append(Halo(frame, grid))
            continue
        planes = take(6, record["rows"], record["columns"])
        planes[:3] -= CORRECTION_ZERO
        planes[3:] -= LEVEL_ZERO
        values = planes.transpose(1, 2, 0) * VALUE_STEP
        entries.append(
            Entry(record["slot"], frame, grid, tuple(record["box"]), values, record.get("picture"))
        )
    return entries


def shards_of(frame: Frame, order: int) -> list[int]:
    """Cells of the files in which a picture must be found."""
    lon, lat = frame.sky(*frame.grid(9))
    grid = HEALPix(nside=1 << order, order="nested")
    return np.unique(grid.lonlat_to_healpix(lon.ravel() * u.deg, lat.ravel() * u.deg)).tolist()


def cells_over(frame: Frame, order: int) -> np.ndarray:
    """Cells that may touch a frame."""
    grid = HEALPix(nside=1 << order, order="nested")
    return np.asarray(
        grid.cone_search_lonlat(
            frame.ra * u.deg, frame.dec * u.deg, 1.5 * frame.half * u.deg
        )
    )


def seen_cells(entries: Iterable[Entry], order: int) -> tuple[np.ndarray, np.ndarray]:
    """Cells where something shows, then those where nothing underneath does."""
    grid = HEALPix(nside=1 << order, order="nested")
    steps = np.linspace(0, 1, 5)
    dx, dy = (axis.ravel() for axis in np.meshgrid(steps, steps))
    visible: list[np.ndarray] = []
    opaque: list[np.ndarray] = []
    for entry in entries:
        cells = cells_over(entry.frame, order)
        lon, lat = grid.healpix_to_lonlat(
            np.repeat(cells, len(dx)), dx=np.tile(dx, len(cells)), dy=np.tile(dy, len(cells))
        )
        alpha = alpha_at(entry.alpha, entry.frame, lon.to_value(u.deg), lat.to_value(u.deg))
        alpha = alpha.reshape(len(cells), -1)
        visible.append(cells[alpha.max(axis=1) > 0.02])
        opaque.append(cells[(alpha > 0.995).all(axis=1)])
    empty = np.empty(0, dtype=np.int64)
    return (
        np.unique(np.concatenate(visible or [empty])),
        np.unique(np.concatenate(opaque or [empty])),
    )


def build(
    cache: Path | None, catalog: Path, pictures: Path, output: Path, workers: int
) -> None:
    verified = json.loads(catalog.read_text())
    records = {item["slot"]: item for item in verified["surveys"]}
    surveys = {survey.slot: survey for survey in DEEP_SURVEYS}
    placed = json.loads(pictures.read_text())
    output.mkdir(parents=True, exist_ok=True)
    done: dict[str, list[Entry]] = {}
    halos: list[Halo] = []
    with ProcessPoolExecutor(workers, initializer=_start_worker, initargs=(cache,)) as pool:
        done.update({slot: [] for slot in PATCH_SURVEYS})
        for patches in pool.map(_patch_stack, stacks(placed), chunksize=4):
            for patch in patches:
                done[patch.slot].append(patch)
        logger.info(json.dumps({slot: len(done[slot]) for slot in PATCH_SURVEYS}))
        for slot in SLOTS[len(PATCH_SURVEYS) :]:
            lower = [entry for entries in done.values() for entry in entries]

            def near(frame: Frame, lower: list[Entry] = lower) -> list[Entry]:
                return [entry for entry in lower if _near(entry.frame, frame)]

            if slot in surveys:
                parts = [
                    pool.submit(_blend_part, slot, frame, size, near(frame))
                    for frame, size in survey_frames(surveys[slot], records[slot])
                ]
                done[slot] = [entry for part in parts for entry in part.result()]
            elif slot == "panorama":
                wide = [item for item in placed if slot_of(item) == slot]
                done[slot] = [
                    entry
                    for item in wide
                    for entry in pool.submit(
                        _blend_panorama,
                        slot,
                        item,
                        near(Frame(item["ra"], item["dec"], item["half"])),
                    ).result()
                ]
            else:
                chosen = [item for item in placed if slot_of(item) == slot]
                groups = sorted(stacks(chosen), key=len, reverse=True)
                futures = []
                for group in groups:
                    around: dict[int, Entry] = {}
                    for item in group:
                        for entry in near(Frame(item["ra"], item["dec"], item["half"])):
                            around[id(entry)] = entry
                    futures.append(pool.submit(_blend_stack, slot, group, list(around.values())))
                results = [future.result() for future in futures]
                done[slot] = [entry for entries, _ in results for entry in entries]
                halos += [halo for _, found in results for halo in found]
            logger.info(json.dumps({"slot": slot, "blended": len(done[slot])}))

    for path in output.glob("*.bin"):
        path.unlink()
    files: dict[str, list[Entry | Halo]] = {"halos": list(halos)}
    for slot, entries in done.items():
        kind = "surveys" if slot in surveys or slot in PATCH_SURVEYS else "pictures"
        for entry in entries:
            for cell in shards_of(entry.frame, SHARD_ORDER):
                files.setdefault(f"{kind}-{cell}", []).append(entry)
    for name, content in files.items():
        (output / f"{name}.bin").write_bytes(encode(content))

    for slot in SLOTS:
        entries = done[slot]
        if slot in surveys and not surveys[slot].pictures:
            continue
        visible, opaque = seen_cells(entries, INTERIOR_ORDER)
        if slot in surveys:
            records[slot]["interior"] = compact_cells(opaque, INTERIOR_ORDER)
            continue
        if slot in PATCH_SURVEYS:
            records[slot] = {
                "slot": slot,
                "url": PATCH_SURVEYS[slot][0],
                "coverage": compact_cells(visible, INTERIOR_ORDER),
                "interior": {},
                "targets": [],
            }
            continue
        if slot == "panorama":
            finest = [e for e in entries if e.alpha[len(e.alpha) // 2, len(e.alpha) // 2] > 0.9]
        else:
            finest = [e for e in entries if e.picture and e.picture["star_arcsec"] <= 0.25]
        records[slot] = {
            "slot": slot,
            "coverage": compact_cells(visible, INTERIOR_ORDER),
            "interior": compact_cells(opaque, INTERIOR_ORDER),
            "targets": [[round(e.frame.ra, 4), round(e.frame.dec, 4)] for e in finest],
        }
    verified["surveys"] = [records[slot] for slot in SLOTS]
    catalog.write_text(json.dumps(verified, separators=(",", ":")) + "\n")


def main(arguments: Sequence[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    root = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    root.add_argument("--cache-dir", type=Path)
    root.add_argument("--catalog", type=Path, required=True, help="file of deep_sky_catalog.py")
    root.add_argument("--pictures", type=Path, required=True, help="file of picture_catalog.py")
    root.add_argument("--output", type=Path, required=True, help="folder of the blending files")
    root.add_argument("--workers", type=int, default=4)
    args = root.parse_args(arguments)
    build(args.cache_dir, args.catalog, args.pictures, args.output, args.workers)


if __name__ == "__main__":
    main()
