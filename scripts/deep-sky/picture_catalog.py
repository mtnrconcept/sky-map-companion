"""Find the public pictures of the deep sky and measure their exact position.

ESA/Hubble, ESA/Webb, ESO and NOIRLab publish their pictures under the CC BY
4.0 licence, with an approximate position. This tool

  1. reads their four catalogues;
  2. keeps the pictures finer than the background, without the annotated
     versions, drawings, other wavelengths and duplicates;
  3. recognises known stars in each picture, then computes where every pixel
     really is: shift, rotation, scale and, with enough stars, distortion.

A picture is only refused when no reference confirms its place. Nothing is
copied: the result is a list of addresses and positions.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterable, Iterator, Sequence
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import csv
from dataclasses import asdict, dataclass, replace
import html
from io import BytesIO
from itertools import combinations
import json
import logging
import math
from pathlib import Path
import re
from typing import Any
from urllib.parse import quote, urlencode

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree
from scipy.stats import poisson
import sep

from deep_sky_catalog import GAIA_EPOCH, GAIA_URL, Downloader, SourceUnavailable


logger = logging.getLogger("sky_picture_catalog")
Image.MAX_IMAGE_PIXELS = None
sep.set_sub_object_limit(8192)

Fetch = Callable[[str], bytes | None]


@dataclass(frozen=True)
class Agency:
    feed: str
    images: str
    page: str
    #: Among equally fine pictures, the lowest rank wins.
    rank: int


AGENCIES = {
    "esahubble": Agency(
        "https://esahubble.org/images/d2d/",
        "https://cdn.esahubble.org/archives/images",
        "https://esahubble.org/images",
        0,
    ),
    "esawebb": Agency(
        "https://esawebb.org/images/d2d/",
        "https://cdn.esawebb.org/archives/images",
        "https://esawebb.org/images",
        0,
    ),
    "eso": Agency(
        "https://www.eso.org/public/images/d2d/",
        "https://cdn.eso.org/images",
        "https://www.eso.org/public/images",
        1,
    ),
    "noirlab": Agency(
        "https://noirlab.edu/public/images/d2d/",
        "https://storage.noirlab.edu/media/archives/images",
        "https://noirlab.edu/public/images",
        2,
    ),
}
LICENCE = "Creative Commons Attribution 4.0"
#: The sharpened background has pixels of 0.2 arcsec and stars of 1.2.
COARSEST_PIXEL_ARCSEC = 0.42
SMALLEST_SIDE = 700
SCALE_CLASSES = (0.07, 0.13, 0.26)
LEAST_NEW_AREA = 0.12

UNSUITABLE_TITLE = re.compile(
    r"annotat|compass|scale bar|label|comparison|compar|versus|\bvs\b|chart|\bmaps?\b|diagram|"
    r"illustrat|artist|impression|wide[- ]field|ground[- ]based|digiti[sz]ed|\bdss|x-ray|chandra|"
    r"radio|\bvla\b|\balma\b|apex|dark matter|spectr|before and after|pull[- ]?out|\binset|"
    r"callout|finder|simulat|\bmodel|time-?lapse|sequence of|difference|subtract|\bgrid|velocity|"
    r"kinemat|polari[sz]|magnetic field|movement|motion of|\borbit|collage|montage|"
    r"poster(?!-size)|infographic|galaxy zoo|black and white|monochrom|contour|reconstruct|"
    r"location of|position of|region around|sky around|field around|surroundings|"
    r"gravitational wave|muse[-_]|\btransit\b|occult|asteroid|\bcomet\b(?!-)|"
    r"(?:jupiter|saturn|\bmars|neptune|uranus|pluto|\bmoon|titan)\b(?!.*nebula)|kuiper|"
    r"exoplanet|\bstill\b|animation|video",
    re.IGNORECASE,
)
#: Seen by eye: bars of the detector, noise, or a drawing laid over the sky.
DAMAGED = {
    ("esahubble", "opo9603a"),
    ("esahubble", "potw1414a"),
    ("esahubble", "potw1720d"),
    ("eso", "16_sn-1987a_cc"),
    ("eso", "eso0311a"),
    ("eso", "eso0419c"),
    ("eso", "eso0736b"),
    ("eso", "eso0805a"),
    ("eso", "eso1114d"),
    ("eso", "eso9936a"),
    ("eso", "potw2504a"),
    ("noirlab", "noirlab2624a"),
}
#: Seen by eye: colours that match nothing around them (or a single tint), dark
#: stains on a bright nebula or galaxy, and wide infrared views, in which the
#: dark clouds and the bright nebulae of the background vanish.
FOREIGN = {
    ("esahubble", "heic1502a"),
    ("esahubble", "opo0902b"),
    ("esahubble", "opo0928e"),
    ("esahubble", "opo9621a2"),
    ("esahubble", "potw1101a"),
    ("esahubble", "potw1115a"),
    ("esahubble", "potw1401a"),
    ("esahubble", "potw1937a"),
    ("esahubble", "potw2511a"),
    ("esawebb", "weic2306a"),
    ("esawebb", "weic2306e"),
    ("esawebb", "weic2615a"),
    ("esawebb", "weic2615b"),
    ("eso", "eso0221c"),
    ("eso", "eso0949n"),
    ("eso", "eso1004c"),
    ("eso", "eso1322a"),
    ("eso", "eso1828a"),
    ("eso", "eso1920a"),
    ("eso", "eso2301a"),
    ("eso", "eso2307a"),
    ("eso", "eso2307b"),
    ("eso", "eso2307c"),
    ("eso", "eso2503a"),
    ("eso", "eso2516b"),
    ("eso", "eso9920v"),
    ("eso", "eso9948b"),
    ("eso", "potw2245a"),
    ("eso", "potw2329a"),
    ("noirlab", "Antennae-UV-Galex"),
    ("noirlab", "gemini-20080825-m2-9-0001"),
    ("noirlab", "geminiann10008a"),
    ("noirlab", "noao-02184"),
    ("noirlab", "noao-sh2-126"),
    ("noirlab", "noao-wr157"),
    ("noirlab", "noao1104a"),
    ("noirlab", "noaoann12008a"),
    ("noirlab", "noirlab2406g"),
}
#: Nothing new: a photo published again with an incomplete credit, or pieces of
#: Andromeda that the two Hubble mosaics already show.
REPEATED = {
    ("esahubble", "ann0820"),
    ("esahubble", "opo1203d"),
    ("noirlab", "noao-m31lgs_ubvIha"),
}
OTHER_WAVELENGTHS = re.compile(
    r"chandra|xmm|alma|apex|vla\b|very large array|spitzer|wise|galex|rosat|herschel|planck|"
    r"nustar|fermi|digitized|dss",
    re.IGNORECASE,
)


# --- Tangent plane ------------------------------------------------------------


def to_plane(lon: np.ndarray, lat: np.ndarray, ra: float, dec: float) -> np.ndarray:
    """Position on the plane touching the sky at a point, in degrees."""
    along, lat = np.radians(np.asarray(lon) - ra), np.radians(lat)
    centre = math.radians(dec)
    depth = math.sin(centre) * np.sin(lat) + math.cos(centre) * np.cos(lat) * np.cos(along)
    x = np.cos(lat) * np.sin(along) / depth
    y = (math.cos(centre) * np.sin(lat) - math.sin(centre) * np.cos(lat) * np.cos(along)) / depth
    return np.degrees(np.stack([x, y], axis=-1))


def to_sky(plane: np.ndarray, ra: float, dec: float) -> tuple[np.ndarray, np.ndarray]:
    x, y = np.radians(np.asarray(plane, dtype=float)).T
    centre = math.radians(dec)
    size = np.sqrt(1 + x * x + y * y)
    height = (math.sin(centre) + y * math.cos(centre)) / size
    lon = math.radians(ra) + np.arctan2(x, math.cos(centre) - y * math.sin(centre))
    return np.degrees(lon) % 360, np.degrees(np.arcsin(np.clip(height, -1, 1)))


# --- Pictures -----------------------------------------------------------------


@dataclass
class Photo:
    site: str
    id: str
    title: str
    credit: str
    date: str
    #: Size of the original picture, in pixels.
    size: tuple[int, int]
    #: Published position: reference point of the sky, its pixel, then the matrix.
    reference: tuple[float, float]
    pixel: tuple[float, float]
    matrix: tuple[tuple[float, float], tuple[float, float]]

    @property
    def scale_arcsec(self) -> float:
        return math.sqrt(abs(float(np.linalg.det(np.array(self.matrix))))) * 3600

    def published_plane(self, pixels: np.ndarray) -> np.ndarray:
        """Pixels counted from the bottom left corner, from 0 to the size."""
        return (np.asarray(pixels, dtype=float) - self.pixel) @ np.array(self.matrix).T

    def published_sky(self, pixels: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        return to_sky(self.published_plane(pixels), *self.reference)

    @property
    def corners(self) -> np.ndarray:
        width, height = self.size
        return np.array([[0, 0], [width, 0], [width, height], [0, height]], dtype=float)

    @property
    def area(self) -> float:
        """Square degrees."""
        return self.size[0] * self.size[1] * (self.scale_arcsec / 3600) ** 2


# The agencies publish their credits with paragraphs already glued together.
GLUED_PARAGRAPH = re.compile(r"(?<=[\w)])(?=(?:Acknowledg|Image [Pp]rocessing))")


def plain_text(content: str) -> str:
    """A title or a credit on one line, without markup."""
    text = " ".join(html.unescape(re.sub(r"<[^>]+>", "", content)).split())
    return GLUED_PARAGRAPH.sub(". ", text).replace("( ", "(")


def read_photo(site: str, record: dict[str, Any]) -> Photo | None:
    """A picture of a catalogue, if it is a usable picture of the sky."""
    if LICENCE not in record.get("Rights", ""):
        return None
    if (site, record["ID"]) in DAMAGED | FOREIGN | REPEATED or UNSUITABLE_TITLE.search(
        f"{record.get('Title', '')} {record['ID']}"
    ):
        return None
    for asset in record.get("Assets", []):
        observation = asset.get("ObservationData") or {}
        spatial = observation.get("Spatial") or {}
        scale, reference = spatial.get("Scale"), spatial.get("ReferenceValue")
        files = {item["ResourceType"]: item for item in asset.get("Resources", [])}
        size = (files.get("Large") or files.get("Original") or {}).get("Dimensions")
        if not (scale and reference and size) or min(size) < SMALLEST_SIDE:
            continue
        if OTHER_WAVELENGTHS.search(" ".join(filter(None, observation.get("Facility") or []))):
            return None
        published = spatial.get("ReferenceDimension") or size
        ratio = np.array([size[0] / published[0], size[1] / published[1]])
        middle = [published[0] / 2 + 0.5, published[1] / 2 + 0.5]
        pixel = (np.array(spatial.get("ReferencePixel") or middle, dtype=float) - 0.5) * ratio
        step = np.array(scale[:2], dtype=float) / ratio
        turn = math.radians(float(spatial.get("Rotation") or 0))
        photo = Photo(
            site,
            record["ID"],
            plain_text(record.get("Title", "")),
            plain_text(record.get("Credit", "")),
            record.get("PublicationDate", "")[:10],
            (int(size[0]), int(size[1])),
            (float(reference[0]), float(reference[1])),
            (float(pixel[0]), float(pixel[1])),
            (
                (step[0] * math.cos(turn), -step[1] * math.sin(turn)),
                (step[0] * math.sin(turn), step[1] * math.cos(turn)),
            ),
        )
        if 0.004 < photo.scale_arcsec <= COARSEST_PIXEL_ARCSEC:
            return photo
    return None


def read_feeds(fetch: Fetch) -> list[Photo]:
    def pages(site: str) -> list[dict[str, Any]]:
        feed = AGENCIES[site].feed
        first = json.loads(fetch(f"{feed}?page=1") or b"{}")
        count = math.ceil(first["Count"] / max(1, len(first["Collections"])))
        with ThreadPoolExecutor(4) as executor:
            others = executor.map(
                lambda page: json.loads(fetch(f"{feed}?page={page}") or b"{}"),
                range(2, count + 1),
            )
            return [first, *others]

    found: dict[tuple[str, str], Photo] = {}
    for site in AGENCIES:
        for page in pages(site):
            for record in page.get("Collections", []):
                photo = read_photo(site, record)
                if photo is not None:
                    found[site, photo.id] = photo
    return list(found.values())


def inside(points: np.ndarray, polygon: np.ndarray) -> np.ndarray:
    result = np.zeros(len(points), dtype=bool)
    x, y = points.T
    for (x1, y1), (x2, y2) in zip(polygon, np.roll(polygon, -1, axis=0), strict=True):
        if y1 != y2:
            crosses = (y1 > y) != (y2 > y)
            result ^= crosses & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return result


def preference(photo: Photo) -> tuple[int, int, float]:
    """Finest first, then the agency, then the widest. Early processings come last."""
    fineness = sum(photo.scale_arcsec >= limit for limit in SCALE_CLASSES)
    old = 0.3 if photo.date < "2002" else 1.0
    return fineness, AGENCIES[photo.site].rank, -photo.area * old


def without_duplicates(photos: Sequence[Photo]) -> list[Photo]:
    """Drop the crops and versions that show nothing new."""
    ordered = sorted(photos, key=preference)
    centres = np.array([np.ravel(p.published_sky([np.array(p.size) / 2])) for p in ordered])
    radii = np.array([math.sqrt(p.area * 2) for p in ordered])
    lon, lat = np.radians(centres.T)
    vectors = np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], -1)
    steps = np.linspace(0.03, 0.97, 24)
    grid = np.stack(np.meshgrid(steps, steps), axis=-1).reshape(-1, 2)
    kept: list[int] = []
    for i, photo in enumerate(ordered):
        ra, dec = centres[i]
        points = to_plane(*photo.published_sky(grid * photo.size), ra, dec)
        covered = np.zeros(len(points), dtype=bool)
        for j in kept:
            other = ordered[j]
            apart = math.degrees(math.acos(float(np.clip(vectors[i] @ vectors[j], -1, 1))))
            as_fine = other.scale_arcsec <= max(0.05, 1.35 * photo.scale_arcsec)
            if as_fine and apart < radii[i] + radii[j]:
                outline = to_plane(*other.published_sky(other.corners), ra, dec)
                covered |= inside(points, outline)
        if 1 - covered.mean() >= LEAST_NEW_AREA:
            kept.append(i)
    return [ordered[i] for i in kept]


# --- Tiles of the originals ---------------------------------------------------


@dataclass(frozen=True)
class Pyramid:
    """Zoomify layout: tiles of 256 pixels, each level half the size of the next.

    Half of an odd size is not a whole number. According to the program used on
    the day, the picture was `cut` to the size below, `stretched` to the size
    above, or `padded` to it. Ignoring this moves stars by almost a pixel.
    """

    width: int
    height: int
    halving: str = "stretched"

    @property
    def levels(self) -> list[tuple[int, int]]:
        """Sizes from the smallest level to the original."""
        sizes = [(self.width, self.height)]
        extra = 0 if self.halving == "cut" else 1
        while max(sizes[-1]) > 256:
            sizes.append(((sizes[-1][0] + extra) // 2, (sizes[-1][1] + extra) // 2))
        return sizes[::-1]

    @property
    def tiles(self) -> int:
        return sum(math.ceil(width / 256) * math.ceil(height / 256) for width, height in self.levels)

    def extent(self, level: int) -> np.ndarray:
        """Size of the whole picture in pixels of a level, not always a whole number."""
        if self.halving == "stretched":
            return np.array(self.levels[level], dtype=float)
        return np.array([self.width, self.height]) / 2 ** (len(self.levels) - 1 - level)

    def address(self, level: int, column: int, row: int) -> str:
        before = 0
        for width, height in self.levels[:level]:
            before += math.ceil(width / 256) * math.ceil(height / 256)
        across = math.ceil(self.levels[level][0] / 256)
        group = (before + row * across + column) // 256
        return f"TileGroup{group}/{level}-{column}-{row}.jpg"


def read_pyramid(fetch: Fetch, photo: Photo) -> Pyramid | None:
    address = f"{AGENCIES[photo.site].images}/zoomable/{photo.id}/ImageProperties.xml"
    found = re.search(
        r'WIDTH="(\d+)" HEIGHT="(\d+)" NUMTILES="(\d+)".*TILESIZE="256"',
        (fetch(address) or b"").decode("utf-8", "replace").replace("'", '"'),
    )
    if not found:
        return None
    width, height, tiles = (int(value) for value in found.groups())
    pyramid = _recognised(fetch, photo, (width, height))
    # The finest level of a huge picture is sometimes missing. Any other layout is
    # refused: the viewer would put the wrong tiles side by side.
    below = pyramid.levels[-2:][0]
    finest = replace(pyramid, width=below[0], height=below[1])
    return next((item for item in (pyramid, finest) if item.tiles == tiles), None)


def _recognised(fetch: Fetch, photo: Photo, size: tuple[int, int]) -> Pyramid:
    usual = Pyramid(*size, "padded" if photo.site == "noirlab" else "stretched")
    cut = Pyramid(*size, "cut")
    # The size of the last tile tells pictures cut by an older program apart.
    for level in reversed(range(len(usual.levels) - 1)):
        width, height = usual.levels[level]
        older = cut.levels[level + len(cut.levels) - len(usual.levels)]
        if older != (width, height):
            corner = (width - 1) // 256, (height - 1) // 256
            address = f"{AGENCIES[photo.site].images}/zoomable/{photo.id}"
            content = fetch(f"{address}/{usual.address(level, *corner)}")
            if content:
                with Image.open(BytesIO(content)) as image:
                    seen = tuple(256 * n + side for n, side in zip(corner, image.size, strict=True))
                return usual if seen == (width, height) else cut
            return cut
    return usual


# --- Stars --------------------------------------------------------------------


def find_stars(pixels: np.ndarray, most: int = 2500) -> np.ndarray:
    """Compact sources of a picture, brightest first: [x, y] from the bottom left."""
    light = np.ascontiguousarray(pixels[..., :3].mean(axis=-1), dtype=np.float32)
    background = sep.Background(light, bw=24, bh=24, fw=3, fh=3)
    light = light - background.back()
    noise = np.maximum(background.rms(), 1.0)
    try:
        sources = sep.extract(light, 5.0, err=noise, minarea=4, deblend_cont=0.002)
    except Exception:  # sep raises a bare Exception when its buffer is full
        sep.set_extract_pixstack(3_000_000)
        sources = sep.extract(light, 7.0, err=noise, minarea=4, deblend_cont=0.002)
    sources = sources[(sources["a"] < 2.2 * sources["b"]) & (sources["a"] < 12)]
    if len(sources) == 0:
        return np.empty((0, 2))
    width = np.maximum(1.0, 0.7 * np.sqrt(sources["a"] * sources["b"]))
    x, y, flags = sep.winpos(light, sources["x"], sources["y"], width)
    steady = (flags < 4) & (np.hypot(x - sources["x"], y - sources["y"]) < 2)
    x, y = np.where(steady, x, sources["x"]), np.where(steady, y, sources["y"])
    order = np.argsort(-sources["flux"])[:most]
    return np.stack([x[order] + 0.5, light.shape[0] - y[order] - 0.5], axis=-1)


def brightest_near(pixels: np.ndarray, places: np.ndarray, reach: float) -> np.ndarray:
    """The brightest star near each place, [x, y] from the top left.

    In a galaxy resolved into stars, a known one is lost among its neighbours, but
    it is much brighter. Those too close to the edge or hardly brighter are left out.
    """
    light = pixels[..., :3].mean(axis=-1)
    smooth = ndimage.gaussian_filter(light, 2.0)
    sky = float(np.median(light))
    lines, columns = np.indices(light.shape) + 0.5
    found: list[tuple[float, float]] = []
    for x, y in places:
        near = np.hypot(columns - x, lines - y) <= reach
        if not near.any():
            continue
        row, column = np.unravel_index(np.where(near, smooth, -1).argmax(), light.shape)
        if smooth[row, column] < sky + 45:
            continue
        x, y = column + 0.5, row + 0.5
        for _ in range(6):
            weight = np.exp(-((columns - x) ** 2 + (lines - y) ** 2) / 18)
            weight *= np.maximum(light - sky, 0)
            x = float((weight * columns).sum() / weight.sum())
            y = float((weight * lines).sum() / weight.sum())
        if min(x, y, light.shape[1] - x, light.shape[0] - y) > 8:
            found.append((x, y))
    return np.array(found).reshape(-1, 2)


BRIGHT_GAIA_URL = "https://gsss.stsci.edu/webservices/vo/CatalogSearch.aspx"


def _table(content: bytes | None, columns: int, separator: str) -> np.ndarray:
    rows = []
    for line in (content or b"").decode("utf-8", "replace").splitlines():
        parts = line.split(separator)
        try:
            rows.append([float(value.strip() or 0) for value in parts[:columns]])
        except ValueError:
            continue
    return np.array([row for row in rows if len(row) == columns]).reshape(-1, columns)


def _named_columns(content: bytes | None, names: Sequence[str]) -> np.ndarray:
    """Columns of a CSV file whose first line is a comment."""
    lines = [line for line in (content or b"").decode("utf-8", "replace").splitlines() if line[:1] != "#"]
    rows = [[float(row[name].strip() or 0) for name in names] for row in csv.DictReader(lines)]
    return np.array(rows, dtype=float).reshape(-1, len(names))


def _vizier(
    source: str,
    columns: str,
    ra: float,
    dec: float,
    radius: float,
    most: int,
    **limits: str,
) -> str:
    query = {
        "-source": source,
        "-c": f"{ra:.6f} {dec:+.6f}",
        "-c.rd": f"{radius:.5f}",
        "-out": columns,
        "-out.max": str(most),
        **limits,
    }
    return f"{GAIA_URL}?{urlencode(query, quote_via=quote)}"


def _bright_gaia(
    fetch: Fetch, ra: float, dec: float, radius: float, faintest: float
) -> np.ndarray:
    if radius > 0.6:  # too many stars at once: seven circles cover a larger one
        turn = np.radians(np.arange(0, 360, 60))
        ring = 0.87 * radius * np.stack([np.cos(turn), np.sin(turn)], axis=-1)
        lon, lat = to_sky(np.vstack([[0, 0], ring]), ra, dec)
        with ThreadPoolExecutor(4) as executor:
            parts = executor.map(
                lambda centre: _bright_gaia(fetch, *centre, radius / 2, faintest),
                zip(lon.tolist(), lat.tolist(), strict=True),
            )
            return np.unique(np.concatenate(list(parts)), axis=0)
    query = {
        "RA": f"{ra:.6f}",
        "DEC": f"{dec:.6f}",
        "SR": f"{radius:.5f}",
        "FORMAT": "CSV",
        "CAT": "GAIAEDR3",
        "MAGRANGE": f"0,{faintest}",
    }
    return _named_columns(
        fetch(f"{BRIGHT_GAIA_URL}?{urlencode(query)}"),
        ("ra", "dec", "pmra", "pmdec", "phot_g_mean_mag"),
    )


def gaia_table(
    fetch: Fetch, ra: float, dec: float, radius: float, enough: int = 500
) -> np.ndarray:
    """Positions, motions and magnitudes, brightest first."""
    place = "I/355/gaiadr3", "RA_ICRS,DE_ICRS,pmRA,pmDE,Gmag", ra, dec, radius, 4000
    if radius < 0.12:
        return _table(fetch(_vizier(*place, **{"-sort": "Gmag"})), 5, "\t")
    # A wide field may hold a million stars: only ask for enough bright ones, from
    # a server that finds them quickly. The positions of EDR3 are those of DR3.
    stars = np.empty((0, 5))
    for faintest in (12.5, 14.5, 16.5, 17.5):
        stars = _bright_gaia(fetch, ra, dec, radius, faintest)
        if len(stars) >= enough:
            break
    return stars[np.argsort(stars[:, 4])][:4000]


@dataclass(frozen=True)
class Reference:
    name: str
    lon: np.ndarray
    lat: np.ndarray
    #: Accuracy of its positions, in arcseconds.
    error: float


def references(
    fetch: Fetch, ra: float, dec: float, radius: float, year: float, enough: int = 500
) -> Iterator[Reference]:
    """Catalogues to compare with, from the most accurate to the densest."""
    stars = gaia_table(fetch, ra, dec, radius, enough)
    if len(stars) >= 3:
        years = year - GAIA_EPOCH
        lon = stars[:, 0] + stars[:, 2] * years / 3.6e6 / np.cos(np.radians(stars[:, 1]))
        yield Reference("Gaia DR3", lon, stars[:, 1] + stars[:, 3] * years / 3.6e6, 0.05)
    if radius < 0.15:
        query = urlencode(
            {
                "ra": f"{ra:.6f}",
                "dec": f"{dec:.6f}",
                "radius": f"{radius:.5f}",
                "columns": "[MatchRA,MatchDec]",
                "pagesize": "20000",
            }
        )
        address = "https://catalogs.mast.stsci.edu/api/v0.1/hsc/v3/summary/magaper2.csv"
        found = _table(fetch(f"{address}?{query}"), 2, ",")
        if len(found) >= 10:
            yield Reference("Hubble Source Catalog", found[:, 0], found[:, 1], 0.05)
    if radius > 0.3:
        return
    if dec > -30:
        found = _table(
            fetch(_vizier("II/349/ps1", "RAJ2000,DEJ2000", ra, dec, radius, 6000)), 2, "\t"
        )
        name = "Pan-STARRS"
    else:
        found = _table(
            fetch(_vizier("II/371/des_dr2", "RA_ICRS,DE_ICRS", ra, dec, radius, 6000)), 2, "\t"
        )
        name = "Dark Energy Survey"
    if len(found) >= 10:
        yield Reference(name, found[:, 0], found[:, 1], 0.12)


# --- Placement ----------------------------------------------------------------


def terms(points: np.ndarray, degree: int) -> np.ndarray:
    """1, x, y, x2, xy, y2, x3, x2y… up to a degree."""
    x, y = points.T
    return np.stack(
        [x ** (total - power) * y**power for total in range(degree + 1) for power in range(total + 1)],
        axis=-1,
    )


def degree_of(count: int) -> int:
    """Degree of a polynomial from its number of terms."""
    return round((math.sqrt(8 * count + 1) - 3) / 2)


#: Degree, stars needed, and share of the picture where they must be found.
DEGREES = ((2, 20, 0.6), (3, 45, 0.8), (4, 90, 0.9), (5, 150, 0.95), (6, 240, 1.0), (7, 340, 1.0))


def robust_fit(
    source: np.ndarray, target: np.ndarray, degree: int, floor: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Least squares without the wrong pairs: coefficients, pairs used, residuals."""
    matrix = terms(source, degree)
    used = np.ones(len(source), dtype=bool)
    for _ in range(8):
        solution = np.linalg.lstsq(matrix[used], target[used], rcond=None)[0]
        residual = np.hypot(*(matrix @ solution - target).T)
        limit = 3 * max(1.4826 * float(np.median(residual[used])), floor)
        good = residual < limit
        if good.sum() < matrix.shape[1] + 1 or (good == used).all():
            break
        used = good
    return solution, used, residual


