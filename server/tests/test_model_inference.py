"""Real CNN model inference verification tests (auto-skipped if model.h5 is absent)."""

import pytest
from fastapi.testclient import TestClient

from main import app
from model_manager import model_manager
from conftest import MODEL_PATH, SAMPLES_DIR, TEST_API_KEY

pytestmark = [
    pytest.mark.model,
    pytest.mark.skipif(
        not MODEL_PATH.exists(),
        reason="server/model.h5 is not present in this checkout",
    ),
]


def test_real_model_tensor_shapes(monkeypatch: pytest.MonkeyPatch):
    model_manager.unload_model()
    monkeypatch.setattr(model_manager, "_model_path", str(MODEL_PATH))

    model = model_manager.get_model()
    assert model_manager.is_model_loaded() is True
    assert tuple(model.input_shape) == (None, 128, 128, 1)
    assert tuple(model.output_shape) == (None, 2)


@pytest.mark.parametrize(
    ("file_name", "expected_is_ambulance"),
    [
        ("ambulance-siren-1.wav", True),
        ("ambulance-siren-2.wav", True),
        ("traffic-noise-1.wav", False),
        ("traffic-noise-2.wav", False),
    ],
)
def test_real_model_classifies_shipped_samples(
    monkeypatch: pytest.MonkeyPatch,
    file_name: str,
    expected_is_ambulance: bool,
):
    sample_path = SAMPLES_DIR / file_name
    assert sample_path.exists(), f"Missing sample audio file: {sample_path}"

    monkeypatch.setattr(model_manager, "_model_path", str(MODEL_PATH))
    client = TestClient(app, headers={"X-API-Key": TEST_API_KEY})

    resp = client.post(
        "/classify/",
        files={"file": (file_name, sample_path.read_bytes(), "audio/wav")},
    )

    assert resp.status_code == 201
    payload = resp.json()
    assert payload["success"] is True
    assert payload["data"]["isAmbulance"] is expected_is_ambulance
    assert payload["data"]["confidence"] >= 0.85
