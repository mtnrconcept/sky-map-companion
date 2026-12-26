"""Prepare the seamless blending of the deep images into the background.

The published collections lay their pictures side by side as they are: hard
square edges, different colours, and a plain average where pictures overlap.
This tool measures, once and for all, how each picture must be corrected so
that no edge can be seen. The viewer applies the result in the browser.

For every group of overlapping pictures:
  1. the outline of each picture is read from the index of the collection;
  2. the jump of colour across every outline is measured, then cancelled by a
     correction that spreads it over the whole picture (gradient-domain
     stitching, as for panoramas);
  3. the same correction brings the colours of DSS2 to the outer edge, where
     the picture also becomes gradually transparent;
  4. where DSS2 is burnt out, the relief of the nebula seen by Pan-STARRS is
     allowed around the pictures.

Only the corrections are written: smooth grids of a few kilobytes per group.
No image is copied.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass, field
import gzip
from io import BytesIO
import json
import logging
import math
from pathlib import Path
import re
import struct
from typing import Any

from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, sparse
from scipy.sparse.linalg import splu, spsolve

from deep_sky_catalog import (
    DEEP_SURVEYS,
    TILE_SIZE,
    DeepSurvey,
    Downloader,
    cells_at_order,
    compact_cells,
)


logger = logging.getLogger("sky_seamless_catalog")

_CDS = "https://alasky.cds.unistra.fr"
DSS2 = (f"{_CDS}/DSS/DSSColor", "jpg", 9)
PAN_STARRS = (f"{_CDS}/Pan-STARRS/DR1/color-i-r-g", "jpg", 9)
PICTURE_PREVIEWS = {
    "hubble": "https://cdn.esahubble.org/archives/images/thumb700x",
    "webb": "https://cdn.esawebb.org/archives/images/thumb700x",
}
# Order at which each collection lists its source pictures, and how many cells
# are read inside each covered cell of order 10.
PICTURE_INDEX = {"hubble": (7, 1), "webb": (14, 16)}
# Large surveys are described by cells of this order.
SURVEY_ORDER = 4
FINEST_ORDER = 13
# Order of the files read by the viewer.
SHARD_ORDER = 1
INTERIOR_ORDER = 11

# Shares of the size of a picture.
INNER_REACH = 0.35
EDGE_REACH = 0.08
FEATHER = 0.3
PULL = 0.3
# Pictures are not brightened beyond this level, even over a burnt background.
BRIGHTEST_TARGET = 110.0
# The smooth light of the stars of Andromeda has nothing to lose.
BRIGHTEST_STARLIGHT = 225.0
# Half width, in pixels, under which a piece is measured again more closely.
THIN_PIECE = 7
CONTRAST_FLOOR = 60.0
CONTRAST_RANGE = (0.55, 1.6)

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


# --- Pictures of a collection -------------------------------------------------


@dataclass
class Picture:
    name: str
    #: Corners, [right ascension, declination] in degrees.
    corners: np.ndarray


@dataclass
class Group:
    slot: str
    pictures: list[Picture]
    ra: float
    dec: float
    radius: float


def read_index(content: bytes | None) -> list[Picture]:
    pictures = []
    for line in (content or b"").decode("utf-8", "replace").splitlines():
        try:
            record = json.loads(line)
            numbers = re.findall(r"-?\d+(?:\.\d+)?(?:[eE]-?\d+)?", record["stc"].split("J2000")[1])
        except (json.JSONDecodeError, KeyError, IndexError):
            continue
        corners = np.array(numbers, dtype=float).reshape(-1, 2)
        if len(corners) >= 3:
            pictures.append(Picture(record["name"], corners))
    return pictures


def list_pictures(fetch: Fetch, survey: DeepSurvey, covered: np.ndarray) -> list[Picture]:
    """Every source picture found in the covered cells of order 10."""
    order, samples = PICTURE_INDEX[survey.slot]
    if order <= 10:
        cells = np.unique(covered >> (2 * (10 - order)))
    else:
        step = 4 ** (order - 10) // samples
        cells = (covered[:, None] * 4 ** (order - 10) + np.arange(samples) * step + step // 3).ravel()

    def read(cell: int) -> list[Picture]:
        name = f"Norder{order}/Dir{cell // 10_000 * 10_000}/Npix{cell}"
        return read_index(fetch(f"{survey.url}/HpxFinder/{name}"))

    with ThreadPoolExecutor(16) as executor:
        found = executor.map(read, (int(cell) for cell in cells))
        return list({picture.name: picture for group in found for picture in group}.values())


def _overlap(first: np.ndarray, second: np.ndarray) -> bool:
    """Convex polygons on a plane: separating axis test."""
    for one, other in ((first, second), (second, first)):
        for start in range(len(one)):
            edge = one[(start + 1) % len(one)] - one[start]
            normal = np.array([-edge[1], edge[0]])
            a, b = one @ normal, other @ normal
            if a.max() <= b.min() or b.max() <= a.min():
                return False
    return True


def group_pictures(slot: str, pictures: list[Picture]) -> list[Group]:
    """Pictures that overlap, directly or not, must be corrected together."""
    centres = np.array([unit_vectors(*p.corners.T).mean(axis=0) for p in pictures])
    centres /= np.linalg.norm(centres, axis=1, keepdims=True)
    lon = np.degrees(np.arctan2(centres[:, 1], centres[:, 0])) % 360
    lat = np.degrees(np.arcsin(centres[:, 2]))
    radii = [
        float(np.degrees(np.arccos(np.clip(unit_vectors(*p.corners.T) @ c, -1, 1)).max()))
        for p, c in zip(pictures, centres, strict=True)
    ]
    owner = list(range(len(pictures)))

    def root(item: int) -> int:
        while owner[item] != item:
            owner[item] = owner[owner[item]]
            item = owner[item]
        return item

    apart = np.degrees(np.arccos(np.clip(centres @ centres.T, -1, 1)))
    for i in range(len(pictures)):
        frame = Frame(lon[i], lat[i], max(radii[i], 1e-4))
        mine = np.column_stack(frame.project(*pictures[i].corners.T))
        for j in np.flatnonzero(apart[i] < radii[i] + np.array(radii)):
            if j > i and root(i) != root(int(j)):
                if _overlap(mine, np.column_stack(frame.project(*pictures[j].corners.T))):
                    owner[root(i)] = root(int(j))
    members: dict[int, list[int]] = {}
    for item in range(len(pictures)):
        members.setdefault(root(item), []).append(item)
    groups = []
    for items in members.values():
        corners = unit_vectors(*np.concatenate([pictures[i].corners for i in items]).T)
        middle = corners.min(axis=0) + corners.max(axis=0)
        middle /= np.linalg.norm(middle)
        groups.append(
            Group(
                slot,
                sorted((pictures[i] for i in items), key=lambda p: p.name),
                math.degrees(math.atan2(middle[1], middle[0])) % 360,
                math.degrees(math.asin(middle[2])),
                float(np.degrees(np.arccos(np.clip(corners @ middle, -1, 1)).max())),
            )
        )
    return groups


def trace_outline(mask: np.ndarray, tolerance: float) -> np.ndarray:
    """Polygon around a region, [column, row] of pixel corners."""
    padded = np.pad(mask, 1)
    # Directed pixel edges with the region on their left, chained into a loop.
    following: dict[tuple[int, int], tuple[int, int]] = {}
    for row, column in np.argwhere(padded):
        for (dy, dx), start, end in (
            ((-1, 0), (0, 0), (0, 1)),
            ((0, 1), (0, 1), (1, 1)),
            ((1, 0), (1, 1), (1, 0)),
            ((0, -1), (1, 0), (0, 0)),
        ):
            if not padded[row + dy, column + dx]:
                following[(row + start[0], column + start[1])] = (row + end[0], column + end[1])
    longest: list[tuple[int, int]] = []
    while following:
        first, point = following.popitem()
        loop = [first]
        while point != first and point in following:
            loop.append(point)
            point = following.pop(point)
        if len(loop) > len(longest):
            longest = loop
    points = np.array(longest, dtype=float)[:, ::-1] - 1

    def simplify(start: int, end: int) -> list[int]:
        if end <= start + 1:
            return [start]
        a, b = points[start], points[end % len(points)]
        line = b - a
        length = float(np.hypot(*line)) or 1.0
        inner = points[start + 1 : end] - a
        distance = np.abs(inner[:, 0] * line[1] - inner[:, 1] * line[0]) / length
        if np.allclose(line, 0):
            distance = np.hypot(*inner.T)
        worst = int(np.argmax(distance))
        if distance[worst] <= tolerance:
            return [start]
        middle = start + 1 + worst
        return simplify(start, middle) + simplify(middle, end)

    far = int(np.argmax(np.hypot(*(points - points[0]).T)))
    return points[simplify(0, far) + simplify(far, len(points))]


def empty_corners(preview: np.ndarray) -> list[np.ndarray]:
    """Black areas touching the border of a picture: no camera covered them.

    Polygons in shares of the width and height of the picture.
    """
    black = preview[..., :3].max(axis=-1) <= 10
    black = ndimage.binary_opening(ndimage.binary_closing(np.pad(black, 3, mode="edge")), iterations=2)
    black = black[3:-3, 3:-3]
    labels, count = ndimage.label(black)
    height, width = black.shape
    polygons = []
    for label in range(1, count + 1):
        region = labels == label
        border = np.concatenate([region[0], region[-1], region[:, 0], region[:, -1]])
        if region.mean() < 0.01 or border.sum() < 0.03 * len(border):
            continue
        # The black sky of a galaxy has grain and stars; an empty corner has not.
        if preview[..., :3][ndimage.binary_erosion(region, iterations=3)].std() > 1.5:
            continue
        polygons.append(trace_outline(region, 1.2) / [width, height])
    return polygons


# --- Correction of a group ----------------------------------------------------


def blur(values: np.ndarray, sigma: float) -> np.ndarray:
    spread = (sigma, sigma) + (0,) * (values.ndim - 2)
    return ndimage.gaussian_filter(values, spread, mode="nearest")


def smoothstep(values: np.ndarray) -> np.ndarray:
    values = np.clip(values, 0, 1)
    return values * values * (3 - 2 * values)


def calm(
    target: np.ndarray, own: np.ndarray | float = 0.0, brightest: float = BRIGHTEST_TARGET
) -> np.ndarray:
    """Same colours, without the burnt whites that would wash the pictures out.

    A picture as bright as the background, such as the core of a galaxy, stays bright.
    """
    light = target.mean(axis=-1, keepdims=True)
    knee, room = 60.0, brightest - 60.0
    toned = np.where(light < knee, light, knee + room * (1 - np.exp(-(light - knee) / room)))
    toned = np.maximum(toned, np.minimum(light, own))
    return target * toned / np.maximum(light, 1e-3)


def _box(mask: np.ndarray, margin: int) -> tuple[slice, slice]:
    rows, columns = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    return (
        slice(max(0, rows[0] - margin), rows[-1] + margin + 1),
        slice(max(0, columns[0] - margin), columns[-1] + margin + 1),
    )


def set_thin_pieces_apart(labels: np.ndarray) -> np.ndarray:
    """Remove the pieces too small to be measured at this resolution."""
    keep = np.zeros(labels.shape, dtype=bool)
    for label in np.unique(labels[labels >= 0]):
        window = _box(labels == label, 0)
        inside = np.pad(labels[window] == label, 1)
        if ndimage.distance_transform_edt(inside).max() >= THIN_PIECE:
            keep[window] |= inside[1:-1, 1:-1]
    return np.where(keep, labels, -1)


def clean_borders(image: np.ndarray, labels: np.ndarray) -> np.ndarray:
    """Pixels mixed with the other side of an outline copy an inner neighbour."""
    result = image.copy()
    for label in np.unique(labels[labels >= 0]):
        window = _box(labels == label, 2)
        inside = labels[window] == label
        depth = ndimage.distance_transform_edt(np.pad(inside, 1))[1:-1, 1:-1]
        safe = depth >= min(3.0, max(1.0, depth.max() * 0.6))
        apart, (rows, columns) = ndimage.distance_transform_edt(~safe, return_indices=True)
        # In a narrow part there is nothing safe nearby: keep the pixel.
        near = inside & (depth <= 1.5) & (apart <= 4)
        result[window][near] = image[window][rows[near], columns[near]]
    return result


def smooth_inside(
    image: np.ndarray, labels: np.ndarray, spread: float | dict[int, float]
) -> np.ndarray:
    """Blur each piece alone: colours never leak across an outline."""
    result = np.zeros_like(image)
    for label in np.unique(labels[labels >= 0]):
        sigma = spread[int(label)] if isinstance(spread, dict) else spread
        window = _box(labels == label, int(4 * sigma) + 2)
        inside = labels[window] == label
        weight = ndimage.gaussian_filter(inside.astype(float), sigma) + 1e-9
        smooth = blur(image[window] * inside[..., None], sigma) / weight[..., None]
        result[window][inside] = smooth[inside]
    return result


def solve_correction(
    labels: np.ndarray, image: np.ndarray, target: np.ndarray, pull: np.ndarray
) -> np.ndarray:
    """Smooth correction that removes every jump and leans towards the target.

    Screened Poisson equation: inside a piece the correction is smooth; across
    an outline it changes by exactly the jump of the image, with opposite sign.
    """
    inside = labels >= 0
    rows, columns = labels.shape
    count = int(inside.sum())
    number = np.full(labels.shape, -1)
    number[inside] = np.arange(count)
    diagonal = pull[inside].astype(float)
    right = (pull[..., None] * (target - image))[inside].astype(float)
    entries: list[tuple[np.ndarray, np.ndarray]] = []
    for dy, dx in ((0, 1), (1, 0)):
        here = (slice(0, rows - dy), slice(0, columns - dx))
        there = (slice(dy, rows), slice(dx, columns))
        linked = inside[here] & inside[there]
        one, two = number[here][linked], number[there][linked]
        jump = np.where(
            (labels[here] != labels[there])[..., None], image[here] - image[there], 0
        )[linked]
        np.add.at(diagonal, one, 1)
        np.add.at(diagonal, two, 1)
        np.add.at(right, one, -jump)
        np.add.at(right, two, jump)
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
class Piece:
    #: Outlines that contain this piece.
    shapes: list[list[int]]
    #: Position in the frame: left, bottom, right, top.
    box: tuple[float, float, float, float]
    #: Correction then local level, red green blue: rows x columns x 6.
    grid: np.ndarray


@dataclass
class Entry:
    """Everything the viewer needs to blend one group."""

    slot: str
    frame: Frame
    alpha: np.ndarray
    #: Polygons in the frame, then the uncertainty of their position.
    shapes: list[np.ndarray] = field(default_factory=list)
    bands: list[float] = field(default_factory=list)
    pieces: list[Piece] = field(default_factory=list)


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


def contains(polygon: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    inside = np.zeros(x.shape, dtype=bool)
    for (x1, y1), (x2, y2) in zip(polygon, np.roll(polygon, -1, axis=0), strict=True):
        if y1 != y2:
            crosses = (y1 > y) != (y2 > y)
            inside ^= crosses & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return inside


def apply(entry: Entry, lon: np.ndarray, lat: np.ndarray, pixels: np.ndarray) -> np.ndarray:
    """What the viewer computes, without its care for the pixels of the outlines."""
    x, y = entry.frame.project(lon, lat)
    known = np.isfinite(x) & (np.abs(x) <= 1) & (np.abs(y) <= 1)
    x, y = np.where(known, x, 0), np.where(known, y, 0)
    alpha = np.where(known, read_grid(entry.alpha, (x + 1) / 2, (y + 1) / 2), 0)
    result = np.zeros((*x.shape, 4))
    owner = piece_of(entry, x, y)
    for number, piece in enumerate(entry.pieces):
        here = (owner == number) & (alpha > 0)
        if not here.any():
            continue
        left, bottom, right, top = piece.box
        values = read_grid(
            piece.grid, (x[here] - left) / (right - left), (y[here] - bottom) / (top - bottom)
        )
        correction, level = values[:, :3], values[:, 3:]
        source = np.where(pixels[here][:, 3:] > 128, pixels[here][:, :3], level)
        after = level + correction
        result[here, :3] = np.clip(
            after + contrast_gain(level, after) * (source - level), 0, 255
        )
    result[..., 3] = alpha
    return result


def piece_of(entry: Entry, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Piece containing each point.

    Unlisted combinations of outlines take the closest one; between pieces
    inside the same outlines, the nearest box is the right one.
    """
    inside = [contains(polygon, x, y) for polygon in entry.shapes]
    owner = np.zeros(x.shape, dtype=int)
    if not entry.pieces or not inside:
        return owner
    combinations, codes = np.unique(
        np.stack(inside, axis=-1).reshape(-1, len(inside)), axis=0, return_inverse=True
    )
    codes = codes.reshape(x.shape)
    for code, combination in enumerate(combinations):
        members = set(np.flatnonzero(combination).tolist())
        differences = [
            min(len(members ^ set(shapes)) for shapes in piece.shapes) for piece in entry.pieces
        ]
        candidates = np.flatnonzero(np.array(differences) == min(differences))
        here = codes == code
        if len(candidates) == 1:
            owner[here] = candidates[0]
            continue
        distances = [box_distance(entry.pieces[n].box, x[here], y[here]) for n in candidates]
        owner[here] = candidates[np.argmin(distances, axis=0)]
    return owner


