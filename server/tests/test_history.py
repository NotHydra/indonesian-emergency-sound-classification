"""Unit tests for SQLite-backed HistoryLogger."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from utilities.history import HistoryLogger


def test_ensure_initialized_creates_wal_schema_and_indexes(isolated_history_db: Path):
    HistoryLogger.ensure_initialized()
    assert isolated_history_db.exists()

    with sqlite3.connect(str(isolated_history_db)) as conn:
        journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert journal_mode.lower() == "wal"

        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table';").fetchall()
        }
        assert "submissions" in tables

        indexes = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index';").fetchall()
        }
        assert {
            "idx_submissions_timestamp",
            "idx_submissions_visitor_id",
            "idx_submissions_fingerprint",
            "idx_submissions_ip_hash",
            "idx_submissions_input_source",
            "idx_submissions_country",
        }.issubset(indexes)


def test_log_attempt_persists_success_and_error_rows():
    context = {
        "ip": {
            "ip_address": "203.0.113.5",
            "ip_hash": "abc123def456",
            "ip_source": "cf-connecting-ip",
            "peer_ip": "172.17.0.1",
            "forwarded_for": None,
            "is_local_ip": False,
        },
        "ua": {
            "user_agent": "Mozilla/5.0 Chrome/126.0.0.0",
            "browser_name": "Chrome",
            "browser_version": "126.0.0.0",
            "os_name": "Linux",
            "os_version": None,
            "device_type": "desktop",
            "is_mobile": False,
            "is_bot": False,
            "accept_language": "en-US",
            "http_origin": "http://localhost:3000",
            "http_referer": "http://localhost:3000/",
        },
        "geo": {
            "source": "cloudflare",
            "country_code": "ID",
            "country": "Indonesia",
            "region": "East Kalimantan",
            "city": "Balikpapan",
            "timezone": "Asia/Makassar",
            "isp": "Telkom",
            "asn": "AS7713",
            "is_proxy": False,
            "is_hosting": False,
        },
        "client": {
            "visitor_id": "visitor-1",
            "session_id": "session-1",
            "fingerprint_hash": "fp-1",
            "input_source": "sample",
            "sample_id": "ambulance-1",
            "screen_width": 1920,
            "screen_height": 1080,
            "color_scheme": "dark",
        },
    }

    row_id_1 = HistoryLogger.log_attempt(
        file_name="ambulance-siren-1.wav",
        file_size=264644,
        audio_format=".wav",
        client_ip="203.0.113.5",
        user_agent="Mozilla/5.0 Chrome/126.0.0.0",
        success=True,
        classification_result=True,
        confidence=0.9876,
        processing_time_ms=42.1234,
        audio_duration_sec=3.0,
        submitter_context=context,
    )
    row_id_2 = HistoryLogger.log_attempt(
        file_name="bad.txt",
        file_size=12,
        audio_format=".txt",
        client_ip="127.0.0.1",
        user_agent="curl/8.5.0",
        success=False,
        error_message="Invalid file type",
        processing_time_ms=1.5,
    )

    assert row_id_1 == 1
    assert row_id_2 == 2

    rows = HistoryLogger.get_history(limit=10)
    assert len(rows) == 2

    # Ordered newest first (id DESC)
    latest, earliest = rows[0], rows[1]
    assert latest["id"] == 2
    assert latest["success"] == 0
    assert latest["error_message"] == "Invalid file type"
    assert latest["classification_result"] is None

    assert earliest["id"] == 1
    assert earliest["success"] == 1
    assert earliest["classification_result"] == "ambulance"
    assert earliest["is_ambulance"] == 1
    assert earliest["confidence_percent"] == 98.76
    assert earliest["visitor_id"] == "visitor-1"
    assert earliest["input_source"] == "sample"
    assert earliest["sample_id"] == "ambulance-1"
    assert earliest["geo_country_code"] == "ID"
    assert earliest["geo_city"] == "Balikpapan"
    assert json.loads(earliest["client_metadata_json"])["visitor_id"] == "visitor-1"
    assert json.loads(earliest["requester_json"])["geo"]["city"] == "Balikpapan"


def test_concurrent_logging_is_thread_safe():
    def _write(i: int) -> int:
        return HistoryLogger.log_attempt(
            file_name=f"clip-{i}.wav",
            file_size=1000 + i,
            audio_format=".wav",
            client_ip="127.0.0.1",
            user_agent="pytest",
            success=True,
            classification_result=(i % 2 == 0),
            confidence=0.9,
            processing_time_ms=10.0,
        )

    with ThreadPoolExecutor(max_workers=6) as pool:
        ids = list(pool.map(_write, range(20)))

    assert len(ids) == 20
    assert all(row_id > 0 for row_id in ids)
    assert len(set(ids)) == 20
    assert len(HistoryLogger.get_history(limit=50)) == 20
