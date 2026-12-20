"""API integration tests for FastAPI endpoints using mocked model inference."""

import io
import json
import shutil

import pytest
from fastapi.testclient import TestClient
from pydub import AudioSegment

from main import app
from model_manager import model_manager
from models.classify import controller
from conftest import FakeClassifierModel, TEST_API_KEY, make_wav_bytes
from utilities.history import HistoryLogger

HAS_FFMPEG = shutil.which("ffmpeg") is not None


@pytest.fixture
def client() -> TestClient:
    return TestClient(app, headers={"X-API-Key": TEST_API_KEY})


def test_rejects_missing_api_key_on_all_endpoints():
    unauth_client = TestClient(app)

    for method, path in (("GET", "/"), ("GET", "/health"), ("POST", "/classify/")):
        resp = unauth_client.request(method, path)
        assert resp.status_code == 401
        body = resp.json()
        assert body["success"] is False
        assert body["status"] == 401
        assert "Invalid or missing API key" in body["message"]


def test_rejects_invalid_api_key():
    bad_client = TestClient(app, headers={"X-API-Key": "wrong-key"})
    resp = bad_client.get("/health")
    assert resp.status_code == 401
    assert resp.json()["success"] is False


def test_fails_closed_when_server_api_key_unset(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("API_KEY", raising=False)
    unauth_client = TestClient(app, headers={"X-API-Key": TEST_API_KEY})
    resp = unauth_client.get("/health")
    assert resp.status_code == 503
    assert resp.json()["success"] is False
    assert "not configured" in resp.json()["message"]


def test_cors_preflight_allowed_without_api_key():
    unauth_client = TestClient(app)
    resp = unauth_client.options(
        "/classify/",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-api-key",
        },
    )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_root_and_health_endpoints(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(model_manager, "is_model_loaded", lambda: False)

    root_resp = client.get("/")
    assert root_resp.status_code == 200
    assert "ambulance.irswanda.com" in root_resp.json()

    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    body = health_resp.json()
    assert body["status"] == "healthy"
    assert body["model"]["is_loaded"] is False


def test_cors_allows_local_frontend(client: TestClient):
    resp = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_classify_ambulance_wav_with_telemetry(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    fake_model = FakeClassifierModel(probabilities=[0.962, 0.038])
    monkeypatch.setattr(model_manager, "get_model", lambda: fake_model)

    wav_bytes = make_wav_bytes(duration_sec=2.0)
    metadata = json.dumps(
        {
            "visitor_id": "vis-api-1",
            "session_id": "ses-api-1",
            "fingerprint_hash": "fp-api-1",
            "input_source": "sample",
            "sample_id": "ambulance-1",
            "utm_source": "pytest",
            "screen_width": 1440,
            "screen_height": 900,
            "color_scheme": "light",
        }
    )

    resp = client.post(
        "/classify/",
        files={"file": ("ambulance-siren-1.wav", wav_bytes, "audio/wav")},
        data={"metadata": metadata},
        headers={
            "CF-Connecting-IP": "8.8.8.8",
            "CF-IPCountry": "ID",
            "CF-IPCity": "Balikpapan",
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0.0.0 Safari/537.36",
        },
    )

    assert resp.status_code == 201
    payload = resp.json()
    assert payload["success"] is True
    assert payload["status"] == 201
    assert payload["data"]["isAmbulance"] is True
    assert payload["data"]["confidence"] == pytest.approx(0.962, abs=1e-3)
    assert payload["data"]["confidencePercent"] == "96.2%"
    assert fake_model.calls == [(1, 128, 128, 1)]

    rows = HistoryLogger.get_history(limit=5)
    assert len(rows) == 1
    row = rows[0]
    assert row["success"] == 1
    assert row["classification_result"] == "ambulance"
    assert row["visitor_id"] == "vis-api-1"
    assert row["input_source"] == "sample"
    assert row["sample_id"] == "ambulance-1"
    assert row["utm_source"] == "pytest"
    assert row["geo_country_code"] == "ID"
    assert row["geo_city"] == "Balikpapan"
    assert row["ip_address"] == "8.8.8.8"
    assert row["audio_duration_sec"] == pytest.approx(2.0, abs=0.05)


def test_classify_traffic_noise_and_short_audio_padding(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    fake_model = FakeClassifierModel(probabilities=[0.04, 0.96])
    monkeypatch.setattr(model_manager, "get_model", lambda: fake_model)

    # 0.4s at 44100 Hz produces fewer than 128 spectrogram time steps -> exercises padding path
    short_wav = make_wav_bytes(duration_sec=0.4)
    resp = client.post(
        "/classify/",
        files={"file": ("traffic-short.wav", short_wav, "audio/wav")},
    )

    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["isAmbulance"] is False
    assert data["confidencePercent"] == "96.0%"
    assert fake_model.calls == [(1, 128, 128, 1)]


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is required for audio format conversion")
@pytest.mark.parametrize(
    ("ext", "pydub_format", "mime_type"),
    [
        (".mp3", "mp3", "audio/mpeg"),
        (".ogg", "ogg", "audio/ogg"),
        (".webm", "webm", "audio/webm"),
    ],
)
def test_classify_converts_non_wav_formats(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    ext: str,
    pydub_format: str,
    mime_type: str,
):
    fake_model = FakeClassifierModel(probabilities=[0.88, 0.12])
    monkeypatch.setattr(model_manager, "get_model", lambda: fake_model)

    wav_seg = AudioSegment.from_wav(io.BytesIO(make_wav_bytes(duration_sec=1.0)))
    encoded = io.BytesIO()
    wav_seg.export(encoded, format=pydub_format)
    encoded.seek(0)

    resp = client.post(
        "/classify/",
        files={"file": (f"recording{ext}", encoded.read(), mime_type)},
    )

    assert resp.status_code == 201
    assert resp.json()["success"] is True
    assert resp.json()["data"]["isAmbulance"] is True
    assert fake_model.calls == [(1, 128, 128, 1)]


def test_classify_rejects_invalid_extension(client: TestClient):
    resp = client.post(
        "/classify/",
        files={"file": ("notes.txt", b"hello world", "text/plain")},
    )

    assert resp.status_code == 400
    body = resp.json()
    assert body["success"] is False
    assert "Invalid file type" in body["message"]

    rows = HistoryLogger.get_history(limit=5)
    assert len(rows) == 1
    assert rows[0]["success"] == 0
    assert "Invalid file type" in rows[0]["error_message"]


def test_classify_rejects_empty_file(client: TestClient):
    resp = client.post(
        "/classify/",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )

    assert resp.status_code == 400
    assert resp.json()["message"] == "Empty file received"
    assert HistoryLogger.get_history(limit=5)[0]["success"] == 0


def test_classify_rejects_oversized_file(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(controller, "MAX_FILE_SIZE_BYTES", 64)

    resp = client.post(
        "/classify/",
        files={"file": ("big.wav", b"0" * 128, "audio/wav")},
    )

    assert resp.status_code == 400
    assert "File too large" in resp.json()["message"]
    assert HistoryLogger.get_history(limit=5)[0]["success"] == 0


def test_classify_handles_corrupt_non_wav_conversion_error(client: TestClient):
    resp = client.post(
        "/classify/",
        files={"file": ("broken.mp3", b"not-valid-mp3-bytes", "audio/mpeg")},
    )

    assert resp.status_code == 400
    assert resp.json()["success"] is False
    assert "Failed to convert audio file" in resp.json()["message"]


def test_classify_handles_model_prediction_failure(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    failing_model = FakeClassifierModel(error=RuntimeError("inference boom"))
    monkeypatch.setattr(model_manager, "get_model", lambda: failing_model)

    resp = client.post(
        "/classify/",
        files={"file": ("clip.wav", make_wav_bytes(duration_sec=1.0), "audio/wav")},
    )

    assert resp.status_code == 500
    body = resp.json()
    assert body["success"] is False
    assert "Model prediction failed" in body["message"]
    assert HistoryLogger.get_history(limit=5)[0]["success"] == 0
