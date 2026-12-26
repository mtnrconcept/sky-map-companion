"""Acceptance rules for DARK, FLAT and BIAS frames.

Calibration frames contain no stars by design, so neither astrometry nor the
stellar quality score applies to them. What matters is that each one can be
subtracted or divided safely.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.ndimage import median_filter
import sep


CALIBRATION_KINDS = ("bias", "dark", "flat")
MAX_STAR_LIKE_SOURCES = 20
MIN_STAR_FIELD_REGIONS = 8  # out of 16
MAX_FLAT_SATURATED_FRACTION = 0.02
MAX_FLAT_RELATIVE_NOISE = 0.15


def _looks_like_a_star_field(image: np.ndarray) -> bool:
    """Stars are numerous and spread everywhere; sensor glow stays in one area."""
    # A hot pixel is a single sharp defect: a small median removes it, while a
    # star spans several pixels and remains.
    smooth = np.ascontiguousarray(median_filter(image, size=3), dtype=np.float32)
    background = sep.Background(smooth)
    noise = max(float(background.globalrms), float(np.finfo(np.float32).eps))
    compact = sep.extract(
        smooth - background.back(), 8.0, err=noise, minarea=5, filter_kernel=None
    )
    if len(compact) <= MAX_STAR_LIKE_SOURCES:
        return False
    height, width = image.shape
    regions = set(
        zip(
            (compact["y"] * 4 / height).astype(int).tolist(),
            (compact["x"] * 4 / width).astype(int).tolist(),
            strict=True,
        )
    )
    return len(regions) >= MIN_STAR_FIELD_REGIONS


def assess_calibration_frame(kind: str, data: np.ndarray) -> dict[str, Any]:
    if kind not in CALIBRATION_KINDS:
        raise ValueError(f"unsupported calibration frame: {kind}")
    image = np.ascontiguousarray(data, dtype=np.float32)
    finite = np.isfinite(image)
    blockers: list[str] = []
    values = image[finite]
    if finite.mean() < 0.99:
        blockers.append("calibration-invalid-pixels")
    level = float(np.median(values)) if values.size else 0.0
    spread = float(1.4826 * np.median(np.abs(values - level))) if values.size else 0.0
    # Integer sensors can have a zero MAD on a very quiet bias; a frame without
    # any variation at all is an export error, not a measurement.
    if values.size == 0 or float(np.ptp(values)) == 0:
        blockers.append("calibration-empty")
    elif kind == "flat":
        if level <= 0:
            blockers.append("flat-underexposed")
        else:
            peak = float(values.max())
            if float(np.mean(values >= peak - max(1e-7 * peak, 1e-6))) >= MAX_FLAT_SATURATED_FRACTION:
                blockers.append("flat-saturated")
            # Neighbour differences isolate noise from vignetting and from the
            # colour mosaic, whose period is two pixels.
            difference = image[:, 2:] - image[:, :-2]
            difference = difference[np.isfinite(difference)]
            noise = float(1.4826 * np.median(np.abs(difference)) / np.sqrt(2))
            if noise / level > MAX_FLAT_RELATIVE_NOISE:
                blockers.append("flat-underexposed")
    elif _looks_like_a_star_field(np.where(finite, image, level).astype(np.float32)):
        # A mislabelled LIGHT would subtract real stars from every contribution.
        blockers.append("calibration-contains-stars")
    return {
        "eligible": not blockers,
        "blockers": blockers,
        "level": level,
        "noise": spread,
    }
