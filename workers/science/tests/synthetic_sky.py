"""Small synthetic star fields shared by the community pipeline tests."""

import numpy as np
from astropy.wcs import WCS


def tan_wcs(width, height, scale_arcsec, ra=10.6847, dec=41.2692, rotation_deg=0.0):
    wcs = WCS(naxis=2)
    wcs.wcs.ctype = ["RA---TAN", "DEC--TAN"]
    wcs.wcs.crval = [ra, dec]
    wcs.wcs.crpix = [(width + 1) / 2, (height + 1) / 2]
    cosine, sine = np.cos(np.radians(rotation_deg)), np.sin(np.radians(rotation_deg))
    step = scale_arcsec / 3600
    wcs.wcs.cd = [[-step * cosine, step * sine], [step * sine, step * cosine]]
    return wcs


def star_catalogue(count, ra=10.6847, dec=41.2692, half_size_deg=0.3, seed=7):
    random = np.random.default_rng(seed)
    return (
        ra + random.uniform(-half_size_deg, half_size_deg, count) / np.cos(np.radians(dec)),
        dec + random.uniform(-half_size_deg, half_size_deg, count),
        np.exp(random.uniform(8, 11.5, count)),
    )


def render(wcs, width, height, catalogue, fwhm_px=2.5, gain=1.0, sky=300.0, noise=8.0, seed=0):
    ra, dec, flux = catalogue
    xs, ys = wcs.world_to_pixel_values(ra, dec)
    sigma = fwhm_px / 2.354820045
    half = int(5 * sigma) + 3
    image = np.zeros((height, width))
    for x, y, value in zip(xs, ys, flux, strict=True):
        column, row = int(round(float(x))), int(round(float(y)))
        if half < column < width - half - 1 and half < row < height - half - 1:
            yy, xx = np.mgrid[row - half : row + half + 1, column - half : column + half + 1]
            star = np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma**2))
            image[row - half : row + half + 1, column - half : column + half + 1] += (
                value * star / (2 * np.pi * sigma**2)
            )
    grain = np.random.default_rng(seed).normal(0, noise, (height, width))
    return ((image + grain) * gain + sky).astype(np.float32)
