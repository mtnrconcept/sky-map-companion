"""Find the public deep-sky images that really improve the closest zoom.

The map shows DSS2, sharpened with the stars of Pan-STARRS. This tool only
answers one question: where does a public image show finer detail than
Pan-STARRS, at the right place? The stars of every image are compared with
those of the background, or with the Gaia catalogue, before it is accepted:
outreach pictures are often placed by hand and would make the stars jump when
they appear.

Nothing is copied: the images stay on their public servers. The result is a
small coverage file read by the web viewer.

It uses the Python packages of workers/science but lives outside that folder,
where any change makes the M31 workflow rebuild its mosaic in production.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
from http.client import HTTPException
from io import BytesIO
import json
import logging
import math
from pathlib import Path
import time
from typing import Any
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from astropy.io import fits
from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
from scipy.stats import poisson
import sep


logger = logging.getLogger("sky_deep_catalog")

ALIGNMENT_ORDER = 10
SHARPNESS_ORDER = 12
TILE_SIZE = 512
# The background is Pan-STARRS: 1.2 arcsec stars on 0.2 arcsec pixels.
BACKGROUND_PIXEL_ARCSEC = 0.2013
MAX_STAR_SIZE_ARCSEC = 0.8
MAX_OFFSET_ARCSEC = 0.35

SEARCH_RADIUS_ARCSEC = 8.0
MATCH_RADIUS_ARCSEC = 0.35
MAX_CHANCE_PROBABILITY = 0.02
MAX_ALIGNMENT_TILES = 4
ENOUGH_STARS = 5
GAIA_EPOCH = 2016.0
IMAGE_EPOCH = 2015.0
GAIA_URL = "https://vizier.cfa.harvard.edu/viz-bin/asu-tsv"
# Both aligned on Gaia. The viewer places its stars on Pan-STARRS.
NORTH_BACKGROUND = ("https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-i-r-g", "jpg")
SOUTH_BACKGROUND = (
    "https://alasky.cds.unistra.fr/DESI-legacy-surveys/DR10/CDS_P_DESI-Legacy-Surveys_DR10_color",
    "png",
)
NORTH_LIMIT_DEG = -29.5
REGISTRY_URL = "https://alasky.cds.unistra.fr/MocServer/query"

# Large surveys are checked by patches of this order, collections of pictures
# one picture at a time.
PATCH_ORDER = 4
SURVEY_COVERAGE_ORDER = 8
INTERIOR_ORDER = 11


@dataclass(frozen=True)
class DeepSurvey:
    slot: str
    survey_id: str
    url: str
    #: A few separate fields rather than one large area.
    pictures: bool
    #: Its stars must be at least this small, in arcseconds.
    largest_star: float = MAX_STAR_SIZE_ARCSEC


# Chosen by eye among the registry surveys finer than the background. Left out:
# GOODS (cyan cast), Euclid ERO (violet nebulae, washed out galaxies), MATLAS and
# the Fornax survey (no visible gain), HSC and CFHTLS (black bars across bright
# stars), GALACTICNUCLEUS (coloured stripes), the whole archive of Hubble (black
# and white, satellite trails, a seam around every exposure).
# Pictures published one by one are the work of picture_catalog.py.
_CDS = "https://alasky.cds.unistra.fr"
_ESA = "https://esdchips.esac.esa.int"
DEEP_SURVEYS: tuple[DeepSurvey, ...] = (
    # Seen through the atmosphere, but much deeper than the background, and
    # never burnt out in the nebulae.
    DeepSurvey(
        "rubin",
        "CDS/P/Rubin/FirstLook",
        f"{_CDS}/Rubin/CDS_P_Rubin_FirstLook",
        False,
        2.0,
    ),
    DeepSurvey(
        "euclid-q1",
        "CDS/P/Euclid/Q1/color-azulero",
        f"{_CDS}/Euclid/Q1/CDS_P_Euclid_Q1_color-azulero",
        False,
    ),
    DeepSurvey(
        "euclid-dr1",
        "ESAC/P/EUC/COLOUR_HANNA",
        f"{_ESA}/Euclid/DR1/COLOUR_WIDE",
        False,
    ),
    # Smaller parts of the same survey, prepared with care for the press: the
    # large galaxies are whole.
    DeepSurvey(
        "euclid-south", "ESAC/P/EWS-DR1-SouthPR", f"{_ESA}/Euclid/DR1/EWS-DR1-South", False
    ),
    DeepSurvey("euclid-north", "ESAC/P/EWS-DR1-North", f"{_ESA}/Euclid/DR1/EWS-DR1-North", False),
    DeepSurvey(
        "euclid-bulge",
        "ESAC/P/Q2-EGBS-PNG-RGB_HIPS",
        f"{_ESA}/EuclidOutreach/Q2-EGBS-PNG-RGB_HIPS",
        False,
        # So many stars that they touch and are measured together.
        1.2,
    ),
    DeepSurvey("phat", "CDS/P/HST/PHAT/color", f"{_CDS}/PHAT/color", True),
    DeepSurvey(
        "cosmos-web",
        "CDS/P/COSMOS-Web/DR1/NIRCam/color",
        f"{_CDS}/COSMOS-Web/CDS_P_COSMOS-Web_DR1_NIRCam_color",
        True,
    ),
)


class SourceUnavailable(RuntimeError):
    """A server did not answer; the same check may succeed later."""


class Downloader:
    """Polite HTTP reader with an optional disk cache for repeated checks."""

    def __init__(self, cache: Path | None = None, *, attempts: int = 3) -> None:
        self.cache = cache
        self.attempts = attempts
        if cache is not None:
            cache.mkdir(parents=True, exist_ok=True)

    def __call__(self, url: str) -> bytes | None:
        """Content of a URL, or None when the server says it does not exist."""
        stored = self.cache / hashlib.sha256(url.encode()).hexdigest() if self.cache else None
        if stored is not None and stored.is_file():
            return stored.read_bytes() or None
        content = self._download(url)
        if stored is not None:
            stored.write_bytes(content or b"")
        return content

    def _download(self, url: str) -> bytes | None:
        request = Request(url, headers={"User-Agent": "sky-map-companion/1 deep-sky-catalog"})
        for attempt in range(self.attempts):
            try:
                with urlopen(request, timeout=90) as response:
                    return bytes(response.read())
            except HTTPError as error:
                if error.code in (403, 404):
                    return None
                failure: Exception = error
            except (OSError, HTTPException) as error:
                failure = error
            time.sleep(1 + attempt)
        raise SourceUnavailable(f"{url} is unavailable: {failure}")


def read_moc(content: bytes) -> dict[int, np.ndarray]:
    """Cells of a coverage map by HEALPix order (NUNIQ serialization)."""
    with fits.open(BytesIO(content)) as hdus:
        table = hdus[1]
        if str(table.header.get("ORDERING", "NUNIQ")).strip() != "NUNIQ":
            raise ValueError("unsupported coverage map serialization")
        uniq = np.asarray(table.data.field(0), dtype=np.int64)
    order = ((np.log2(uniq.astype(float) / 4) + 1e-12) // 2).astype(int)
    return {
        int(value): np.sort(uniq[order == value] - 4 * 4 ** int(value))
        for value in np.unique(order)
    }


def cells_at_order(moc: dict[int, np.ndarray], order: int) -> np.ndarray:
    """Every cell of an order touched by the coverage."""
    parts = []
    for own, cells in moc.items():
        if own >= order:
            parts.append(cells >> (2 * (own - order)))
        else:
            count = 4 ** (order - own)
            parts.append((cells[:, None] * count + np.arange(count)).ravel())
    return np.unique(np.concatenate(parts)) if parts else np.empty(0, dtype=np.int64)


def filled_cells(moc: dict[int, np.ndarray], order: int) -> np.ndarray:
    """Cells of an order that contain no hole at all."""
    whole = [cells_at_order({own: cells}, order) for own, cells in moc.items() if own <= order]
    finer = {own: cells for own, cells in moc.items() if own > order}
    if finer:
        parents = np.concatenate([cells >> (2 * (own - order)) for own, cells in finer.items()])
        areas = np.concatenate(
            [np.full(len(cells), 0.25 ** (own - order)) for own, cells in finer.items()]
        )
        unique, inverse = np.unique(parents, return_inverse=True)
        whole.append(unique[np.bincount(inverse, weights=areas) > 1 - 1e-9])
    return np.unique(np.concatenate(whole)) if whole else np.empty(0, dtype=np.int64)


def split_pictures(cells: np.ndarray, order: int) -> list[np.ndarray]:
    """Groups of touching cells: one group per isolated picture."""
    grid = HEALPix(nside=1 << order, order="nested")
    neighbours = np.asarray(grid.neighbours(cells))
    position = {int(cell): row for row, cell in enumerate(cells)}
    seen = np.zeros(len(cells), dtype=bool)
    groups = []
    for start in range(len(cells)):
        if seen[start]:
            continue
        seen[start] = True
        pending, group = [start], []
        while pending:
            row = pending.pop()
            group.append(row)
            for neighbour in neighbours[:, row]:
                found = position.get(int(neighbour))
                if found is not None and not seen[found]:
                    seen[found] = True
                    pending.append(found)
        groups.append(np.sort(cells[group]))
    return groups


def split_patches(cells: np.ndarray, order: int) -> list[np.ndarray]:
    patches = cells >> (2 * (order - PATCH_ORDER))
    return [cells[patches == patch] for patch in np.unique(patches)]


def most_central(cells: np.ndarray, order: int) -> list[int]:
    grid = HEALPix(nside=1 << order, order="nested")
    longitude, latitude = grid.healpix_to_lonlat(cells)
    vectors = np.column_stack(
        [
            np.cos(latitude.value) * np.cos(longitude.value),
            np.cos(latitude.value) * np.sin(longitude.value),
            np.sin(latitude.value),
        ]
    )
    return [int(cell) for cell in cells[np.argsort(-(vectors @ vectors.mean(axis=0)))]]


@dataclass(frozen=True)
class Tile:
    luminance: np.ndarray
    missing: np.ndarray

    @property
    def observed_fraction(self) -> float:
        return float(1 - self.missing.mean())


def read_tile(
    fetch: Callable[[str], bytes | None],
    root: str,
    order: int,
    index: int,
    extension: str = "png",
) -> Tile | None:
    content = fetch(f"{root}/Norder{order}/Dir{index // 10_000 * 10_000}/Npix{index}.{extension}")
    if content is None:
        return None
    with Image.open(BytesIO(content)) as image:
        pixels = np.asarray(image.convert("RGBA"), dtype=np.float32)
    if pixels.shape[:2] != (TILE_SIZE, TILE_SIZE):
        raise ValueError("unexpected HiPS tile size")
    return Tile(np.ascontiguousarray(pixels[..., :3].mean(axis=2)), pixels[..., 3] < 200)


def _detect(tile: Tile) -> tuple[np.ndarray, np.ndarray]:
    background = sep.Background(tile.luminance, mask=tile.missing, bw=24, bh=24)
    residual = tile.luminance - background.back()
    residual[tile.missing] = 0
    noise = max(float(background.globalrms), 1.0)
    # Towards the centre of the Galaxy, the stars of a whole tile touch each other.
    sep.set_sub_object_limit(1 << 16)
    sources = sep.extract(residual, 4.0, err=noise, mask=tile.missing, minarea=4)
    return residual, sources[(sources["a"] < 1.8 * sources["b"]) & (sources["flag"] < 2)]


def star_size_arcsec(tile: Tile, order: int) -> float | None:
    """Width of the sharpest objects, None without enough of them."""
    residual, sources = _detect(tile)
    if len(sources) < 3:
        return None
    radius, flags = sep.flux_radius(
        residual,
        sources["x"],
        sources["y"],
        np.minimum(6 * sources["a"], 20),
        0.5,
        mask=tile.missing,
    )
    radius = radius[(flags == 0) & (radius > 0.5)]
    if len(radius) < 3:
        return None
    pixel = math.sqrt(4 * math.pi / 12) * 180 / math.pi * 3600 / (2**order * TILE_SIZE)
    return float(2 * np.percentile(radius, 25) * pixel)


def star_positions(tile: Tile, order: int, index: int) -> np.ndarray:
    """ICRS positions, in degrees, of the compact sources of a tile."""
    _residual, sources = _detect(tile)
    if len(sources) == 0:
        return np.empty((0, 2))
    grid = HEALPix(nside=1 << order, order="nested")
    # Image rows follow the HEALPix x axis, see workers/science hips_geometry.
    longitude, latitude = grid.healpix_to_lonlat(
        np.full(len(sources), index, dtype=np.int64),
        dx=np.clip((sources["y"] + 0.5) / TILE_SIZE, 0, 1),
        dy=np.clip((sources["x"] + 0.5) / TILE_SIZE, 0, 1),
    )
    return np.column_stack([longitude.to_value(u.deg), latitude.to_value(u.deg)])


def gaia_stars(fetch: Callable[[str], bytes | None], ra: float, dec: float) -> np.ndarray:
    """Gaia DR3 positions around a point, moved to the epoch of the images."""
    query = urlencode(
        {
            "-source": "I/355/gaiadr3",
            "-c": f"{ra:.6f} {dec:+.6f}",
            "-c.rm": "2.6",
            "-out": "RA_ICRS,DE_ICRS,pmRA,pmDE",
            "Gmag": "<20",
            "-out.max": "1500",
            "-sort": "Gmag",
        },
        quote_via=quote,
    )
    content = fetch(f"{GAIA_URL}?{query}")
    rows = []
    for line in (content or b"").decode("utf-8", "replace").splitlines():
        columns = [value.strip() for value in line.split("\t")]
        try:
            position = float(columns[0]), float(columns[1])
            motion = float(columns[2] or 0), float(columns[3] or 0)
        except (IndexError, ValueError):
            continue
        years = IMAGE_EPOCH - GAIA_EPOCH
        rows.append(
            (
                position[0] + motion[0] * years / 3.6e6 / math.cos(math.radians(position[1])),
                position[1] + motion[1] * years / 3.6e6,
            )
        )
    return np.array(rows).reshape(-1, 2)


@dataclass
class OffsetVotes:
    """Differences between the stars of an image and all their reference neighbours.

    A misplaced picture shifts all its stars together, so the true offset is
    the only one repeated by several stars.
    """

    votes: list[np.ndarray] = field(default_factory=list)

    def add(self, measured: np.ndarray, reference: np.ndarray) -> None:
        if len(measured) == 0 or len(reference) == 0:
            return
        centre = reference.mean(axis=0) if len(reference) > 1 else reference[0]
        scale = np.array([math.cos(math.radians(centre[1])), 1.0]) * 3600

        def plane(points: np.ndarray) -> np.ndarray:
            difference = points - centre
            difference[:, 0] = (difference[:, 0] + 180) % 360 - 180
            return difference * scale

        image, stars = plane(measured), plane(reference)
        neighbours = cKDTree(image).query_ball_point(stars, SEARCH_RADIUS_ARCSEC)
        self.votes += [image[found] - stars[row] for row, found in enumerate(neighbours) if found]

    def result(self) -> tuple[float, int] | None:
        """Offset in arcseconds and number of agreeing stars, if beyond chance."""
        if not self.votes:
            return None
        votes = np.concatenate(self.votes)
        counts = cKDTree(votes).query_ball_point(votes, MATCH_RADIUS_ARCSEC, return_length=True)
        best = int(np.argmax(counts))
        agreeing = int(counts[best])
        expected = (len(votes) - 1) * (MATCH_RADIUS_ARCSEC / SEARCH_RADIUS_ARCSEC) ** 2
        chance = len(votes) * float(poisson.sf(agreeing - 2, expected))
        if agreeing < 2 or chance > MAX_CHANCE_PROBABILITY:
            return None
        near = np.hypot(*(votes - votes[best]).T) <= MATCH_RADIUS_ARCSEC
        return float(np.hypot(*np.median(votes[near], axis=0))), agreeing


@dataclass(frozen=True)
class Verdict:
    accepted: bool
    reason: str
    offset_arcsec: float | None = None
    stars: int = 0
    star_size_arcsec: float | None = None


def judge(
    offset: tuple[float, int] | None,
    size: float | None,
    largest_star: float = MAX_STAR_SIZE_ARCSEC,
) -> Verdict:
    if size is not None and size > largest_star:
        return Verdict(False, "not sharper than the background", star_size_arcsec=size)
    if offset is None:
        return Verdict(False, "position cannot be verified", star_size_arcsec=size)
    if offset[0] > MAX_OFFSET_ARCSEC:
        return Verdict(False, "misplaced", offset[0], offset[1], size)
    return Verdict(True, "verified", offset[0], offset[1], size)


def _cell_centre(index: int, order: int = ALIGNMENT_ORDER) -> tuple[float, float]:
    grid = HEALPix(nside=1 << order, order="nested")
    longitude, latitude = grid.healpix_to_lonlat([index])
    return float(longitude.to_value(u.deg)[0]), float(latitude.to_value(u.deg)[0])


def _background_stars(fetch: Callable[[str], bytes | None], index: int) -> np.ndarray:
    north = _cell_centre(index)[1] > NORTH_LIMIT_DEG
    root, extension = NORTH_BACKGROUND if north else SOUTH_BACKGROUND
    tile = read_tile(fetch, root, ALIGNMENT_ORDER, index, extension)
    if tile is None or tile.missing.all():
        return np.empty((0, 2))
    return star_positions(tile, ALIGNMENT_ORDER, index)


def _densest_descendant(tile: Tile, index: int, levels: int) -> int:
    """Child cell, some orders deeper, that holds the most image."""
    parts = 1 << levels
    size = TILE_SIZE // parts
    seen = (~tile.missing).reshape(parts, size, parts, size).mean(axis=(1, 3))
    row, column = np.unravel_index(int(np.argmax(seen)), seen.shape)
    child = 0
    for bit in range(levels):
        child |= ((int(row) >> bit) & 1) << (2 * bit) | ((int(column) >> bit) & 1) << (2 * bit + 1)
    return index * parts * parts + child


def verify(
    fetch: Callable[[str], bytes | None],
    root: str,
    cells: np.ndarray,
    largest_star: float = MAX_STAR_SIZE_ARCSEC,
) -> Verdict:
    """Check the sharpness then the position of one picture or patch."""
    background, catalogue = OffsetVotes(), OffsetVotes()
    size: float | None = None
    tiles: list[tuple[int, np.ndarray]] = []
    for index in most_central(cells, ALIGNMENT_ORDER):
        if len(tiles) == MAX_ALIGNMENT_TILES:
            break
        tile = read_tile(fetch, root, ALIGNMENT_ORDER, index)
        if tile is None or tile.observed_fraction < 0.05:
            continue
        if size is None:
            detail = read_tile(
                fetch,
                root,
                SHARPNESS_ORDER,
                _densest_descendant(tile, index, SHARPNESS_ORDER - ALIGNMENT_ORDER),
            )
            size = star_size_arcsec(detail, SHARPNESS_ORDER) if detail else None
            if size is not None and size > largest_star:
                return judge(None, size, largest_star)
        stars = star_positions(tile, ALIGNMENT_ORDER, index)
        tiles.append((index, stars))
        background.add(stars, _background_stars(fetch, index))
        found = background.result()
        if found is not None and found[1] >= ENOUGH_STARS and found[0] <= MAX_OFFSET_ARCSEC:
            return judge(found, size, largest_star)
    # The background is itself up to 0.45 arcsec off in places and dust hides
    # its stars in others: Gaia, the true positions, has the last word.
    for index, stars in tiles:
        catalogue.add(stars, gaia_stars(fetch, *_cell_centre(index)))
        if (catalogue.result() or (0, 0))[1] >= ENOUGH_STARS:
            break
    return judge(catalogue.result() or background.result(), size, largest_star)


def compact_cells(cells: Iterable[int], order: int) -> dict[str, list[int]]:
    """Aladin JSON coverage: four complete siblings become their parent."""
    compact: dict[str, list[int]] = {}
    current = np.unique(np.fromiter(cells, dtype=np.int64))
    while order > 0 and len(current):
        parents, counts = np.unique(current >> 2, return_counts=True)
        full = parents[counts == 4]
        alone = current[~np.isin(current >> 2, full)]
        if len(alone):
            compact[str(order)] = [int(cell) for cell in alone]
        current, order = full, order - 1
    if len(current):
        compact[str(order)] = [int(cell) for cell in current]
    return dict(sorted(compact.items(), key=lambda item: int(item[0])))


def check_survey(
    fetch: Callable[[str], bytes | None], survey: DeepSurvey, *, workers: int = 6
) -> dict[str, Any]:
    content = fetch(f"{survey.url}/Moc.fits")
    if content is None:
        raise RuntimeError(f"{survey.survey_id} has no coverage map")
    moc = read_moc(content)
    cells = cells_at_order(moc, ALIGNMENT_ORDER)
    groups = (split_pictures if survey.pictures else split_patches)(cells, ALIGNMENT_ORDER)

    def check(group: np.ndarray) -> Verdict:
        try:
            return verify(fetch, survey.url, group, survey.largest_star)
        except SourceUnavailable as error:
            logger.warning(str(error))
            return Verdict(False, "server unavailable, run again")

    with ThreadPoolExecutor(workers) as executor:
        verdicts = list(executor.map(check, groups))
    order = ALIGNMENT_ORDER if survey.pictures else SURVEY_COVERAGE_ORDER
    accepted = [
        group >> (2 * (ALIGNMENT_ORDER - order))
        for group, verdict in zip(groups, verdicts, strict=True)
        if verdict.accepted
    ]
    targets = []
    if survey.pictures:
        # Finer than the groups, whose cells are as large as some pictures.
        fine = cells_at_order(moc, SHARPNESS_ORDER)
        owners = fine >> (2 * (SHARPNESS_ORDER - ALIGNMENT_ORDER))
        for group, verdict in zip(groups, verdicts, strict=True):
            if verdict.accepted:
                middle = most_central(fine[np.isin(owners, group)], SHARPNESS_ORDER)[0]
                targets.append([round(v, 4) for v in _cell_centre(middle, SHARPNESS_ORDER)])
    interior = np.empty(0, dtype=np.int64)
    if survey.pictures and accepted:
        interior = filled_cells(moc, INTERIOR_ORDER)
        shift = 2 * (INTERIOR_ORDER - ALIGNMENT_ORDER)
        interior = interior[np.isin(interior >> shift, np.concatenate(accepted))]
    reasons: dict[str, int] = {}
    for verdict in verdicts:
        reasons[verdict.reason] = reasons.get(verdict.reason, 0) + 1
    offsets = [v.offset_arcsec for v in verdicts if v.accepted and v.offset_arcsec is not None]
    sizes = [v.star_size_arcsec for v in verdicts if v.accepted and v.star_size_arcsec is not None]
    logger.info(json.dumps({"survey": survey.survey_id, "groups": len(groups), **reasons}))
    return {
        "slot": survey.slot,
        "surveyId": survey.survey_id,
        "url": survey.url,
        "checked": len(groups),
        "accepted": len(accepted),
        "medianOffsetArcsec": round(float(np.median(offsets)), 3) if offsets else None,
        "medianStarSizeArcsec": round(float(np.median(sizes)), 2) if sizes else None,
        "coverage": compact_cells(np.concatenate(accepted), order) if accepted else {},
        # Cells without any hole: images underneath cannot be seen there.
        "interior": compact_cells(interior, INTERIOR_ORDER),
        # Centres of the pictures, to offer them to visitors.
        "targets": targets,
    }


def discover(fetch: Callable[[str], bytes | None]) -> list[dict[str, Any]]:
    """Colour surveys of the public registry finer than the background."""
    query = urlencode(
        {
            "expr": "hips_service_url=* && dataproduct_type=image && hips_order>=12",
            "get": "record",
            "fmt": "json",
        }
    )
    records = json.loads(fetch(f"{REGISTRY_URL}?{query}") or b"[]")
    known = {survey.survey_id for survey in DEEP_SURVEYS}
    found = []
    for record in records:
        text = {key: value if isinstance(value, str) else " ".join(value) for key, value in record.items()}
        if "color" not in text.get("dataproduct_subtype", ""):
            continue
        if not any(name in text.get("obs_regime", "") for name in ("Optical", "Infrared")):
            continue
        found.append(
            {
                "surveyId": text["ID"],
                "title": text.get("obs_title", ""),
                "order": int(text["hips_order"]),
                "skyFraction": float(text.get("moc_sky_fraction") or 0),
                "format": text.get("hips_tile_format", ""),
                "used": text["ID"] in known,
            }
        )
    return sorted(found, key=lambda item: -item["skyFraction"])


def main(arguments: Sequence[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    root = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    root.add_argument("--cache-dir", type=Path)
    commands = root.add_subparsers(dest="command", required=True)
    commands.add_parser("discover", help="list registry surveys finer than the background")
    check = commands.add_parser("verify", help="check every image and write the coverage file")
    check.add_argument("--output", type=Path, required=True)
    check.add_argument("--slot", action="append", choices=[item.slot for item in DEEP_SURVEYS])
    check.add_argument("--workers", type=int, default=6)
    args = root.parse_args(arguments)
    fetch = Downloader(args.cache_dir)
    if args.command == "discover":
        for item in discover(fetch):
            print(json.dumps(item, ensure_ascii=False))
        return
    # A partial check updates its surveys and keeps the others.
    previous = json.loads(args.output.read_text())["surveys"] if args.output.is_file() else []
    results = {item["slot"]: item for item in previous}
    for survey in DEEP_SURVEYS:
        if not args.slot or survey.slot in args.slot:
            results[survey.slot] = check_survey(fetch, survey, workers=args.workers)
    payload = {
        "generatedAt": datetime.now(timezone.utc).date().isoformat(),
        "backgroundPixelArcsec": BACKGROUND_PIXEL_ARCSEC,
        "surveys": [results[item.slot] for item in DEEP_SURVEYS if item.slot in results],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