def box_distance(
    box: tuple[float, float, float, float], x: np.ndarray, y: np.ndarray
) -> np.ndarray:
    left, bottom, right, top = box
    return np.maximum(np.maximum(left - x, x - right), np.maximum(bottom - y, y - top))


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


@dataclass
class Halo:
    """Around a group, where the relief of Pan-STARRS replaces a burnt DSS2."""

    frame: Frame
    strength: np.ndarray


class Workshop:
    """Blends groups one after the other, each over the result of the lower slots."""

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
            strength = halo_strength(halo, lon, lat)
            if strength.any():
                root, extension, finest = PAN_STARRS
                seen = sample(self.fetch, root, extension, order, lon, lat)
                relief = pan_starrs_relief(seen, pixel_arcsec)
                image += (relief - image) * strength[..., None]
        for entry in below:
            pixels = self.pixels(entry.slot, pixel_arcsec, lon, lat)
            blended = apply(entry, lon, lat, pixels)
            image += (blended[..., :3] - image) * blended[..., 3:]
        return image

    def pixels(
        self, slot: str, pixel_arcsec: float, lon: np.ndarray, lat: np.ndarray
    ) -> np.ndarray:
        order = order_for(pixel_arcsec, FINEST_ORDER)
        pixels = sample(self.fetch, self.surveys[slot].url, "png", order, lon, lat)
        if slot == "euclid-dr1":
            # This survey paints its missing areas in opaque white.
            white = (pixels[..., :3] == 255).all(axis=-1)
            pixels[ndimage.binary_opening(white, iterations=2)] = 0
        return pixels

    # Outlines of the pictures, in the frame of their group.
    def shapes(self, group: Group, frame: Frame) -> tuple[list[np.ndarray], list[float], list[float]]:
        shapes: list[np.ndarray] = []
        bands: list[float] = []
        sizes: list[float] = []
        for picture in group.pictures:
            corners = np.column_stack(frame.project(*picture.corners.T))
            area = 0.5 * abs(
                np.dot(corners[:, 0], np.roll(corners[:, 1], 1))
                - np.dot(corners[:, 1], np.roll(corners[:, 0], 1))
            )
            size = math.sqrt(area)
            twin = next(
                (
                    n
                    for n, other in enumerate(shapes)
                    if len(other) == len(corners)
                    and np.hypot(*(other - corners).T).max() < 0.01 * size
                ),
                None,
            )
            if twin is not None:
                gap = float(np.hypot(*(shapes[twin] - corners).T).max())
                bands[twin] = max(bands[twin], gap)
                continue
            shapes.append(corners)
            bands.append(0.0)
            sizes.append(size)
            if len(group.pictures) == 1 or len(corners) != 4:
                continue
            preview = read_pixels(
                self.fetch(f"{PICTURE_PREVIEWS[group.slot]}/{picture.name}.jpg")
            )
            if preview is None:
                continue
            for polygon in empty_corners(preview):
                shapes.append(from_picture(corners, polygon))
                bands.append(1.5 * size / max(preview.shape[:2]))
                sizes.append(0.0)
        return shapes, bands, sizes

    def blend(
        self, group: Group, below: Sequence[Entry]
    ) -> tuple[Entry, Halo | None] | None:
        frame = Frame(group.ra, group.dec, group.radius * 1.03)
        shapes, bands, sizes = self.shapes(group, frame)
        typical = float(np.median([size for size in sizes if size > 0]))
        count = int(np.clip(2 / (max(typical, 0.12) / 130), 260, 1000))
        x, y = frame.grid(count)
        lon, lat = frame.sky(x, y)
        pixel = 2 * frame.half / (count - 1) * 3600
        pixels = self.pixels(group.slot, pixel, lon, lat)

        inside = [contains(polygon, x, y) for polygon in shapes]
        in_pictures = np.any([m for m, s in zip(inside, sizes, strict=True) if s > 0], axis=0)
        observed = (pixels[..., 3] > 128) & ndimage.binary_dilation(in_pictures)
        dark = ndimage.maximum_filter(pixels[..., :3].max(axis=-1), 5) <= 5
        outside, _ = ndimage.label(np.pad(~observed | dark, 1, constant_values=True))
        outside = outside[1:-1, 1:-1] == outside[0, 0]
        observed &= ~(outside & ndimage.binary_opening(dark, iterations=2))
        observed = ndimage.binary_opening(observed)
        if observed.sum() < 200:
            return None

        combinations, labels = np.unique(
            np.stack(inside, axis=-1).reshape(-1, len(inside)), axis=0, return_inverse=True
        )
        labels = np.where(observed, labels.reshape(x.shape), -1)
        large = set_thin_pieces_apart(labels)
        if not (large >= 0).any():
            large = labels
        scale = np.zeros(x.shape)
        for mask, size in zip(inside, sizes, strict=True):
            scale = np.where(mask, np.maximum(scale, size), scale)
        scale = np.where(scale > 0, scale, typical) * (count - 1) / 2

        halo = self.halo(group, frame, observed, typical)
        target = self.background(lon, lat, pixel, below, [halo] if halo else [])
        entry = self.correct(
            group.slot, frame, pixels, observed, large, scale, target,
            [np.flatnonzero(combination).tolist() for combination in combinations],
        )
        entry.shapes, entry.bands = shapes, bands
        small = []
        for label in np.setdiff1d(np.unique(labels), np.unique(large)):
            # Two strips far apart may lie inside the same outlines.
            parts, count_parts = ndimage.label(labels == label, np.ones((3, 3)))
            for part, extent in enumerate(ndimage.find_objects(parts), 1):
                inside_part = np.pad(parts[extent] == part, 1)
                thickness = float(ndimage.distance_transform_edt(inside_part).max())
                if inside_part.sum() >= 6 or count_parts == 1:
                    small.append((thickness, int(label), _box(parts == part, 2)))
        for thickness, label, window in sorted(small, key=lambda item: -item[0]):
            box = (x[window].min(), y[window].min(), x[window].max(), y[window].max())
            members = np.flatnonzero(combinations[label]).tolist()
            half_width = max(thickness - 0.5, 0.5) * 2 / (count - 1)
            piece = self.small_piece(entry, members, box, half_width)
            if piece is not None:
                entry.pieces.append(piece)
        return entry, halo

    def small_piece(
        self,
        entry: Entry,
        members: list[int],
        box: tuple[float, float, float, float],
        half_width: float,
    ) -> Piece | None:
        """Correction of a sliver or a tiny picture, continuous with what surrounds it."""
        margin = 5 * half_width
        left, bottom, right, top = box
        left, bottom, right, top = left - margin, bottom - margin, right + margin, top + margin
        step = max(half_width / 7, max(right - left, top - bottom) / 900)
        finest = PIXEL_ORDER_9_ARCSEC / 2 ** (FINEST_ORDER - 9) / 3600 / entry.frame.half
        step = max(step, finest)
        across = max(8, int((right - left) / step))
        upward = max(8, int((top - bottom) / step))
        y, x = np.meshgrid(
            np.linspace(bottom, top, upward), np.linspace(left, right, across), indexing="ij"
        )
        lon, lat = entry.frame.sky(x, y)
        pixels = self.pixels(entry.slot, step * entry.frame.half * 3600, lon, lat)
        inside = np.stack([contains(polygon, x, y) for polygon in entry.shapes], axis=-1)
        wanted = np.isin(np.arange(len(entry.shapes)), members)
        observed = pixels[..., 3] > 128
        mine = (inside == wanted).all(axis=-1) & observed
        mine &= (x > box[0]) & (x < box[2]) & (y > box[1]) & (y < box[3])
        known = np.zeros(x.shape, dtype=bool)
        for piece in entry.pieces:
            for shapes in piece.shapes:
                known |= (inside == np.isin(np.arange(len(entry.shapes)), shapes)).all(axis=-1)
        known &= observed
        if mine.sum() < 30 or known.sum() < 30:
            return None
        labels = np.where(mine, 1, np.where(known, 0, -1))
        blended = apply(entry, lon, lat, pixels)[..., :3]
        image = np.where(mine[..., None], pixels[..., :3], blended).astype(float)
        image = clean_borders(image, labels)
        close = smooth_inside(image, labels, 1.5)
        width = half_width / step
        weight = blur(known.astype(float), 2 * width) + 1e-6
        around = blur(close * known[..., None], 2 * width) / weight[..., None]
        depth = ndimage.distance_transform_edt(np.pad(mine, 1)).max()
        pull = np.where(mine, PULL / (INNER_REACH * 2 * depth) ** 2, 1e3)
        target = np.where(mine[..., None], around, close)
        # What surrounds the piece is settled: only its nearest pixels matter.
        frontier = ndimage.binary_dilation(mine, iterations=2)
        correction = solve_correction(np.where(frontier, labels, -1), close, target, pull)
        sigma = max(1.5, 0.2 * depth)
        level = smooth_inside(image, labels, sigma)
        return self.compact(labels == 1, x, y, correction, level, 1.5 * sigma * step, members, 14)

    @staticmethod
    def compact(
        mask: np.ndarray,
        x: np.ndarray,
        y: np.ndarray,
        correction: np.ndarray,
        level: np.ndarray,
        cell: float,
        members: list[int],
        most: int,
    ) -> Piece:
        """Keep a small grid of the correction and level of one piece."""
        window = _box(mask, 1)
        left, right = x[window].min(), x[window].max()
        bottom, top = y[window].min(), y[window].max()
        across = int(np.clip(math.ceil((right - left) / cell) + 1, 2, most))
        upward = int(np.clip(math.ceil((top - bottom) / cell) + 1, 2, most))
        row, column = np.nonzero(mask)
        if len(row) > 30_000:
            chosen = np.random.default_rng(0).choice(len(row), 30_000, replace=False)
            row, column = row[chosen], column[chosen]
        grid = fit_grid(
            (x[row, column] - left) / (right - left),
            (y[row, column] - bottom) / (top - bottom),
            np.concatenate([correction[row, column], level[row, column]], axis=1),
            across,
            upward,
        )
        return Piece([members], (left, bottom, right, top), grid)

    def correct(
        self,
        slot: str,
        frame: Frame,
        pixels: np.ndarray,
        observed: np.ndarray,
        labels: np.ndarray,
        scale: np.ndarray,
        background: np.ndarray,
        combinations: list[list[int]],
        brightest: float = BRIGHTEST_TARGET,
    ) -> Entry:
        count = len(labels)
        # Pieces set apart are measured later: here they are gaps to bridge.
        apart = observed & (labels < 0)
        observed = labels >= 0
        typical = float(np.median(scale[observed]))
        # Narrow gaps between two halves of a picture are filled.
        reach = max(2, int(0.05 * typical))
        filled = ndimage.binary_closing(np.pad(observed, reach + 2), iterations=reach)
        filled = filled[reach + 2 : -reach - 2, reach + 2 : -reach - 2] | observed | apart
        filled = ndimage.binary_fill_holes(filled)
        image = clean_borders(pixels[..., :3].astype(float), labels)
        rows, columns = ndimage.distance_transform_edt(
            ~observed, return_distances=False, return_indices=True
        )
        holes = filled & ~observed
        labels = np.where(holes, labels[rows, columns], labels)
        image = np.where(holes[..., None], image[rows, columns], image)
        close = smooth_inside(image, labels, 2.0)
        image = np.where(holes[..., None], close, image)

        depth = ndimage.distance_transform_edt(np.pad(filled, 1))[1:-1, 1:-1]
        weight = blur(filled.astype(float), 0.06 * typical)[..., None] + 1e-6
        own = blur(np.where(filled[..., None], close, 0), 0.06 * typical) / weight
        target = calm(blur(background, 0.06 * typical), own.mean(axis=-1, keepdims=True), brightest)
        pull = PULL / (INNER_REACH * scale) ** 2
        pull += np.exp(-depth / (EDGE_REACH * scale)) / (0.13 * scale) ** 2
        correction = solve_correction(labels, close, target, pull)
        # A small piece needs finer grids than the pictures around it.
        extents = {}
        for label in np.unique(labels[labels >= 0]):
            window = _box(labels == label, 0)
            thickness = ndimage.distance_transform_edt(np.pad(labels[window] == label, 1)).max()
            size = float(np.median(scale[labels == label]))
            extents[int(label)] = min(size, 3.0 * float(thickness))
        level = smooth_inside(
            image, labels, {label: max(2.0, 0.05 * size) for label, size in extents.items()}
        )

        grain = (image.mean(axis=-1) - blur(image.mean(axis=-1), 0.01 * typical + 2))[observed]
        starry = float(grain.std() / (image[observed].mean() + 5))
        fade = self.fade(filled, depth, scale, typical, level + correction, background, starry)
        alpha = smoothstep(fade) * filled

        x, y = frame.grid(count)
        pieces = []
        for label in np.unique(labels[labels >= 0]):
            mask = labels == label
            cell = max(5.0, 0.075 * extents[int(label)]) * 2 / (count - 1)
            pieces.append(
                self.compact(mask, x, y, correction, level, cell, combinations[label], 28)
            )
        nodes = int(np.clip(math.ceil(2 / (0.035 * typical * 2 / (count - 1))), 24, 240))
        node_x, node_y = np.meshgrid(np.linspace(0, 1, nodes), np.linspace(0, 1, nodes))
        return Entry(slot, frame, np.clip(read_grid(alpha, node_x, node_y), 0, 1), pieces=pieces)

    @staticmethod
    def fade(
        filled: np.ndarray,
        depth: np.ndarray,
        scale: np.ndarray,
        typical: float,
        corrected: np.ndarray,
        background: np.ndarray,
        starry: float,
    ) -> np.ndarray:
        """From 0 on the border to 1 inside, without the shape of a frame.

        A dark picture on a bright nebula needs more: a wider and rounder fade,
        which lasts longer where the picture looks like what surrounds it.
        """
        light = blur(np.where(filled, corrected.mean(axis=-1), 0), 0.04 * typical)
        light /= blur(filled.astype(float), 0.04 * typical) + 1e-6
        around = blur(background.mean(axis=-1), 0.06 * typical)
        border = filled & (depth < 0.3 * scale)
        gap = np.abs(light - around)
        contrast = float(smoothstep((np.median(gap[border]) - 25) / 60))
        # The dark sky between the stars of a cluster is everywhere unlike a burnt
        # background: round, but no smaller.
        shrink = 0.0 if starry > 0.3 else contrast
        fade = np.clip(depth / ((FEATHER + 0.16 * shrink) * scale), 0, 1)
        # The blurred outline has no corner: neither has the fade.
        reach = (0.09 + (0.16 if starry > 0.3 else 0.11) * contrast) * typical
        margin = int(3 * reach) + 2
        rounded = blur(np.pad(filled, margin).astype(float), reach)
        rounded = rounded[margin:-margin, margin:-margin]
        fade = np.minimum(fade, np.clip((rounded - 0.5) * 2.2, 0, 1))
        if shrink > 0:
            low, high = np.percentile(gap[border], [15, 85])
            likeness = np.clip((high - gap) / max(high - low, 1e-3), 0, 1)
            fade = np.clip(fade * (1 + shrink * (0.9 * likeness - 0.4)), 0, 1)
        fade = blur(fade, 0.03 * typical)
        return np.minimum(fade, np.clip((depth - 1.5) / np.maximum(3, 0.04 * scale), 0, 1))

    def halo(
        self,
        group: Group,
        frame: Frame,
        observed: np.ndarray,
        typical: float,
    ) -> Halo | None:
        """Only around pictures laid on a burnt background that Pan-STARRS can replace."""
        if group.dec < -29.5:
            return None
        size = typical * frame.half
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
        strength = burnt * np.exp(-((distance / 0.55) ** 2)) * blur(usable.astype(float), 3)
        nodes = 72
        node_x, node_y = np.meshgrid(np.linspace(0, 1, nodes), np.linspace(0, 1, nodes))
        edge = np.minimum(1 - np.abs(x), 1 - np.abs(y))
        strength *= smoothstep(edge / 0.15)
        return Halo(around, np.clip(read_grid(strength, node_x, node_y), 0, 1))

    def whole_survey(self, slot: str, below: Sequence[Entry], frame: Frame, size: float) -> Entry | None:
        """A survey without inner outlines: only its border and its level matter."""
        count = 560
        x, y = frame.grid(count)
        lon, lat = frame.sky(x, y)
        pixel = 2 * frame.half / (count - 1) * 3600
        pixels = self.pixels(slot, pixel, lon, lat)
        observed = ndimage.binary_opening(pixels[..., 3] > 128)
        if slot == "euclid-dr1":
            # The last arcminute is seen by few exposures and full of noise.
            observed = ndimage.binary_erosion(observed, iterations=3, border_value=1)
        if observed.sum() < 50:
            return None
        labels = np.where(observed, 0, -1)
        scale = np.full(x.shape, size / frame.half * (count - 1) / 2)
        background = self.background(lon, lat, pixel, below, [])
        brightest = BRIGHTEST_STARLIGHT if slot == "phat" else BRIGHTEST_TARGET
        return self.correct(
            slot, frame, pixels, observed, labels, scale, background, [[]], brightest
        )


