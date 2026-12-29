"""Community frames through the real handlers, with in-memory storage."""

from datetime import datetime, timezone
import hashlib
import json
from types import SimpleNamespace
from uuid import uuid4

from astropy.io import fits
import numpy as np
import pytest

from sky_worker.handlers import Handlers
from sky_worker.hips_geometry import HIPS_PIXEL_GEOMETRY_VERSION
from sky_worker.models import Job
from synthetic_sky import render, star_catalogue, tan_wcs


WIDTH, HEIGHT, SCALE = 500, 400, 5.0


class MemoryGateway:
    def __init__(self, directory):
        self.config = SimpleNamespace(
            astrometry_timeout_seconds=5, supabase_url="https://example.supabase.co"
        )
        self.directory = directory
        self.rows = {}
        self.derivatives = {}
        self.previews = []
        self.statements = []

    def add(self, frame_type, data, wcs=None, **columns):
        upload_id = uuid4()
        header = wcs.to_header() if wcs is not None else fits.Header()
        if wcs is not None:
            header["WCSMATCH"], header["WCSRMS"] = 90, 0.4
        path = self.directory / f"{upload_id}.fits"
        fits.PrimaryHDU(data.astype(np.float32), header=header).writeto(path)
        self.rows[upload_id] = {
            "id": upload_id, "user_id": "alice", "object_id": "M31", "frame_type": frame_type,
            "original_filename": path.name, "source_kind": "community", "metadata": {},
            "exposure_s": 300, "quality_score": 0.9, "binning": 1, "fwhm": 12.0,
            "native_width_px": data.shape[1], "native_height_px": data.shape[0],
            "solved_ra_deg": 10.6847, "solved_dec_deg": 41.2692, "solved_scale_arcsec_px": SCALE,
            **columns,
        }
        return upload_id

    def fetch_upload(self, upload_id):
        return self.rows[upload_id]

    def download_upload(self, upload_id, directory):
        target = directory / f"{upload_id}.fits"
        target.write_bytes((self.directory / f"{upload_id}.fits").read_bytes())
        return SimpleNamespace(local_path=target)

    def upload_derivative(self, path, data, _content_type):
        self.previews.append(path)

    def ensure_derivative(self, path, data, _content_type):
        self.derivatives[path] = bytes(data)
        return hashlib.sha256(data).hexdigest()

    def execute(self, query, parameters=()):
        sql = " ".join(query.lower().split())
        self.statements.append((sql, parameters))
        if "returning light_ids" in sql:
            lights = [key for key, row in self.rows.items() if row["frame_type"] == "light"]
            return [{"light_ids": lights, "created_at": datetime.now(timezone.utc)}]
        if "u.frame_type='light'" in sql:
            return [row for row in self.rows.values() if row["frame_type"] == "light"]
        if "u.frame_type in ('bias','dark','flat')" in sql:
            return [row for row in self.rows.values() if row["frame_type"] != "light"]
        if sql.startswith("select coalesce(max(generation)"):
            return [{"value": 1}]
        if sql.startswith(("insert into public.mosaic_layers", "insert into public.mosaic_generations")):
            return [{"id": uuid4()}]
        return []

    def sent(self, prefix):
        return [parameters for sql, parameters in self.statements if sql.startswith(prefix)]


def job(status, **values):
    return Job(
        id=uuid4(), version=0, attempts=1, pipeline_version="test", status=status,
        **{"job_type": "qualify_upload", **values},
    )


@pytest.mark.parametrize("frame_type", ["dark", "flat", "bias"])
def test_calibration_frames_are_accepted_without_astrometry(tmp_path, monkeypatch, frame_type):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("a calibration frame must never reach the astrometric solver")

    monkeypatch.setattr("sky_worker.handlers.solve_astrometry", forbidden)
    gateway = MemoryGateway(tmp_path)
    level = 30_000 if frame_type == "flat" else 500
    upload_id = gateway.add(frame_type, np.random.default_rng(1).normal(level, 9, (HEIGHT, WIDTH)))
    path = []
    status = "uploaded"
    while status not in {"published", "rejected"}:
        workdir = tmp_path / f"work-{status}"
        workdir.mkdir()
        outcome = Handlers(gateway).handle(job(status, upload_id=upload_id), workdir)
        status = outcome.next_status
        path.append(status)
    assert path == ["extracting", "qualifying", "approved", "published"]
    assert gateway.previews == []
    assert not any("claim_approved_upload" in sql for sql, _ in gateway.statements)


