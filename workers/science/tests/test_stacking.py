from uuid import uuid4

import numpy as np
import pytest

from sky_worker.calibration import weighted_sigma_stack
from sky_worker.stacking import (
    LightCalibrator,
    background_noise,
    canonical_band,
    match_photometry,
    matching_calibration,
    select_stack_group,
    stack_weights,
)
from synthetic_sky import render, star_catalogue, tan_wcs


WIDTH, HEIGHT = 700, 500


def light(**overrides):
    return {
        "id": uuid4(),
        "user_id": "alice",
        "frame_type": "light",
        "source_kind": "community",
        "filter_name": None,
        "camera": "ASI2600",
        "telescope": "80/480",
        "exposure_s": 300,
        "gain": 100,
        "temperature_c": -10,
        "binning": 1,
        "fwhm": 4.0,
        "native_width_px": 6248,
        "native_height_px": 4176,
        "solved_ra_deg": 10.68,
        "solved_dec_deg": 41.27,
        "solved_scale_arcsec_px": 1.7,
        "metadata": {},
        **overrides,
    }


@pytest.mark.parametrize(
    ("name", "band"),
    [
        (None, "broadband"),
        ("Luminance", "broadband"),
        ("UV/IR cut", "broadband"),
        ("Optolong L-Pro", "broadband"),
        ("Ha 7nm", "ha"),
        ("Hα 3 nm", "ha"),
        ("H-alpha", "ha"),
        ("O III", "oiii"),
        ("Astronomik SII 6nm", "sii"),
        ("L-eXtreme", "dual-band"),
        ("Ha + OIII", "dual-band"),
        ("Rouge", "red"),
        ("G", "green"),
        ("Filtre mystère", "other-filtre-mystere"),
    ],
)
def test_free_text_filters_reach_the_right_layer(name, band):
    assert canonical_band(name) == band


def test_filters_sampling_and_fields_are_never_mixed():
    broadband = [light() for _ in range(4)]
    narrowband = [light(filter_name="Ha 7nm", exposure_s=60) for _ in range(3)]
    wide = light(solved_scale_arcsec_px=11.0)
    elsewhere = light(solved_ra_deg=30.0)
    group = select_stack_group([narrowband[0], wide, elsewhere, *broadband, *narrowband[1:]])
    assert group.band == "broadband"
    assert group.resolution_class == "detailed"
    assert {row["id"] for row in group.lights} == {row["id"] for row in broadband}
    assert group.set_aside == 5


def test_different_cameras_of_the_same_field_are_combined():
    rows = [light(), light(user_id="bob", camera="EOS R"), light(user_id="carol", camera="IMX585")]
    assert len(select_stack_group(rows).lights) == 3


def test_an_isolated_best_frame_does_not_block_the_others():
    rows = [light(solved_dec_deg=20.0), *(light() for _ in range(3))]
    assert [row["id"] for row in select_stack_group(rows).lights] == [row["id"] for row in rows[1:]]


def test_fewer_than_three_comparable_frames_is_an_explicit_refusal():
    with pytest.raises(ValueError, match="same filter"):
        select_stack_group([light(), light(), light(filter_name="OIII")])


def test_calibration_only_comes_from_the_same_camera_and_settings():
    reference = light()
    good = light(frame_type="dark")
    others = [
        light(frame_type="dark", user_id="bob"),
        light(frame_type="dark", exposure_s=60),
        light(frame_type="dark", exposure_s=None),
        light(frame_type="dark", temperature_c=5),
        light(frame_type="dark", gain=0),
        light(frame_type="dark", binning=2),
        light(frame_type="dark", camera="EOS R"),
        light(frame_type="dark", native_width_px=3000),
        light(frame_type="bias"),
    ]
    assert matching_calibration(reference, [*others, good], "dark") == [good]


def test_a_typed_camera_name_is_not_compared_with_the_recorded_one():
    typed = light(camera="asi 2600")
    recorded = light(frame_type="dark", camera=None, metadata={"camera": "ZWO ASI2600MC Pro"})
    assert matching_calibration(typed, [recorded], "dark") == [recorded]


