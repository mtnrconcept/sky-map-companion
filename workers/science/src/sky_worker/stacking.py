"""Selection, calibration and photometric matching of community LIGHT frames."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
import math
import re
from typing import Any
import unicodedata

import numpy as np
import sep

from .calibration import calibrate_light, master_frame
from .policy import effective_scale, resolution_class


MIN_STACK_LIGHTS = 3
MAX_CALIBRATION_FRAMES = 16
MIN_COMMON_STARS = 8
MIN_OVERLAP_FRACTION = 0.05
MAX_FLUX_RATIO_SCATTER = 0.35

_BROADBAND = {
    "l", "lum", "luminance", "clear", "none", "no", "nofilter", "sans", "aucun", "uv", "ir",
    "uvir", "uvircut", "cut", "rgb", "lrgb", "osc", "color", "colour", "couleur", "cls", "lpro",
    "lps", "broadband",
}
_NARROWBAND = {
    "ha": "ha", "halpha": "ha", "h656": "ha",
    "oiii": "oiii", "o3": "oiii",
    "sii": "sii", "s2": "sii",
    "hb": "hb", "hbeta": "hb",
    "nii": "nii", "n2": "nii",
}
_COLOURS = {
    "r": "red", "red": "red", "rouge": "red",
    "g": "green", "green": "green", "vert": "green",
    "b": "blue", "blue": "blue", "bleu": "blue",
    "u": "u", "i": "i", "z": "z", "y": "y",
}
_DUAL_BAND = ("lextreme", "lenhance", "lultimate", "alpt", "dualband", "duoband", "duonarrowband", "hoo")


def canonical_band(filter_name: Any) -> str:
    """Map a free-text filter to a layer; unknown filters stay separate."""
    text = unicodedata.normalize("NFKD", str(filter_name or "")).lower()
    text = text.replace("α", "alpha").replace("β", "beta")
    text = "".join(character for character in text if not unicodedata.combining(character))
    text = re.sub(r"\d+(?:[.,]\d+)?\s*(?:nm|mm|\")", " ", text)
    tokens = [token for token in re.split(r"[^a-z0-9]+", text) if token]
    if not tokens:
        return "broadband"
    joined = "".join(tokens)
    pairs = {first + second for first, second in zip(tokens, tokens[1:])}
    narrow = {_NARROWBAND[token] for token in {*tokens, *pairs, joined} if token in _NARROWBAND}
    if len(narrow) > 1 or any(name in joined for name in _DUAL_BAND):
        return "dual-band"
    if narrow:
        return narrow.pop()
    if joined in _COLOURS:
        return _COLOURS[joined]
    if tokens in (["uv"], ["ir"]):
        return f"other-{joined}"
    if joined in _BROADBAND or all(token in _BROADBAND for token in tokens) or pairs & _BROADBAND:
        return "broadband"
    colours = {_COLOURS[token] for token in tokens if token in _COLOURS and len(token) > 1}
    if len(colours) == 1:
        return colours.pop()
    return f"other-{'-'.join(tokens)}"[:40].rstrip("-")


def _known(row: dict[str, Any], column: str, metadata_key: str | None = None) -> Any:
    value = row.get(column)
    if value is None or value == "":
        value = (row.get("metadata") or {}).get(metadata_key or column)
    return None if value == "" else value


def _number(row: dict[str, Any], column: str, metadata_key: str | None = None) -> float | None:
    try:
        value = _known(row, column, metadata_key)
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def light_band(row: dict[str, Any]) -> str:
    return canonical_band(_known(row, "filter_name", "filter"))


@dataclass(frozen=True)
class StackGroup:
    band: str
    resolution_class: str | None
    lights: tuple[dict[str, Any], ...]
    set_aside: int


def _same_field(reference: dict[str, Any], other: dict[str, Any]) -> bool:
    """Cheap pre-check; star matching later decides on the real pixels."""
    keys = (
        "solved_ra_deg", "solved_dec_deg", "solved_scale_arcsec_px", "native_width_px", "native_height_px",
    )
    if any(row.get(key) is None for row in (reference, other) for key in keys):
        return True
    ra_one, dec_one = float(reference["solved_ra_deg"]), float(reference["solved_dec_deg"])
    ra_two, dec_two = float(other["solved_ra_deg"]), float(other["solved_dec_deg"])
    delta_ra = ((ra_two - ra_one + 180) % 360 - 180) * math.cos(math.radians((dec_one + dec_two) / 2))
    reach = sum(
        min(int(row["native_width_px"]), int(row["native_height_px"]))
        * float(row["solved_scale_arcsec_px"])
        / 7200
        for row in (reference, other)
    )
    return math.hypot(delta_ra, dec_two - dec_one) <= 0.8 * reach


def _largest_common_field(rows: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """The best frame seen by the most others comes first and sets the canvas."""
    best: list[dict[str, Any]] = []
    for reference in rows:
        field = [reference, *(row for row in rows if row is not reference and _same_field(reference, row))]
        if len(field) > len(best):
            best = field
    return best


def _resolved_class(rows: Sequence[dict[str, Any]]) -> str | None:
    scale = _number(rows[0], "solved_scale_arcsec_px")
    if scale is None:
        return None
    blur = [value for row in rows if (value := _number(row, "fwhm")) is not None]
    return resolution_class(effective_scale(scale, scale, float(np.median(blur)) if blur else 0.0))


def select_stack_group(lights: Sequence[dict[str, Any]]) -> StackGroup:
    """Keep one filter, one sampling level and one field, never a mixture.

    Contributors may use different telescopes: brightness is matched later. A
    different filter or a much coarser image is another picture of the sky.
    """
    groups: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for row in lights:
        archive = row.get("source_kind") == "public_archive"
        origin = f"archive:{row.get('instrument_group') or ''}" if archive else "community"
        sampling = resolution_class(_number(row, "solved_scale_arcsec_px") or 0.0) or ""
        groups.setdefault((origin, light_band(row), sampling), []).append(row)
    fields = {key: _largest_common_field(rows) for key, rows in groups.items()}
    fields = {key: rows for key, rows in fields.items() if len(rows) >= MIN_STACK_LIGHTS}
    if not fields:
        raise ValueError(
            "at least three approved light frames with the same filter, level of detail and field are required"
        )

    def rank(item: tuple[tuple[str, str, str], list[dict[str, Any]]]) -> tuple[Any, ...]:
        (origin, band, sampling), rows = item
        exposure = sum(_number(row, "exposure_s") or 0.0 for row in rows)
        return (origin != "community", -exposure, -len(rows), band, sampling, origin)

    (_, band, _), rows = min(fields.items(), key=rank)
    return StackGroup(band, _resolved_class(rows), tuple(rows), len(lights) - len(rows))


def _same_equipment(light: dict[str, Any], frame: dict[str, Any], column: str) -> bool:
    """Compare file headers together, then typed names together.

    A typed "ASI2600" and a recorded "ZWO ASI2600MC Pro" are not a mismatch.
    """
    for left, right in (
        ((light.get("metadata") or {}).get(column), (frame.get("metadata") or {}).get(column)),
        (light.get(column), frame.get(column)),
    ):
        if left and right:
            return str(left).strip().casefold() == str(right).strip().casefold()
    return True


def matching_calibration(
    light: dict[str, Any], candidates: Sequence[dict[str, Any]], kind: str
) -> list[dict[str, Any]]:
    """Frames taken by the same person with the same camera settings.

    Noise patterns belong to one physical sensor, so another contributor's
    DARK would add defects instead of removing them.
    """
    exposure = _number(light, "exposure_s")
    temperature = _number(light, "temperature_c")
    selected = []
    for frame in candidates:
        if frame.get("frame_type") != kind or not light.get("user_id"):
            continue
        if frame.get("user_id") != light["user_id"]:
            continue
        if any(
            frame.get(key) is None or frame.get(key) != light.get(key)
            for key in ("native_width_px", "native_height_px")
        ):
            continue
        if (frame.get("binning") or 1) != (light.get("binning") or 1):
            continue
        if not _same_equipment(light, frame, "camera"):
            continue
        light_gain, frame_gain = _number(light, "gain"), _number(frame, "gain")
        if light_gain is not None and frame_gain is not None and light_gain != frame_gain:
            continue
        if kind == "dark":
            frame_exposure = _number(frame, "exposure_s")
            if not exposure or not frame_exposure or abs(frame_exposure / exposure - 1) > 0.05:
                continue
            frame_temperature = _number(frame, "temperature_c")
            if (
                temperature is not None
                and frame_temperature is not None
                and abs(temperature - frame_temperature) > 3
            ):
                continue
        if kind == "flat" and (
            light_band(frame) != light_band(light)
            or not _same_equipment(light, frame, "telescope")
        ):
            continue
        selected.append(frame)
    return selected[:MAX_CALIBRATION_FRAMES]


class LightCalibrator:
    """Apply each contributor's own calibration frames, building masters once."""

    def __init__(
        self,
        candidates: Sequence[dict[str, Any]],
        load: Callable[[dict[str, Any]], np.ndarray],
    ):
        self._candidates = candidates
        self._load = load
        self._masters: dict[tuple[str, ...], np.ndarray | None] = {}

    def _master(self, light: dict[str, Any], kind: str) -> np.ndarray | None:
        frames = matching_calibration(light, self._candidates, kind)
        key = (kind, *(str(frame["id"]) for frame in frames))
        if key not in self._masters:
            self._masters[key] = master_frame([self._load(frame) for frame in frames])
        return self._masters[key]

    def apply(self, light: dict[str, Any], data: np.ndarray) -> tuple[np.ndarray, tuple[str, ...]]:
        bias, dark, flat = (self._master(light, kind) for kind in ("bias", "dark", "flat"))
        applied = tuple(
            kind for kind, master in (("bias", bias), ("dark", dark), ("flat", flat)) if master is not None
        )
        # DARK and FLAT frames contain the read-out offset too; remove it once.
        if bias is not None and dark is not None:
            dark = dark - bias
        if bias is not None and flat is not None:
            flat = flat - bias
        return calibrate_light(data, bias, dark, flat), applied