def test_a_light_sent_as_a_dark_is_refused_with_a_reason(tmp_path):
    gateway = MemoryGateway(tmp_path)
    wcs = tan_wcs(WIDTH, HEIGHT, SCALE)
    upload_id = gateway.add("dark", render(wcs, WIDTH, HEIGHT, star_catalogue(250)))
    outcome = Handlers(gateway).handle(job("qualifying", upload_id=upload_id), tmp_path)
    assert outcome.next_status == "rejected"
    assert outcome.result["blockers"] == ["calibration-contains-stars"]


def stack(gateway, workdir):
    workdir.mkdir()
    return Handlers(gateway).handle(
        job("approved", job_type="stack_object", object_id="M31", payload={"stacking_job_id": str(uuid4())}),
        workdir,
    )


def test_a_community_stack_is_publishable_on_the_public_map(tmp_path):
    gateway = MemoryGateway(tmp_path)
    stars = star_catalogue(260)
    fixed_pattern = np.zeros((HEIGHT, WIDTH))
    fixed_pattern[::9, ::11] = 4000
    for index in range(3):
        wcs = tan_wcs(WIDTH, HEIGHT, SCALE, dec=41.2692 + index * 0.004)
        gateway.add("light", render(wcs, WIDTH, HEIGHT, stars, seed=index) + fixed_pattern, wcs)
    bob = tan_wcs(WIDTH, HEIGHT, SCALE, rotation_deg=30)
    gateway.add("light", render(bob, WIDTH, HEIGHT, stars, gain=5, sky=7000, seed=8), bob, user_id="bob")
    gateway.add("light", render(wcs, WIDTH, HEIGHT, stars, seed=9), wcs, filter_name="Ha", user_id="carol")
    for index in range(3):
        gateway.add("dark", fixed_pattern + np.random.default_rng(index).normal(0, 2, (HEIGHT, WIDTH)))

    outcome = stack(gateway, tmp_path / "stack")

    assert outcome.next_status == "published"
    assert outcome.result["lights"] == 4
    assert outcome.result["contributors"] == 2
    assert outcome.result["calibrated_lights"] == 3
    assert outcome.result["spectral_band"] == "broadband"
    assert outcome.result["tiles"] > 0
    recipe = json.loads(gateway.sent("insert into public.mosaic_generations")[0][3])
    assert recipe["hips_pixel_geometry_version"] == HIPS_PIXEL_GEOMETRY_VERSION
    tiles = gateway.sent("insert into public.mosaic_tiles")
    assert len(tiles) == outcome.result["tiles"] == gateway.sent("insert into public.mosaic_generations")[0][4]
    # 5"/px resolves the "wide-field" class: nothing finer than order 7.
    assert {parameters[1] for parameters in tiles} <= {6, 7}
    assert all(parameters[3].startswith("hips/m31-broadband/1/") for parameters in tiles)


def test_a_field_smaller_than_a_cell_still_publishes_its_master(tmp_path):
    gateway = MemoryGateway(tmp_path)
    stars = star_catalogue(120, half_size_deg=0.03)
    wcs = tan_wcs(WIDTH, HEIGHT, 0.5)
    for index in range(3):
        gateway.add(
            "light", render(wcs, WIDTH, HEIGHT, stars, seed=index), wcs, solved_scale_arcsec_px=0.5, fwhm=2.0
        )
    outcome = stack(gateway, tmp_path / "stack")
    assert outcome.next_status == "published"
    assert outcome.result["tiles"] == 0
    assert outcome.result["mosaic_generation_id"] is None
    assert any(path.endswith(".fits") for path in gateway.derivatives)