def test_flats_follow_the_telescope_and_the_filter():
    reference = light(filter_name="Ha")
    good = light(frame_type="flat", filter_name="H-alpha 7nm", exposure_s=2)
    wrong = [light(frame_type="flat", filter_name="OIII"), light(frame_type="flat", filter_name="Ha", telescope="C8")]
    assert matching_calibration(reference, [*wrong, good], "flat") == [good]


def test_the_readout_offset_is_removed_only_once():
    reference = light()
    frames = [light(frame_type=kind) for kind in ("bias", "dark", "flat")]
    levels = {"bias": 100.0, "dark": 130.0, "flat": 20_100.0}
    calibrator = LightCalibrator(frames, lambda row: np.full((4, 4), levels[row["frame_type"]], np.float32))
    # 100 offset + 30 dark current + 500 of sky light
    data, applied = calibrator.apply(reference, np.full((4, 4), 630, np.float32))
    assert applied == ("bias", "dark", "flat")
    assert np.allclose(data, 500)


def test_a_light_without_matching_calibration_is_kept_as_it_is():
    data = np.arange(16, dtype=np.float32).reshape(4, 4)
    result, applied = LightCalibrator([], lambda _row: data).apply(light(), data)
    assert applied == ()
    assert np.array_equal(result, data)


def test_instruments_with_different_gain_and_sky_all_contribute():
    wcs = tan_wcs(WIDTH, HEIGHT, 2.0)
    stars = star_catalogue(220)
    settings = [(1.0, 800, 2.2), (1.0, 820, 2.5), (3.5, 4000, 3.0), (0.4, 150, 2.5), (2.2, 2500, 3.4), (6.0, 9000, 2.8)]
    frames = [
        render(wcs, WIDTH, HEIGHT, stars, fwhm_px=fwhm, gain=gain, sky=sky, seed=index)
        for index, (gain, sky, fwhm) in enumerate(settings)
    ]
    mask = np.ones((HEIGHT, WIDTH), dtype=bool)
    matched, noises = [frames[0]], [background_noise(frames[0], mask)]
    for frame, (gain, _sky, _fwhm) in zip(frames[1:], settings[1:], strict=True):
        match = match_photometry(frames[0], mask, frame, mask)
        assert match is not None
        assert match.gain == pytest.approx(1 / gain, rel=0.03)
        matched.append(match.apply(frame))
        noises.append(match.noise)
    weights = stack_weights([0.9] * len(frames), noises)
    stacked = weighted_sigma_stack(matched, [mask] * len(frames), weights, noises)
    # Six comparable frames divide the noise by about the square root of six.
    assert background_noise(stacked, mask) < 0.5 * noises[0]


def test_frames_that_cannot_be_compared_are_set_aside():
    wcs = tan_wcs(WIDTH, HEIGHT, 2.0)
    mask = np.ones((HEIGHT, WIDTH), dtype=bool)
    reference = render(wcs, WIDTH, HEIGHT, star_catalogue(220))
    other_sky = render(wcs, WIDTH, HEIGHT, star_catalogue(220, seed=99), seed=1)
    stretched = (np.arcsinh(np.clip(reference - 270, 0, None) / 20) * 50).astype(np.float32)
    assert match_photometry(reference, mask, other_sky, mask) is None
    assert match_photometry(reference, mask, stretched, mask) is None


def test_block_processing_does_not_change_the_result():
    random = np.random.default_rng(3)
    frames = [random.normal(100, 5, (70, 40)).astype(np.float32) for _ in range(5)]
    masks = [random.random((70, 40)) > 0.1 for _ in frames]
    whole = weighted_sigma_stack(frames, masks, [1, 2, 1, 1, 1], block_rows=1000)
    blocks = weighted_sigma_stack(frames, masks, [1, 2, 1, 1, 1], block_rows=16)
    assert np.array_equal(whole, blocks, equal_nan=True)
