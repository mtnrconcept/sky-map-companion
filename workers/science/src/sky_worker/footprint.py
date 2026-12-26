from __future__ import annotations

from typing import Iterable

from astropy.coordinates import SkyCoord
from astropy.wcs import WCS
from astropy_healpix import HEALPix
import astropy.units as u
import numpy as np
from reproject import reproject_to_healpix


def seam_safe_footprint(wcs: WCS, width: int, height: int, edge_samples: int = 16) -> dict:
    top_x = np.linspace(0, width - 1, edge_samples)
    side_y = np.linspace(0, height - 1, edge_samples)
    x = np.concatenate([top_x, np.full(edge_samples, width - 1), top_x[::-1], np.zeros(edge_samples)])
    y = np.concatenate([np.zeros(edge_samples), side_y, np.full(edge_samples, height - 1), side_y[::-1]])
    ra, dec = wcs.pixel_to_world_values(x, y)
    ra = np.mod(ra, 360)
    points = [[float(a), float(d)] for a, d in zip(ra, dec, strict=True)]
    points.append(points[0])
    # GeoJSON coordinates are allowed to unwrap around the anti-meridian. The
    # worker stores both normalized points and a continuous ring for robust consumers.
    unwrapped = np.rad2deg(np.unwrap(np.deg2rad(ra)))
    continuous = [[float(a), float(d)] for a, d in zip(unwrapped, dec, strict=True)]
    continuous.append(continuous[0])
    return {"type": "MultiPolygon", "coordinates": [[[point for point in points]]], "continuous_ring": continuous}


def covered_healpix_cells(mask: np.ndarray, wcs: WCS, orders: Iterable[int] = (6, 7, 8, 9)) -> list[dict]:
    """Centre-sampled footprint, kept for verified survey cutouts.

    Archive activation requires every 10' cutout to own at least one eligible
    cell, which an area threshold cannot guarantee. No reward depends on it.
    """
    source = np.asarray(mask, dtype=np.float32)
    cells: list[dict] = []
    for order in orders:
        nside = 1 << order
        projected, footprint = reproject_to_healpix(
            (source, wcs.celestial),
            "icrs",
            nside=nside,
            nested=True,
            order="bilinear",
        )
        coverage = np.nan_to_num(projected) * np.nan_to_num(footprint)
        for index in np.flatnonzero(coverage > 0.01):
            value = float(np.clip(coverage[index], 0, 1))
            cells.append(
                {
                    "healpix_order": order,
                    "healpix_index": int(index),
                    "coverage_fraction": value,
                    "usable_fraction": value,
                    "eligible": value >= 0.7,
                }
            )
    return cells


# Each cell is sampled on its own 16x16 grid of equal-area NESTED descendants.
CELL_SUBDIVISION_ORDERS = 4


def measured_healpix_cells(
    mask: np.ndarray,
    wcs: WCS,
    orders: Iterable[int] = (6, 7, 8, 9),
) -> list[dict]:
    """Measure which fraction of each HEALPix cell the usable pixels cover.

    Sampling only the cell centre would credit a whole 55' cell to a 20' field
    that happens to contain that centre, so the area itself is integrated.
    """
    usable = np.asarray(mask, dtype=bool)
    height, width = usable.shape
    celestial = wcs.celestial
    center = SkyCoord(
        *celestial.pixel_to_world_values((width - 1) / 2, (height - 1) / 2), unit="deg", frame="icrs"
    )
    edge = np.linspace(-0.5, 0.5, 33)
    edge_x = np.concatenate([edge, edge, np.full(33, -0.5), np.full(33, 0.5)]) * width + (width - 1) / 2
    edge_y = np.concatenate([np.full(33, -0.5), np.full(33, 0.5), edge, edge]) * height + (height - 1) / 2
    border = SkyCoord(*celestial.pixel_to_world_values(edge_x, edge_y), unit="deg", frame="icrs")
    radius = np.max(center.separation(border))

    cells: list[dict] = []
    children = 4**CELL_SUBDIVISION_ORDERS
    for order in orders:
        grid = HEALPix(nside=1 << order, order="nested", frame="icrs")
        margin = 2 * np.sqrt(grid.pixel_area.to_value(u.deg**2)) * u.deg
        candidates = np.sort(np.asarray(grid.cone_search_skycoord(center, radius + margin), dtype=np.int64))
        fine = HEALPix(nside=1 << (order + CELL_SUBDIVISION_ORDERS), order="nested", frame="icrs")
        descendants = candidates[:, None] * children + np.arange(children)[None, :]
        longitude, latitude = fine.healpix_to_lonlat(descendants.reshape(-1))
        x, y = celestial.world_to_pixel_values(longitude.to_value(u.deg), latitude.to_value(u.deg))
        # A tangent plane also projects the opposite hemisphere onto the image.
        near = center.separation(SkyCoord(longitude, latitude, frame="icrs")) <= radius * 1.01
        inside = near & np.isfinite(x) & np.isfinite(y)
        inside &= (x >= -0.5) & (x < width - 0.5) & (y >= -0.5) & (y < height - 0.5)
        covered = np.zeros(descendants.size, dtype=bool)
        column = np.rint(x[inside]).astype(np.int64)
        row = np.rint(y[inside]).astype(np.int64)
        covered[inside] = usable[np.clip(row, 0, height - 1), np.clip(column, 0, width - 1)]
        coverage = covered.reshape(descendants.shape).mean(axis=1)
        for index, value in zip(candidates[coverage > 0.01], coverage[coverage > 0.01], strict=True):
            cells.append(
                {
                    "healpix_order": order,
                    "healpix_index": int(index),
                    "coverage_fraction": float(value),
                    "usable_fraction": float(value),
                    "eligible": bool(value >= 0.7),
                }
            )
    return cells