@dataclass(frozen=True)
class PhotometricMatch:
    gain: float
    offset: float
    noise: float
    common_stars: int
    scatter: float

    def apply(self, data: np.ndarray) -> np.ndarray:
        return (np.asarray(data, dtype=np.float32) * self.gain + self.offset).astype(np.float32)


@dataclass(frozen=True)
class _Background:
    residual: np.ndarray
    noise: float
    invalid: np.ndarray


def _subtract_background(data: np.ndarray, mask: np.ndarray) -> _Background:
    valid = mask & np.isfinite(data)
    fill = float(np.median(data[valid]))
    image = np.ascontiguousarray(np.where(valid, data, fill), dtype=np.float32)
    background = sep.Background(image, mask=~valid)
    noise = max(float(background.globalrms), float(np.finfo(np.float32).eps))
    return _Background(np.ascontiguousarray(image - background.back()), noise, ~valid)


def background_noise(data: np.ndarray, mask: np.ndarray) -> float:
    return _subtract_background(data, mask).noise


def match_photometry(
    reference: np.ndarray,
    reference_mask: np.ndarray,
    frame: np.ndarray,
    frame_mask: np.ndarray,
) -> PhotometricMatch | None:
    """Express an aligned frame on the brightness scale of the reference.

    The gain comes from the stars both frames recorded; the offset then aligns
    the sky level over the shared area. ``None`` means that the frames cannot be
    compared, so stacking them would invent a brightness.
    """
    shared = reference_mask & frame_mask & np.isfinite(reference) & np.isfinite(frame)
    if np.count_nonzero(shared) < MIN_OVERLAP_FRACTION * np.count_nonzero(reference_mask):
        return None
    left = _subtract_background(reference, shared)
    right = _subtract_background(frame, shared)
    widths = []
    catalogue = None
    for image in (right, left):
        objects = sep.extract(image.residual, 8.0, err=image.noise, minarea=5, mask=image.invalid)
        if len(objects) < MIN_COMMON_STARS:
            return None
        widths.append(2.354820045 * float(np.median(np.sqrt(objects["a"] * objects["b"]))))
        catalogue = objects
    # Saturated cores no longer measure light; they would bias the ratio.
    stars = catalogue[(catalogue["flag"] == 0) & (catalogue["peak"] < 0.8 * catalogue["peak"].max())]
    stars = stars[np.argsort(stars["flux"])[::-1][:400]]
    if len(stars) < MIN_COMMON_STARS:
        return None
    # The aperture must enclose the light of the blurrier image as well.
    radius = max(3.0, 1.5 * max(widths))
    measured = []
    for image in (left, right):
        flux, error, flag = sep.sum_circle(
            image.residual,
            stars["x"],
            stars["y"],
            radius,
            err=image.noise,
            mask=image.invalid,
            bkgann=(radius + 2, 2 * radius + 4),
        )
        measured.append((flux, error, flag))
    (left_flux, left_error, left_flag), (right_flux, right_error, right_flag) = measured
    usable = (left_flag == 0) & (right_flag == 0)
    usable &= (left_flux > 10 * left_error) & (right_flux > 5 * right_error)
    if np.count_nonzero(usable) < MIN_COMMON_STARS:
        return None
    ratios = left_flux[usable] / right_flux[usable]
    gain = float(np.median(ratios))
    if not np.isfinite(gain) or gain <= 0:
        return None
    scatter = float(1.4826 * np.median(np.abs(ratios - gain)) / gain)
    if scatter > MAX_FLUX_RATIO_SCATTER:
        return None
    step = max(1, int(np.sqrt(shared.size / 2_000_000)))
    sample = shared[::step, ::step]
    offset = float(np.median(reference[::step, ::step][sample] - gain * frame[::step, ::step][sample]))
    return PhotometricMatch(gain, offset, gain * right.noise, int(np.count_nonzero(usable)), scatter)


def stack_weights(qualities: Sequence[float], noises: Sequence[float]) -> list[float]:
    """Inverse-variance weights, moderated by the qualification score."""
    raw = np.maximum(0.01, np.asarray(qualities, dtype=float)) / np.square(np.asarray(noises, dtype=float))
    return [float(value) for value in raw / raw.max()]
