from __future__ import annotations

from typing import Any


# A frame is blurred either relative to its own sampling (short focal lengths)
# or relative to the atmosphere (long focal lengths). Stars of 2 to 4 pixels are
# correctly sampled, and 3" of seeing is already 4 px at 0.75"/px. Blur below
# these limits lowers the resolution class instead of refusing the image.
COMMUNITY_FWHM_PIXEL_LIMIT = 4.0
COMMUNITY_FWHM_ARCSEC_LIMIT = 6.0
# Recording a star of a given width needs pixels about 2.5 times finer.
SAMPLING_PIXELS_PER_FWHM = 2.5
COARSEST_SCALE_ARCSEC = 12.0
CALIBRATED_FWHM_PIXEL_LIMIT = 6.0

RESOLUTION_ORDERS = {
    "discovery": 6,
    "wide-field": 7,
    "detailed": 8,
    "high-definition": 9,
}


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def resolution_class(pixel_scale: float) -> str | None:
    if pixel_scale <= 0:
        return None
    if pixel_scale <= 1.5:
        return "high-definition"
    if pixel_scale <= 3:
        return "detailed"
    if pixel_scale <= 6:
        return "wide-field"
    if pixel_scale <= COARSEST_SCALE_ARCSEC:
        return "discovery"
    return None


def effective_scale(scale: float, native_scale: float, fwhm_arcsec: float) -> float:
    """Coarsest of the declared sampling, the optics and the measured blur.

    Oversampling does not create detail. Blur alone never pushes an image off
    the grid: beyond the last class, the FWHM limit decides.
    """
    blur = min(fwhm_arcsec / SAMPLING_PIXELS_PER_FWHM, COARSEST_SCALE_ARCSEC)
    return max(scale, native_scale, blur)


def claimable_orders(classification: str | None) -> tuple[int, ...]:
    """HEALPix orders whose level of detail the frame genuinely reaches."""
    if classification is None:
        return ()
    return tuple(range(6, RESOLUTION_ORDERS[classification] + 1))


def fwhm_limit_arcsec(scale: float, *, calibrated_science_product: bool = False) -> float:
    if calibrated_science_product:
        return CALIBRATED_FWHM_PIXEL_LIMIT * scale
    return max(COMMUNITY_FWHM_PIXEL_LIMIT * scale, COMMUNITY_FWHM_ARCSEC_LIMIT)


def qualify(metrics: dict[str, Any]) -> dict[str, Any]:
    scale = float(metrics["pixel_scale_arcsec"])
    native_scale = float(metrics.get("native_pixel_scale_arcsec", scale))
    fwhm = float(metrics["fwhm_arcsec"])
    trusted_astrometry = bool(metrics.get("trusted_astrometry"))
    calibrated_science_product = bool(metrics.get("calibrated_science_product"))
    blockers: list[str] = []
    if not trusted_astrometry and int(metrics["matched_stars"]) < 20:
        blockers.append("insufficient-reference-stars")
    if not trusted_astrometry and float(metrics["wcs_rms_px"]) >= 1.5:
        blockers.append("wcs-error-too-high")
    if float(metrics["usable_coverage"]) < 0.7:
        blockers.append("insufficient-coverage")
    # A well-sampled survey stack commonly has a 3-5 pixel PSF. Keep the
    # stricter community-upload rule, but do not reject a verified calibrated
    # archive product merely because it is intentionally oversampled.
    fwhm_limit = fwhm_limit_arcsec(
        scale, calibrated_science_product=calibrated_science_product
    )
    if fwhm >= fwhm_limit:
        blockers.append("poor-fwhm")
    if float(metrics["eccentricity"]) >= 0.65:
        blockers.append("excessive-eccentricity")
    if metrics.get("has_major_tracking_error"):
        blockers.append("major-tracking-error")
    if metrics.get("has_dense_clouds"):
        blockers.append("dense-clouds")
    if float(metrics["saturated_fraction"]) >= 0.02:
        blockers.append("excessive-saturation")
    if float(metrics["clipped_black_fraction"]) >= 0.01:
        blockers.append("black-clipping")
    if float(metrics["signal_to_noise"]) < 5:
        blockers.append("insufficient-signal")
    if scale < native_scale * 0.75:
        blockers.append("artificial-upscale")
    if metrics.get("duplicate_detected"):
        blockers.append("duplicate-upload")
    if not metrics.get("licence_accepted", False):
        blockers.append("missing-licence")
    classification = resolution_class(effective_scale(scale, native_scale, fwhm))
    if classification is None:
        blockers.append("unsupported-resolution")

    if trusted_astrometry:
        astrometry = 25.0
    else:
        astrometry = _clamp((float(metrics["matched_stars"]) - 20) / 60, 0, 1) * 10
        astrometry += _clamp((1.5 - float(metrics["wcs_rms_px"])) / 1.5, 0, 1) * 15
    if calibrated_science_product:
        sharpness = _clamp((2.5 - fwhm / scale) / 2, 0, 1) * 14
    else:
        sharpness = _clamp((1 - fwhm / fwhm_limit) / 0.8, 0, 1) * 14
    sharpness += _clamp((0.65 - float(metrics["eccentricity"])) / 0.45, 0, 1) * 11
    snr = _clamp((float(metrics["signal_to_noise"]) - 5) / 20, 0, 1) * 20
    dynamic = _clamp((0.02 - float(metrics["saturated_fraction"])) / 0.02, 0, 1) * 8
    dynamic += _clamp((0.01 - float(metrics["clipped_black_fraction"])) / 0.01, 0, 1) * 7
    coverage = _clamp((float(metrics["usable_coverage"]) - 0.7) / 0.3, 0, 1) * 10
    provenance = (3 if metrics.get("metadata_complete") else 0) + 2
    breakdown = {
        "astrometry": round(astrometry, 2),
        "sharpnessAndTracking": round(sharpness, 2),
        "signalToNoise": round(snr, 2),
        "dynamicRange": round(dynamic, 2),
        "usableCoverage": round(coverage, 2),
        "metadataAndProvenance": provenance,
    }
    score = round(sum(breakdown.values()))
    return {
        "score": score,
        "eligible": score >= 70 and not blockers,
        "resolution_class": classification,
        "blockers": blockers,
        "breakdown": breakdown,
        "astrometry_verification": "trusted-public-archive-wcs"
        if trusted_astrometry
        else "local-or-header-catalog-match",
    }
