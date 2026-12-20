"""Unit tests for ModelManager singleton and lazy loading lifecycle."""

from pathlib import Path

import pytest

from model_manager import ModelManager


def test_singleton_identity():
    assert ModelManager() is ModelManager.get_instance()


def test_missing_model_file_raises_file_not_found(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    mgr = ModelManager.get_instance()
    mgr.unload_model()
    monkeypatch.setattr(mgr, "_model_path", str(tmp_path / "does-not-exist.h5"))

    with pytest.raises(FileNotFoundError):
        mgr.load_model()

    assert mgr.is_model_loaded() is False


def test_lazy_load_caches_and_unloads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    dummy_model_file = tmp_path / "fake.h5"
    dummy_model_file.write_bytes(b"stub")

    load_calls = {"count": 0}
    sentinel_model = object()

    def _fake_load_model(path: str):
        load_calls["count"] += 1
        assert path == str(dummy_model_file)
        return sentinel_model

    mgr = ModelManager.get_instance()
    mgr.unload_model()
    monkeypatch.setattr(mgr, "_model_path", str(dummy_model_file))
    monkeypatch.setattr("model_manager.keras.models.load_model", _fake_load_model)

    first = mgr.get_model()
    second = mgr.get_model()

    assert first is sentinel_model
    assert second is sentinel_model
    assert load_calls["count"] == 1
    assert mgr.is_model_loaded() is True

    mgr.unload_model()
    assert mgr.is_model_loaded() is False
