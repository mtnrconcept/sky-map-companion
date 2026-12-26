from collections import Counter

import numpy as np
import pytest

from sky_worker.footprint import measured_healpix_cells
from synthetic_sky import tan_wcs


SPHERE_SQUARE_DEGREES = 41_252.96


def covered_area(cells, order):
    cell_area = SPHERE_SQUARE_DEGREES / (12 * 4**order)
    return sum(cell["coverage_fraction"] for cell in cells if cell["healpix_order"] == order) * cell_area


@pytest.mark.parametrize(("ra", "dec", "rotation"), [(84, -5, 0), (0, 10, 10), (10, 89.5, 30)])
def test_coverage_adds_up_to_the_real_area_of_the_image(ra, dec, rotation):
    width, height, scale = 1500, 1000, 4.0
    cells = measured_healpix_cells(
        np.ones((height, width), dtype=bool), tan_wcs(width, height, scale, ra, dec, rotation)
    )
    expected = width * height * (scale / 3600) ** 2
    for order in (7, 8, 9):
        assert covered_area(cells, order) == pytest.approx(expected, rel=0.02)


def test_a_small_field_does_not_earn_the_large_cell_around_it():
    # 25' x 17' sits well inside the 55' cells of order 6.
    cells = measured_healpix_cells(np.ones((1000, 1500), dtype=bool), tan_wcs(1500, 1000, 1.0))
    eligible = Counter(cell["healpix_order"] for cell in cells if cell["eligible"])
    assert eligible[6] == 0
    assert eligible[9] > 0


def test_unusable_pixels_do_not_count_as_coverage():
    mask = np.ones((1000, 1500), dtype=bool)
    mask[:, :750] = False
    wcs = tan_wcs(1500, 1000, 4.0)
    half = covered_area(measured_healpix_cells(mask, wcs, (8,)), 8)
    full = covered_area(measured_healpix_cells(np.ones_like(mask), wcs, (8,)), 8)
    assert half == pytest.approx(full / 2, rel=0.03)
