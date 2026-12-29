from __future__ import annotations

from collections.abc import Sequence
import warnings

import numpy as np
from astropy.wcs import WCS
from reproject import reproject_interp


def master_frame(frames: Sequence[np.ndarray]) -> np.ndarray | None:
    if not frames:
        return None
    shapes = {frame.shape for frame in frames}
    if len(shapes) != 1:
        raise ValueError("calibration frames must share dimensions")
    return np.nanmedian(np.stack(frames).astype(np.float32), axis=0).astype(np.float32)


def calibrate_light(
    light: np.ndarray,
    master_bias: np.ndarray | None,
    master_dark: np.ndarray | None,
    master_flat: np.ndarray | None,
    dark_scale: float = 1.0,
) -> np.ndarray:
    result = np.asarray(light, dtype=np.float32).copy()
    if master_bias is not None:
        result -= master_bias
    if master_dark is not None:
        result -= master_dark * dark_scale
    if master_flat is not None:
        normalized = master_flat / np.nanmedian(master_flat)
        safe = np.isfinite(normalized) & (normalized > 0.05)
        result = np.divide(result, normalized, out=np.full_like(result, np.nan), where=safe)
    return result


def align_frame(data: np.ndarray, source_wcs: WCS, target_wcs: WCS, shape: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    aligned, footprint = reproject_interp(
        (data, source_wcs.celestial), target_wcs.celestial, shape_out=shape, order="bicubic"
    )
    return np.asarray(aligned, dtype=np.float32), np.asarray(footprint > 0.99, dtype=bool)


def weighted_sigma_stack(
    frames: Sequence[np.ndarray],
    masks: Sequence[np.ndarray],
    weights: Sequence[float],
    noises: Sequence[float] | None = None,
    *,
    block_rows: int = 256,
) -> np.ndarray:
    """Weighted mean after rejecting outliers, computed in bounded row blocks.

    ``noises`` gives each frame's own background noise. Without it, a frame that
    is merely noisier than the others would be rejected as if it were wrong.
    """
    if not frames or len(frames) != len(masks) or len(frames) != len(weights):
        raise ValueError("frames, masks and weights must have the same non-zero length")
    if noises is not None and len(noises) != len(frames):
        raise ValueError("frames and noises must have the same length")
    if any(frame.shape != frames[0].shape for frame in frames):
        raise ValueError("frames must share dimensions")
    result = np.full(frames[0].shape, np.nan, dtype=np.float32)
    for start in range(0, frames[0].shape[0], block_rows):
        rows = slice(start, start + block_rows)
        result[rows] = _sigma_stack_block(
            [frame[rows] for frame in frames], [mask[rows] for mask in masks], weights, noises
        )
    return result


def _sigma_stack_block(
    frames: Sequence[np.ndarray],
    masks: Sequence[np.ndarray],
    weights: Sequence[float],
    noises: Sequence[float] | None,
) -> np.ndarray:
    cube = np.stack([np.where(mask, frame, np.nan) for frame, mask in zip(frames, masks, strict=True)])
    weight_cube = np.asarray(weights, dtype=np.float32)[:, None, None]
    finite = np.isfinite(cube)
    with warnings.catch_warnings():
        # Pixels that no frame covers stay blank; that is not an anomaly.
        warnings.filterwarnings("ignore", "All-NaN slice encountered", RuntimeWarning)
        median = np.nanmedian(cube, axis=0)
        absolute_deviation = np.abs(cube - median)
        mad = np.nanmedian(absolute_deviation, axis=0)
    robust_sigma = 1.4826 * mad
    if noises is not None:
        frame_noise = np.asarray(noises, dtype=np.float32)[:, None, None]
        robust_sigma = np.maximum(robust_sigma, frame_noise)
    tolerance = np.finfo(np.float32).eps * np.maximum(1.0, np.abs(median))
    within_clip = np.where(
        robust_sigma > tolerance,
        absolute_deviation <= 3.0 * robust_sigma,
        absolute_deviation <= tolerance,
    )
    valid = finite & within_clip
    numerator = np.nansum(np.where(valid, cube * weight_cube, 0), axis=0)
    denominator = np.sum(np.where(valid, weight_cube, 0), axis=0)
    return np.divide(numerator, denominator, out=np.full(cube.shape[1:], np.nan), where=denominator > 0).astype(np.float32)