def similarity(source: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Shift, rotation and scale only, as the coefficients of a degree 1 fit."""
    a, b = source - source.mean(axis=0), target - target.mean(axis=0)
    size = max(float((a * a).sum()), 1e-12)
    cosine = float((a * b).sum()) / size
    sine = float((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum()) / size
    matrix = np.array([[cosine, sine], [-sine, cosine]])
    return np.vstack([target.mean(axis=0) - source.mean(axis=0) @ matrix, matrix])


def pair_up(
    moved: np.ndarray, known: np.ndarray, tolerance: float
) -> tuple[np.ndarray, np.ndarray]:
    """Mutual nearest neighbours."""
    if len(moved) == 0 or len(known) == 0:
        return np.empty(0, dtype=int), np.empty(0, dtype=int)
    distance, near = cKDTree(moved).query(known, distance_upper_bound=tolerance)
    back = cKDTree(known).query(moved)[1]
    good = np.flatnonzero(np.isfinite(distance))
    good = good[back[near[good]] == good]
    return near[good], good


@dataclass
class Match:
    detected: np.ndarray
    known: np.ndarray
    #: Natural logarithm of the probability of such an agreement by chance.
    chance: float
    shift_arcsec: float


def match_stars(
    detected: np.ndarray, known: np.ndarray, area: float, pixel: float, error: float
) -> Match | None:
    """Recognise a list of stars in another one, both in arcseconds.

    The published position may be wrong by a minute of arc, but its scale and
    orientation are almost right: the true shift is repeated by many stars.
    """
    best: Match | None = None
    tolerance = max(3 * error, 1.2 * pixel)
    first, second = known[:900], detected[:1500]
    tree = cKDTree(second)
    for reach in (4.0, 15.0, 70.0):
        near = tree.query_ball_point(first, reach)
        votes = [second[found] - first[row] for row, found in enumerate(near) if found]
        if not votes:
            continue
        shifts = np.concatenate(votes)
        if len(shifts) > 60_000:
            shifts = shifts[np.random.default_rng(0).choice(len(shifts), 60_000, replace=False)]
        counts = cKDTree(shifts).query_ball_point(shifts, tolerance, return_length=True)
        for _ in range(4):
            top = int(np.argmax(counts))
            if counts[top] < 3:
                break
            apart = np.hypot(*(shifts - shifts[top]).T)
            shift = np.median(shifts[apart <= tolerance], axis=0)
            counts[apart <= 2 * tolerance] = 0
            found = _follow(detected, known, shift, area, tolerance, error, pixel, reach)
            if found is not None and (best is None or found.chance < best.chance):
                best = found
        if best is not None and best.chance < -25:
            break
    return best


def _follow(
    detected: np.ndarray,
    known: np.ndarray,
    shift: np.ndarray,
    area: float,
    tolerance: float,
    error: float,
    pixel: float,
    reach: float,
) -> Match | None:
    """From a shift, let rotation, scale then shear free as pairs accumulate."""
    solution = np.vstack([-shift, np.eye(2)])
    tight = max(2 * error, 0.6 * pixel)
    parameters = 1
    for limit in (1.5 * tolerance, tolerance, tolerance, max(tight, 0.6 * tolerance), tight, tight):
        moved = terms(detected, 1) @ solution
        mine, theirs = pair_up(moved, known, limit)
        if len(mine) < 3:
            return None
        if len(mine) >= 10:
            solution = robust_fit(detected[mine], known[theirs], 1, 0.3 * tight)[0]
            parameters = 3
        elif len(mine) >= 4:
            solution = similarity(detected[mine], known[theirs])
            parameters = 2
        else:
            solution = np.vstack([np.median(known[theirs] - detected[mine], axis=0), np.eye(2)])
            parameters = 1
    stretch = np.linalg.svd(solution[1:])[1]
    turn = math.degrees(math.atan2(solution[1, 1] - solution[2, 0], solution[1, 0] + solution[2, 1]))
    # Few stars can agree by chance on a strange rotation or scale.
    freedom = 0.004 if len(mine) < 8 else 0.03
    if np.abs(stretch - 1).max() > freedom or abs(turn) > 60 * freedom:
        return None
    moved = terms(detected, 1) @ solution
    mine, theirs = pair_up(moved, known, tight)
    expected = len(detected) * len(known) * math.pi * tight**2 / area
    trials = 2 * math.log(max(2 * reach / tolerance, 2))
    chance = float(poisson.logsf(len(mine) - 1 - parameters, max(expected, 1e-4))) + trials
    return Match(mine, theirs, chance, float(np.hypot(*shift)))


def _triangles(points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Every triangle of a few stars: its corners, then its three sides.

    Corners are ordered by the length of the opposite side, so that the same
    triangle is described alike whatever its orientation.
    """
    corners = np.array(list(combinations(range(len(points)), 3)))
    a, b, c = points[corners].transpose(1, 0, 2)
    sides = np.stack([np.hypot(*(b - c).T), np.hypot(*(a - c).T), np.hypot(*(a - b).T)], axis=-1)
    order = np.argsort(sides, axis=1)
    return np.take_along_axis(corners, order, axis=1), np.take_along_axis(sides, order, axis=1)


def recognise_pattern(
    detected: np.ndarray, known: np.ndarray, tolerance: float
) -> np.ndarray | None:
    """Orientation of a picture published upside down, turned or mirrored.

    The brightest stars draw the same triangles in the picture and in the
    catalogue, as constellations do whatever the way one looks at them. Only the
    scale of the picture is trusted, within a few percent.
    """
    if len(detected) < 10 or len(known) < 10:
        return None
    first, second = detected[:32], known[:36]
    mine, my_sides = _triangles(first)
    theirs, their_sides = _triangles(second)
    reach = 3 * tolerance + 0.03 * float(np.median(my_sides[:, 2]))
    wide = my_sides[:, 0] > 8 * reach
    mine, my_sides = mine[wide], my_sides[wide]
    if len(mine) == 0:
        return None
    many = first if len(detected) < 60 else detected[:150]
    tree = cKDTree(known[:300])
    pairs = cKDTree(their_sides).query_ball_point(my_sides, reach)
    candidates = [(row, other) for row, found in enumerate(pairs) for other in found]
    generator = np.random.default_rng(0)
    generator.shuffle(candidates)
    best: tuple[int, np.ndarray] | None = None
    for row, other in candidates[:20_000]:
        source, target = first[mine[row]], second[theirs[other]]
        for mirror in (1.0, -1.0):
            solution = similarity(source * [mirror, 1.0], target)
            solution[1] *= mirror
            if np.abs(terms(source, 1) @ solution - target).max() > 1.5 * tolerance:
                continue
            distance = tree.query(terms(many, 1) @ solution)[0]
            score = int((distance < 1.5 * tolerance).sum())
            if best is None or score > best[0]:
                best = score, solution
    return best[1] if best is not None and best[0] >= 7 else None


@dataclass
class Placement:
    """Where a picture really is.

    A point of the sky is seen on a tangent plane, from -1 to 1 over the frame;
    polynomials then give its place in the picture, from 0 to 1.
    """

    ra: float
    dec: float
    half: float
    #: One list for each axis, in the order of terms().
    across: list[float]
    down: list[float]
    stars: int
    error_arcsec: float
    shift_arcsec: float
    reference: str


#: Chance agreements are not accepted above one in ten thousand.
CERTAIN = math.log(1e-4)
#: In square degrees. Such a picture shows a whole galaxy, full of stars, or the
#: Milky Way: the known stars are looked for at their place, not recognised.
WIDE_AREA = 0.5
#: A picture less exact than this would show its stars beside those of the background.
LARGEST_ERROR_ARCSEC = 0.3
#: Stars of the sharpened background: a picture must do better.
LARGEST_STAR_ARCSEC = 1.2
#: Many more orientations are tried for a lost picture.
LOST_CERTAIN = math.log(1e-11)


def spread_share(points: np.ndarray, size: tuple[float, float]) -> float:
    """Share of the picture, cut in 16 parts, that holds at least one star."""
    cells = np.floor(np.clip(points / size, 0, 0.999) * 4).astype(int)
    return len(np.unique(cells[:, 0] * 4 + cells[:, 1])) / 16


def place(
    photo: Photo, stars: np.ndarray, reference: Reference, pixel: float, *, lost: bool = False
) -> Placement | None:
    """Placement given by one catalogue. Stars are pixels of the original.

    A picture is lost when even its published orientation cannot be trusted.
    """
    middle = np.array(photo.size) / 2
    ra, dec = (float(value[0]) for value in photo.published_sky([middle]))
    detected = to_plane(*photo.published_sky(stars), ra, dec) * 3600
    known = to_plane(reference.lon, reference.lat, ra, dec) * 3600
    corners = to_plane(*photo.published_sky(photo.corners), ra, dec) * 3600
    outline = corners * 1.02 + np.sign(corners) * 5
    if lost:
        turned = recognise_pattern(detected, known, max(3 * reference.error, 1.5 * pixel))
        if turned is None:
            return None
        detected = terms(detected, 1) @ turned
        outline = np.concatenate([np.ones((4, 1)), outline], axis=1) @ turned
    known_here = inside(known, outline)
    known = known[known_here]
    if len(known) < 3 or len(detected) < 3:
        return None
    area = photo.area * 3600**2
    match = match_stars(detected, known, area, pixel, reference.error)
    if match is None or match.chance > (LOST_CERTAIN if lost else CERTAIN):
        return None
    if lost and len(match.known) < 8:
        return None
    if lost:
        # The frame follows the picture where it really is.
        ra, dec = (float(v[0]) for v in to_sky(outline.mean(axis=0)[None] / 3600, ra, dec))
        known = to_plane(reference.lon, reference.lat, ra, dec)[known_here] * 3600
    half = float(np.hypot(*corners.T).max()) / 3600 * 1.03
    source = known[match.known] / 3600 / half
    target = stars[match.detected] / photo.size
    target[:, 1] = 1 - target[:, 1]
    # In arcseconds along each side: a panorama is not measured like a square.
    unit = photo.scale_arcsec * np.array(photo.size, dtype=float)
    target *= unit
    floor = 0.004
    solution, used, residual = robust_fit(source, target, 1, floor)
    if len(source) < 6:
        # Too few pairs for a shear: keep the published shape.
        solution = _inverse_similarity(photo, source * half, target / unit, half) * unit
        residual = np.hypot(*(terms(source, 1) @ solution - target).T)
        used = np.ones(len(source), dtype=bool)
    for degree, enough, share in DEGREES:
        if used.sum() < enough or spread_share(stars[match.detected][used], photo.size) < share:
            break
        finer, kept, left = robust_fit(source, target, degree, floor)
        if _rms(left[kept]) < 0.88 * _rms(residual[used]):
            solution, used, residual = finer, kept, left
    solution = solution / unit
    return Placement(
        ra,
        dec,
        half,
        solution[:, 0].tolist(),
        solution[:, 1].tolist(),
        int(used.sum()),
        _rms(residual[used]),
        match.shift_arcsec,
        reference.name,
    )


def _rms(values: np.ndarray) -> float:
    return float(np.sqrt((values**2).mean()))


def _inverse_similarity(
    photo: Photo, plane: np.ndarray, target: np.ndarray, half: float
) -> np.ndarray:
    """Published scale and orientation, moved to the few stars recognised."""
    middle = np.array(photo.size) / 2
    ra, dec = (float(value[0]) for value in photo.published_sky([middle]))
    grid = np.array([[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]], dtype=float)
    points = to_plane(*photo.published_sky(grid * photo.size), ra, dec)
    fractions = np.stack([grid[:, 0], 1 - grid[:, 1]], axis=-1)
    solution = np.linalg.lstsq(terms(points / half, 1), fractions, rcond=None)[0]
    solution[0] += np.median(target - terms(plane / half, 1) @ solution, axis=0)
    return solution


def picture_place(placement: Placement, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Place of sky positions in a picture: [across, down], from 0 to 1."""
    plane = to_plane(lon, lat, placement.ra, placement.dec) / placement.half
    degree = degree_of(len(placement.across))
    solution = np.stack([placement.across, placement.down], axis=-1)
    return (terms(plane.reshape(-1, 2), degree) @ solution).reshape(plane.shape)


def refine(fetch: Fetch, photo: Photo, pyramid: Pyramid, placement: Placement) -> Placement:
    """Measure the stars again on finer tiles of a wide picture."""
    levels = pyramid.levels
    wanted = max(0.12, photo.scale_arcsec)
    width = photo.size[0] * photo.scale_arcsec / wanted
    level = next((n for n, size in enumerate(levels) if size[0] >= 0.7 * width), len(levels) - 1)
    across, down = pyramid.extent(level)
    pixel = photo.size[0] * photo.scale_arcsec / across
    if pixel > 0.6 * photo.size[0] * photo.scale_arcsec / min(1280, photo.size[0]):
        return placement
    year = _year(photo)
    wide = photo.area > WIDE_AREA
    enough = 3000 if wide else 500
    place_of = placement.ra, placement.dec, min(1.5, placement.half), year, enough
    reference = next(
        (
            item
            for item in references(fetch, *place_of)
            if item.name == placement.reference
        ),
        None,
    )
    if reference is None:
        return placement
    place_now = picture_place(placement, reference.lon, reference.lat)
    margin = 8 / np.array([across, down])
    visible = ((place_now > margin) & (place_now < 1 - margin)).all(axis=1)
    rows = np.flatnonzero(visible)[:4000]
    if wide:
        # The brightest stars are burnt, and closer: they have moved since.
        rows = rows[len(rows) // 3 :]
    tiles: dict[tuple[int, int], list[int]] = {}
    for row in rows:
        column, line = (place_now[row] * [across, down] // 256).astype(int)
        tiles.setdefault((int(column), int(line)), []).append(int(row))
    # The tiles with the most stars, but from every part of the picture. A mosaic
    # of several degrees is made of many exposures, each with its own distortion.
    most = 700 if wide else 56 if photo.area < 0.1 else 224
    # In a galaxy, those are its crowded core: the brightest stars come first instead.
    order = sorted(tiles, key=lambda key: min(tiles[key]) if wide else -len(tiles[key]))
    chosen: list[tuple[int, int]] = []
    regions: dict[tuple[int, int], int] = {}
    for key in order:
        region = int(key[0] * 256 * 4 // across), int(key[1] * 256 * 4 // down)
        if regions.get(region, 0) < most // 14 and len(chosen) < most:
            regions[region] = regions.get(region, 0) + 1
            chosen.append(key)
    root = f"{AGENCIES[photo.site].images}/zoomable/{photo.id}"

    def measure(key: tuple[int, int]) -> list[tuple[int, float, float]]:
        content = fetch(f"{root}/{pyramid.address(level, *key)}")
        if not content:
            return []
        with Image.open(BytesIO(content)) as image:
            pixels = np.asarray(image.convert("RGB"), dtype=np.float32)
        if min(pixels.shape[:2]) < 32:
            return []
        expected = place_now[tiles[key]] * [across, down] - np.array(key) * 256
        reach = max(3.0, 3.5 * placement.error_arcsec / pixel)
        if wide:
            found = brightest_near(pixels, expected, reach)
        else:
            found = find_stars(pixels)
            found[:, 1] = pixels.shape[0] - found[:, 1]
        mine, theirs = pair_up(found, expected, reach)
        corner = np.array(key) * 256
        return [
            (tiles[key][b], *((found[a] + corner) / [across, down]))
            for a, b in zip(mine, theirs, strict=True)
        ]

    with ThreadPoolExecutor(8) as executor:
        pairs = [pair for part in executor.map(measure, chosen) for pair in part]
    if len(pairs) < 12:
        return placement
    row = np.array([pair[0] for pair in pairs])
    target = np.array([pair[1:] for pair in pairs])
    source = to_plane(reference.lon[row], reference.lat[row], placement.ra, placement.dec)
    source = source / placement.half
    unit = photo.scale_arcsec * np.array(photo.size, dtype=float)
    best: tuple[np.ndarray, np.ndarray, np.ndarray] | None = None
    for degree, enough, share in ((1, 12, 0.3), *DEGREES):
        if len(row) < enough or spread_share(target, (1, 1)) < share:
            break
        fit = robust_fit(source, target * unit, degree, 0.004)
        if fit[1].sum() < enough:
            break
        if best is None or _rms(fit[2][fit[1]]) < 0.88 * _rms(best[2][best[1]]):
            best = fit
    if best is None:
        return placement
    solution, used, residual = best
    solution = solution / unit
    error = _rms(residual[used])
    if error > placement.error_arcsec:
        return placement
    return Placement(
        placement.ra,
        placement.dec,
        placement.half,
        solution[:, 0].tolist(),
        solution[:, 1].tolist(),
        int(used.sum()),
        error,
        placement.shift_arcsec,
        placement.reference,
    )


def star_size_arcsec(fetch: Fetch, photo: Photo, pyramid: Pyramid) -> float | None:
    """Width of the smallest objects of a picture, whatever its pixels promise."""
    levels = pyramid.levels
    level = next(
        (n for n, size in enumerate(levels) if photo.scale_arcsec * photo.size[0] / size[0] <= 0.06),
        len(levels) - 1,
    )
    across, down = levels[level]
    pixel = photo.scale_arcsec * photo.size[0] / across
    root = f"{AGENCIES[photo.site].images}/zoomable/{photo.id}"
    keys = {
        (int(across * x // 256), int(down * y // 256))
        for x in (0.2, 0.4, 0.6, 0.8)
        for y in (0.2, 0.5, 0.8)
    }

    def measure(key: tuple[int, int]) -> list[float]:
        content = fetch(f"{root}/{pyramid.address(level, *key)}")
        if not content:
            return []
        with Image.open(BytesIO(content)) as image:
            light = np.asarray(image.convert("RGB"), dtype=np.float32).mean(axis=-1)
        light = np.ascontiguousarray(light)
        if min(light.shape) < 64:
            return []
        background = sep.Background(light, bw=32, bh=32)
        light = light - background.back()
        sources = sep.extract(light, 6.0, err=max(float(background.globalrms), 1.0), minarea=5)
        sources = sources[(sources["a"] < 1.5 * sources["b"]) & (sources["peak"] > 25)]
        if len(sources) == 0:
            return []
        reach = np.minimum(6 * sources["a"], 24)
        radius, flags = sep.flux_radius(light, sources["x"], sources["y"], reach, 0.5)
        return [float(value) for value in radius[(flags == 0) & (radius > 0.4)]]

    with ThreadPoolExecutor(6) as executor:
        radii = [radius for part in executor.map(measure, sorted(keys)) for radius in part]
    return 2 * float(np.percentile(radii, 25)) * pixel if len(radii) >= 6 else None


def _year(photo: Photo) -> float:
    """Pictures are published about a year and a half after the observation."""
    return float(photo.date[:4]) - 1.5 if photo.date else 2010.0


def preview(fetch: Fetch, photo: Photo) -> np.ndarray | None:
    content = fetch(f"{AGENCIES[photo.site].images}/screen/{photo.id}.jpg")
    if not content:
        return None
    with Image.open(BytesIO(content)) as image:
        return np.asarray(image.convert("RGB"), dtype=np.float32)


@dataclass
class Placed:
    photo: Photo
    pyramid: Pyramid | None = None
    placement: Placement | None = None
    star_arcsec: float | None = None
    refusal: str = ""
    #: Published in black and white: any picture in colour is laid over it.
    grey: bool = False


def is_grey(pixels: np.ndarray) -> bool:
    return float(np.percentile(pixels.max(axis=-1) - pixels.min(axis=-1), 95)) <= 1


def locate(fetch: Fetch, photo: Photo) -> Placed:
    item = _located(fetch, photo)
    if item.placement is not None:
        pixels = preview(fetch, photo)
        item.grey = pixels is not None and is_grey(pixels)
    return item


def _located(fetch: Fetch, photo: Photo) -> Placed:
    pyramid = read_pyramid(fetch, photo)
    if pyramid is None:
        return Placed(photo, refusal="no tiles")
    if abs(pyramid.width / pyramid.height / (photo.size[0] / photo.size[1]) - 1) > 0.01:
        return Placed(photo, refusal="tiles of another picture")
    pixels = preview(fetch, photo)
    if pixels is None:
        return Placed(photo, refusal="no preview")
    reduction = photo.size[0] / pixels.shape[1]
    stars = find_stars(pixels) * reduction
    middle = np.array(photo.size) / 2
    ra, dec = (float(value[0]) for value in photo.published_sky([middle]))
    radius = min(1.5, math.hypot(*photo.size) / 2 * photo.scale_arcsec / 3600 + 0.004)
    lost: list[Reference] = []
    for reference in references(fetch, ra, dec, radius, _year(photo)):
        placement = place(photo, stars, reference, photo.scale_arcsec * reduction)
        if placement is None and len(stars) >= 10:
            lost.append(reference)
        if placement is not None:
            placement = refine(fetch, photo, pyramid, placement)
            if photo.area > WIDE_AREA:
                # The first measure looked for each star in too wide a circle.
                placement = refine(fetch, photo, pyramid, placement)
            return Placed(photo, pyramid, placement, star_size_arcsec(fetch, photo, pyramid))
    for reference in lost:
        if reference.name != "Gaia DR3":
            continue
        pixel = photo.scale_arcsec * reduction
        placement = place(photo, stars, reference, pixel, lost=True)
        if placement is not None:
            placement = refine(fetch, photo, pyramid, placement)
            return Placed(photo, pyramid, placement, star_size_arcsec(fetch, photo, pyramid))
    return Placed(photo, pyramid, refusal="no known star recognised")


def judged(item: Placed) -> Placed:
    placement = item.placement
    limit = max(LARGEST_ERROR_ARCSEC, 1.3 * item.photo.scale_arcsec)
    if placement is not None and placement.error_arcsec > limit:
        return Placed(item.photo, item.pyramid, refusal="not exact enough")
    star = item.star_arcsec or usual_star_size(item.photo)
    if placement is not None and star > LARGEST_STAR_ARCSEC:
        return Placed(item.photo, item.pyramid, refusal="not sharper than the background")
    return item


# --- Command ------------------------------------------------------------------

_fetch: Fetch | None = None


def _start(cache: Path | None) -> None:
    global _fetch
    _fetch = Downloader(cache)


def _locate(photo: Photo) -> Placed:
    assert _fetch is not None
    try:
        return judged(locate(_fetch, photo))
    except SourceUnavailable as error:
        return Placed(photo, refusal=f"server unavailable: {str(error)[:80]}")


def usual_star_size(photo: Photo) -> float:
    """For the few pictures without enough stars to measure."""
    space = photo.site in ("esahubble", "esawebb") and photo.scale_arcsec < 0.15
    return max(0.12 if space else 0.8, 2.2 * photo.scale_arcsec)


def write(results: Sequence[Placed], output: Path) -> None:
    pictures = []
    for item in sorted(results, key=lambda item: (item.photo.site, item.photo.id)):
        if item.placement is None or item.pyramid is None:
            continue
        placement = asdict(item.placement)
        for key in ("ra", "dec", "half"):
            placement[key] = round(placement[key], 7)
        for key in ("across", "down"):
            placement[key] = [float(f"{value:.8g}") for value in placement[key]]
        placement["error_arcsec"] = round(placement["error_arcsec"], 4)
        placement["shift_arcsec"] = round(placement["shift_arcsec"], 2)
        photo = item.photo
        pictures.append(
            {
                "site": photo.site,
                "id": photo.id,
                "title": photo.title,
                "credit": photo.credit,
                "date": photo.date,
                "scale": round(photo.scale_arcsec * photo.size[0] / item.pyramid.width, 5),
                "size": [item.pyramid.width, item.pyramid.height],
                "halving": item.pyramid.halving,
                "star_arcsec": round(item.star_arcsec or usual_star_size(photo), 3),
                "grey": item.grey,
                **placement,
            }
        )
    lines = ",\n".join(json.dumps(item, ensure_ascii=False) for item in pictures)
    output.write_text(f"[\n{lines}\n]\n")


def place_all(
    photos: Sequence[Photo], locate_many: Callable[[Sequence[Photo]], Iterable[Placed]]
) -> list[Placed]:
    """Place the pictures, and those dropped for a finer one that is then refused."""
    results: dict[tuple[str, str], Placed] = {}
    while True:
        tried = [item.photo for item in results.values() if item.placement is not None]
        left = [photo for photo in photos if (photo.site, photo.id) not in results]
        chosen = {(p.site, p.id) for p in without_duplicates([*tried, *left])} if left else set()
        todo = [photo for photo in left if (photo.site, photo.id) in chosen]
        if not todo:
            return list(results.values())
        for item in locate_many(todo):
            results[item.photo.site, item.photo.id] = item


def main(arguments: Sequence[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    root = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    root.add_argument("--cache-dir", type=Path)
    root.add_argument("--output", type=Path, required=True)
    root.add_argument("--workers", type=int, default=4)
    args = root.parse_args(arguments)
    photos = read_feeds(Downloader(args.cache_dir))
    logger.info(json.dumps({"pictures": len(photos)}))
    with ProcessPoolExecutor(
        args.workers, initializer=_start, initargs=(args.cache_dir,)
    ) as executor:
        results = place_all(photos, lambda some: executor.map(_locate, some, chunksize=2))
    refusals: dict[str, int] = {}
    for item in results:
        if item.placement is None:
            reason = item.refusal.split(":")[0]
            refusals[reason] = refusals.get(reason, 0) + 1
    placed = [item for item in results if item.placement is not None]
    errors = [item.placement.error_arcsec for item in placed if item.placement]
    logger.info(
        json.dumps(
            {
                "placed": len(placed),
                "medianErrorArcsec": round(float(np.median(errors)), 4) if errors else None,
                "refused": refusals,
            }
        )
    )
    write(results, args.output)


if __name__ == "__main__":
    main()
