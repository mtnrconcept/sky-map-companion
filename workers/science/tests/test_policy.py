import pytest

from sky_worker.policy import claimable_orders, qualify


VALID = {
    "matched_stars": 80,
    "wcs_rms_px": 0.5,
    "usable_coverage": 0.9,
    "fwhm_arcsec": 2.1,
    "pixel_scale_arcsec": 1.5,
    "native_pixel_scale_arcsec": 1.5,
    "eccentricity": 0.35,
    "saturated_fraction": 0.002,
    "clipped_black_fraction": 0.001,
    "signal_to_noise": 30,
    "metadata_complete": True,
    "licence_accepted": True,
}


def test_accepts_explainable_frame():
    decision = qualify(VALID)
    assert decision["eligible"] is True
    assert decision["resolution_class"] == "high-definition"
    assert decision["score"] >= 70


def test_upscale_cannot_gain_a_class():
    decision = qualify({**VALID, "native_pixel_scale_arcsec": 6})
    assert decision["resolution_class"] == "wide-field"
    assert "artificial-upscale" in decision["blockers"]


def test_verified_public_archive_wcs_does_not_invent_catalogue_matches():
    decision = qualify(
        {
            **VALID,
            "matched_stars": 0,
            "wcs_rms_px": 0,
            "trusted_astrometry": True,
        }
    )

    assert decision["eligible"] is True
    assert "insufficient-reference-stars" not in decision["blockers"]
    assert decision["breakdown"]["astrometry"] == 25.0
    assert decision["astrometry_verification"] == "trusted-public-archive-wcs"


def test_calibrated_archive_accepts_a_well_sampled_three_pixel_psf():
    decision = qualify(
        {
            **VALID,
            "pixel_scale_arcsec": 0.25,
            "native_pixel_scale_arcsec": 0.25,
            "fwhm_arcsec": 0.8,
            "matched_stars": 0,
            "wcs_rms_px": 0,
            "trusted_astrometry": True,
            "calibrated_science_product": True,
        }
    )

    assert decision["eligible"] is True
    assert "poor-fwhm" not in decision["blockers"]


@pytest.mark.parametrize(
    ("scale", "fwhm", "expected_class"),
    [
        (0.78, 3.1, "high-definition"),  # 200/1000 Newtonian under 3" seeing
        (0.61, 3.0, "high-definition"),  # reduced C8
        (2.4, 6.2, "detailed"),  # small refractor
        (5.7, 14.0, "wide-field"),  # 135 mm lens
        (11.8, 35.0, "discovery"),  # 75 mm lens
    ],
)
def test_correctly_sampled_stars_are_accepted_at_any_focal_length(scale, fwhm, expected_class):
    decision = qualify(
        {**VALID, "pixel_scale_arcsec": scale, "native_pixel_scale_arcsec": scale, "fwhm_arcsec": fwhm}
    )
    assert decision["blockers"] == []
    assert decision["eligible"] is True
    assert decision["resolution_class"] == expected_class


@pytest.mark.parametrize(("scale", "fwhm"), [(0.78, 7.0), (2.4, 10.0)])
def test_missed_focus_is_still_refused(scale, fwhm):
    decision = qualify(
        {**VALID, "pixel_scale_arcsec": scale, "native_pixel_scale_arcsec": scale, "fwhm_arcsec": fwhm}
    )
    assert "poor-fwhm" in decision["blockers"]


def test_blur_lowers_the_class_instead_of_granting_unresolved_detail():
    decision = qualify(
        {**VALID, "pixel_scale_arcsec": 0.6, "native_pixel_scale_arcsec": 0.6, "fwhm_arcsec": 4.5}
    )
    assert decision["eligible"] is True
    assert decision["resolution_class"] == "detailed"


def test_claimable_orders_stop_at_the_resolved_detail():
    assert claimable_orders("discovery") == (6,)
    assert claimable_orders("detailed") == (6, 7, 8)
    assert claimable_orders("high-definition") == (6, 7, 8, 9)
    assert claimable_orders(None) == ()
