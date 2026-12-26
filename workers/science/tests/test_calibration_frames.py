import numpy as np
import pytest

from sky_worker.calibration_frames import assess_calibration_frame
from synthetic_sky import render, star_catalogue, tan_wcs


SHAPE = (600, 800)


def noise(level, sigma, seed=0):
    return np.random.default_rng(seed).normal(level, sigma, SHAPE).astype(np.float32)


def vignetting():
    y, x = np.mgrid[-1 : 1 : 1j * SHAPE[0], -1 : 1 : 1j * SHAPE[1]]
    return 1 - 0.3 * (x**2 + y**2) / 2


def test_starless_frames_are_accepted_without_any_astrometry():
    assert assess_calibration_frame("bias", np.round(noise(500, 3)))["blockers"] == []
    assert assess_calibration_frame("dark", noise(520, 9))["blockers"] == []
    assert assess_calibration_frame("flat", 30_000 * vignetting() + noise(0, 170))["blockers"] == []


def test_a_warm_sensor_is_not_mistaken_for_a_star_field():
    random = np.random.default_rng(1)
    dark = noise(520, 9)
    hot = random.random(SHAPE) < 0.01
    dark[hot] += random.uniform(100, 30_000, int(hot.sum()))
    dark += 400 * np.exp(-np.arange(SHAPE[1]) / 80)[None, :]
    assert assess_calibration_frame("dark", dark)["eligible"] is True


@pytest.mark.parametrize("fwhm_px", [1.5, 2.5, 4.0])
def test_a_mislabelled_light_cannot_subtract_stars_from_the_stack(fwhm_px):
    wcs = tan_wcs(SHAPE[1], SHAPE[0], 2.4)
    light = render(wcs, SHAPE[1], SHAPE[0], star_catalogue(250), fwhm_px=fwhm_px)
    decision = assess_calibration_frame("dark", light)
    assert decision["blockers"] == ["calibration-contains-stars"]


def test_unusable_flats_and_empty_frames_are_refused():
    saturated = np.minimum(90_000 * vignetting() + noise(0, 170), 65_535)
    assert "flat-saturated" in assess_calibration_frame("flat", saturated)["blockers"]
    assert "flat-underexposed" in assess_calibration_frame("flat", noise(5, 8))["blockers"]
    assert assess_calibration_frame("bias", np.zeros(SHAPE))["blockers"] == ["calibration-empty"]


def test_a_colour_mosaic_does_not_make_a_flat_look_noisy():
    flat = 30_000 * vignetting()
    flat[0::2, 0::2] *= 0.5
    flat[1::2, 1::2] *= 0.7
    assert assess_calibration_frame("flat", flat + noise(0, 170))["blockers"] == []