def burnt_areas(background: np.ndarray, pixel_arcsec: float) -> np.ndarray:
    return smoothstep((blur(background.min(axis=-1), 40 / pixel_arcsec) - 150) / 55)


def halo_strength(halo: Halo, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    x, y = halo.frame.project(lon, lat)
    known = np.isfinite(x) & (np.abs(x) <= 1) & (np.abs(y) <= 1)
    x, y = np.where(known, x, 0), np.where(known, y, 0)
    return np.where(known, read_grid(halo.strength, (x + 1) / 2, (y + 1) / 2), 0)


def from_picture(corners: np.ndarray, polygon: np.ndarray) -> np.ndarray:
    """Polygon given in shares of a picture, placed between its four corners.

    The index turns around the picture from its bottom left corner.
    """
    bottom_left, bottom_right, top_right, top_left = corners
    across, down = polygon[:, :1], polygon[:, 1:]
    top = top_left + (top_right - top_left) * across
    bottom = bottom_left + (bottom_right - bottom_left) * across
    return top + (bottom - top) * down


# --- All the collections ------------------------------------------------------


@dataclass
class Job:
    slot: str
    group: Group | None
    frame: Frame
    size: float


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


def jobs_for(fetch: Fetch, survey: DeepSurvey, verified: dict[str, Any]) -> list[Job]:
    if survey.slot in PICTURE_INDEX:
        covered = coverage_cells(verified, 10)
        grid = HEALPix(nside=1 << 10, order="nested")
        lon, lat = grid.healpix_to_lonlat(covered)
        centres = unit_vectors(lon.to_value(u.deg), lat.to_value(u.deg))
        jobs = []
        for group in group_pictures(survey.slot, list_pictures(fetch, survey, covered)):
            middle = unit_vectors(np.array(group.ra), np.array(group.dec))
            # Pictures whose position was refused are not shown at all.
            apart = np.degrees(np.arccos(np.clip(centres @ middle, -1, 1)).min())
            if apart < group.radius + 0.05:
                frame = Frame(group.ra, group.dec, group.radius)
                jobs.append(Job(survey.slot, group, frame, group.radius))
        return jobs
    if survey.pictures:
        frame = frame_of_cells(coverage_cells(verified, 8), 8, 0.02)
        return [Job(survey.slot, None, frame, 0.2)]
    return [
        Job(survey.slot, None, frame_of_cells(np.array([cell]), SURVEY_ORDER, 0.25), 0.3)
        for cell in coverage_cells(verified, SURVEY_ORDER)
    ]


_workshop: Workshop | None = None


def _start_worker(cache: Path | None) -> None:
    global _workshop
    _workshop = Workshop(Downloader(cache), {survey.slot: survey for survey in DEEP_SURVEYS})


def _run(job: Job, below: list[Entry]) -> tuple[Entry, Halo | None] | None:
    assert _workshop is not None
    if job.group is not None:
        return _workshop.blend(job.group, below)
    entry = _workshop.whole_survey(job.slot, below, job.frame, job.size)
    return (entry, None) if entry else None


def _near(first: Frame, second: Frame) -> bool:
    a = unit_vectors(np.array(first.ra), np.array(first.dec))
    b = unit_vectors(np.array(second.ra), np.array(second.dec))
    apart = math.degrees(math.acos(float(np.clip(a @ b, -1, 1))))
    return apart < 1.5 * (first.half + second.half)


# --- Files read by the viewer -------------------------------------------------

MAGIC = b"SKYB"
# Grids go beyond 0-255 where they continue a slope outside their piece.
VALUE_STEP = 1.6
CORRECTION_ZERO = 128
LEVEL_ZERO = 48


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
            record["shapes"] = [np.round(shape, 6).ravel().tolist() for shape in entry.shapes]
            record["bands"] = [round(band, 6) for band in entry.bands]
            record["pieces"] = [
                {
                    "shapes": piece.shapes,
                    "box": [round(float(value), 6) for value in piece.box],
                    "columns": piece.grid.shape[1],
                    "rows": piece.grid.shape[0],
                }
                for piece in entry.pieces
            ]
            for piece in entry.pieces:
                planes = piece.grid.transpose(2, 0, 1) / VALUE_STEP
                planes[:3] += CORRECTION_ZERO
                planes[3:] += LEVEL_ZERO
                chunks.append(_pack(planes))
        records.append(record)
    header = json.dumps(records, separators=(",", ":")).encode()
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
        shapes = [np.array(shape).reshape(-1, 2) for shape in record["shapes"]]
        entry = Entry(record["slot"], frame, grid, shapes, record["bands"])
        for piece in record["pieces"]:
            planes = take(6, piece["rows"], piece["columns"])
            planes[:3] -= CORRECTION_ZERO
            planes[3:] -= LEVEL_ZERO
            grid = planes.transpose(1, 2, 0) * VALUE_STEP
            entry.pieces.append(Piece(piece["shapes"], tuple(piece["box"]), grid))
        entries.append(entry)
    return entries


def shards_of(frame: Frame) -> list[int]:
    """Cells of the files in which a group must be found."""
    lon, lat = frame.sky(*frame.grid(9))
    grid = HEALPix(nside=1 << SHARD_ORDER, order="nested")
    return np.unique(grid.lonlat_to_healpix(lon.ravel() * u.deg, lat.ravel() * u.deg)).tolist()


def opaque_cells(entries: Iterable[Entry], cells: np.ndarray) -> np.ndarray:
    """Cells where the blended images leave nothing visible underneath."""
    grid = HEALPix(nside=1 << INTERIOR_ORDER, order="nested")
    steps = np.linspace(0, 1, 5)
    dx, dy = (axis.ravel() for axis in np.meshgrid(steps, steps))
    lon, lat = grid.healpix_to_lonlat(
        np.repeat(cells, len(dx)), dx=np.tile(dx, len(cells)), dy=np.tile(dy, len(cells))
    )
    lon, lat = lon.to_value(u.deg), lat.to_value(u.deg)
    hidden = np.zeros(len(cells), dtype=bool)
    for entry in entries:
        x, y = entry.frame.project(lon, lat)
        known = np.isfinite(x) & (np.abs(x) <= 1) & (np.abs(y) <= 1)
        x, y = np.where(known, x, 0), np.where(known, y, 0)
        alpha = np.where(known, read_grid(entry.alpha, (x + 1) / 2, (y + 1) / 2), 0)
        hidden |= (alpha.reshape(len(cells), -1) > 0.995).all(axis=1)
    return cells[hidden]


def build(cache: Path | None, catalog: Path, output: Path, workers: int, only: set[str]) -> None:
    verified = json.loads(catalog.read_text())
    records = {item["slot"]: item for item in verified["surveys"]}
    fetch = Downloader(cache)
    output.mkdir(parents=True, exist_ok=True)
    done: dict[str, list[Entry]] = {}
    halos: list[Halo] = []
    kept = [entry for path in sorted(output.glob("*.bin")) for entry in decode(path.read_bytes())]
    for survey in DEEP_SURVEYS:
        if survey.slot not in records:
            continue
        if only and survey.slot not in only:
            seen = {e.frame: e for e in kept if isinstance(e, Entry) and e.slot == survey.slot}
            done[survey.slot] = list(seen.values())
            continue
        jobs = jobs_for(fetch, survey, records[survey.slot])
        lower = [entry for entries in done.values() for entry in entries]
        below = [[entry for entry in lower if _near(entry.frame, job.frame)] for job in jobs]
        with ProcessPoolExecutor(workers, initializer=_start_worker, initargs=(cache,)) as pool:
            results = [result for result in pool.map(_run, jobs, below) if result is not None]
        done[survey.slot] = [entry for entry, _ in results]
        halos += [halo for _, halo in results if halo is not None]
        logger.info(json.dumps({"slot": survey.slot, "jobs": len(jobs), "blended": len(results)}))
    if only:
        halos = halos or [entry for entry in kept if isinstance(entry, Halo)]
    for path in output.glob("*.bin"):
        path.unlink()
    pictures = {survey.slot for survey in DEEP_SURVEYS if survey.pictures}
    files: dict[str, list[Entry | Halo]] = {"halos": list(halos)}
    for slot, entries in done.items():
        kind = "pictures" if slot in pictures else "surveys"
        for entry in entries:
            for cell in shards_of(entry.frame):
                files.setdefault(f"{kind}-{cell}", []).append(entry)
    for name, content in files.items():
        (output / f"{name}.bin").write_bytes(encode(content))
    for slot in pictures & done.keys():
        moc = {int(o): np.array(c, dtype=np.int64) for o, c in records[slot]["interior"].items()}
        if moc:
            inside = opaque_cells(done[slot], cells_at_order(moc, INTERIOR_ORDER))
            records[slot]["interior"] = compact_cells(inside, INTERIOR_ORDER)
    catalog.write_text(json.dumps(verified, separators=(",", ":")) + "\n")


def main(arguments: Sequence[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    root = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    root.add_argument("--cache-dir", type=Path)
    root.add_argument("--catalog", type=Path, required=True, help="file of deep_sky_catalog.py")
    root.add_argument("--output", type=Path, required=True, help="folder of the blending files")
    root.add_argument("--slot", action="append", choices=[item.slot for item in DEEP_SURVEYS])
    root.add_argument("--workers", type=int, default=4)
    args = root.parse_args(arguments)
    build(args.cache_dir, args.catalog, args.output, args.workers, set(args.slot or []))


if __name__ == "__main__":
    main()
