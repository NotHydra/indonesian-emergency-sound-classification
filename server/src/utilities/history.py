"""SQLite-backed submission history logger with WAL mode and rich submitter telemetry."""

import datetime
import json
import os
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from utilities.logger import Logger

_SERVER_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_DB_PATH = _SERVER_ROOT / "data" / "history.db"

_db_lock = threading.Lock()
_initialized_paths: set = set()


class HistoryLogger:
    """Manages submission history in SQLite (server/data/history.db) with safe concurrency."""

    @staticmethod
    def get_db_path() -> Path:
        env_path = os.getenv("HISTORY_DB_PATH")
        if env_path:
            return Path(env_path)
        return _DEFAULT_DB_PATH

    @staticmethod
    def _connect() -> sqlite3.Connection:
        db_path = HistoryLogger.get_db_path()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    @staticmethod
    def ensure_initialized() -> None:
        db_path = str(HistoryLogger.get_db_path())
        if db_path in _initialized_paths:
            return

        with _db_lock:
            if db_path in _initialized_paths:
                return

            with HistoryLogger._connect() as conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS submissions (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        timestamp TEXT NOT NULL,
                        success INTEGER NOT NULL,

                        -- File & audio info
                        file_name TEXT NOT NULL,
                        file_size_bytes INTEGER NOT NULL,
                        audio_format TEXT NOT NULL,
                        audio_duration_sec REAL,

                        -- Classification outcome
                        classification_result TEXT,
                        is_ambulance INTEGER,
                        confidence REAL,
                        confidence_percent REAL,
                        error_message TEXT,
                        processing_time_ms REAL,

                        -- Submitter identity & network
                        visitor_id TEXT,
                        session_id TEXT,
                        fingerprint_hash TEXT,
                        ip_address TEXT NOT NULL,
                        ip_hash TEXT NOT NULL,
                        ip_source TEXT,
                        peer_ip TEXT,
                        forwarded_for TEXT,
                        is_local_ip INTEGER,

                        -- Geolocation
                        geo_source TEXT,
                        geo_country_code TEXT,
                        geo_country TEXT,
                        geo_region TEXT,
                        geo_city TEXT,
                        geo_timezone TEXT,
                        geo_isp TEXT,
                        geo_asn TEXT,
                        geo_is_proxy INTEGER,
                        geo_is_hosting INTEGER,

                        -- Parsed User-Agent & HTTP headers
                        user_agent TEXT,
                        browser_name TEXT,
                        browser_version TEXT,
                        os_name TEXT,
                        os_version TEXT,
                        device_type TEXT,
                        is_mobile INTEGER,
                        is_bot INTEGER,
                        accept_language TEXT,
                        http_origin TEXT,
                        http_referer TEXT,

                        -- Submission context
                        input_source TEXT,
                        sample_id TEXT,
                        page_url TEXT,
                        client_referrer TEXT,
                        utm_source TEXT,
                        utm_medium TEXT,
                        utm_campaign TEXT,

                        -- Client environment telemetry
                        client_timezone TEXT,
                        client_language TEXT,
                        client_platform TEXT,
                        screen_width INTEGER,
                        screen_height INTEGER,
                        viewport_width INTEGER,
                        viewport_height INTEGER,
                        device_pixel_ratio REAL,
                        hardware_concurrency INTEGER,
                        device_memory_gb REAL,
                        max_touch_points INTEGER,
                        network_type TEXT,
                        color_scheme TEXT,
                        webgl_renderer TEXT,

                        -- Full JSON snapshots for extensibility
                        requester_json TEXT,
                        client_metadata_json TEXT
                    );

                    CREATE INDEX IF NOT EXISTS idx_submissions_timestamp ON submissions(timestamp);
                    CREATE INDEX IF NOT EXISTS idx_submissions_visitor_id ON submissions(visitor_id);
                    CREATE INDEX IF NOT EXISTS idx_submissions_fingerprint ON submissions(fingerprint_hash);
                    CREATE INDEX IF NOT EXISTS idx_submissions_ip_hash ON submissions(ip_hash);
                    CREATE INDEX IF NOT EXISTS idx_submissions_input_source ON submissions(input_source);
                    CREATE INDEX IF NOT EXISTS idx_submissions_country ON submissions(geo_country_code);
                    """
                )
            _initialized_paths.add(db_path)

    @staticmethod
    def get_history(limit: int = 100) -> List[Dict[str, Any]]:
        """Load recent submission rows from SQLite."""
        try:
            HistoryLogger.ensure_initialized()
            with HistoryLogger._connect() as conn:
                rows = conn.execute(
                    "SELECT * FROM submissions ORDER BY id DESC LIMIT ?",
                    (limit,),
                ).fetchall()
                return [dict(row) for row in rows]
        except Exception as exc:
            Logger.error(f"[HistoryLogger] Error reading SQLite history: {exc}")
            return []

    @staticmethod
    def log_attempt(
        file_name: str,
        file_size: int,
        audio_format: str,
        client_ip: str,
        user_agent: Optional[str],
        success: bool,
        classification_result: Optional[bool] = None,
        confidence: Optional[float] = None,
        error_message: Optional[str] = None,
        processing_time_ms: Optional[float] = None,
        audio_duration_sec: Optional[float] = None,
        submitter_context: Optional[Dict[str, Any]] = None,
    ) -> int:
        """Persist a classification attempt with full submitter & telemetry context into SQLite."""
        try:
            HistoryLogger.ensure_initialized()

            ctx = submitter_context or {}
            ip_info = ctx.get("ip") or {}
            ua_info = ctx.get("ua") or {}
            geo_info = ctx.get("geo") or {}
            client_meta = ctx.get("client") or {}

            resolved_ip = ip_info.get("ip_address") or client_ip or "unknown"
            ip_hash = ip_info.get("ip_hash") or ""
            timestamp = datetime.datetime.now(datetime.timezone.utc).isoformat()

            class_label = None
            is_ambulance_int = None
            conf_percent = None
            if success and classification_result is not None and confidence is not None:
                class_label = "ambulance" if classification_result else "traffic_noise"
                is_ambulance_int = 1 if classification_result else 0
                conf_percent = round(confidence * 100, 2)

            requester_snapshot = {
                "ip": ip_info or {"ip_address": resolved_ip},
                "ua": ua_info or {"user_agent": user_agent},
                "geo": geo_info,
            }

            with _db_lock:
                with HistoryLogger._connect() as conn:
                    cursor = conn.execute(
                        """
                        INSERT INTO submissions (
                            timestamp, success,
                            file_name, file_size_bytes, audio_format, audio_duration_sec,
                            classification_result, is_ambulance, confidence, confidence_percent,
                            error_message, processing_time_ms,
                            visitor_id, session_id, fingerprint_hash,
                            ip_address, ip_hash, ip_source, peer_ip, forwarded_for, is_local_ip,
                            geo_source, geo_country_code, geo_country, geo_region, geo_city,
                            geo_timezone, geo_isp, geo_asn, geo_is_proxy, geo_is_hosting,
                            user_agent, browser_name, browser_version, os_name, os_version,
                            device_type, is_mobile, is_bot, accept_language, http_origin, http_referer,
                            input_source, sample_id, page_url, client_referrer,
                            utm_source, utm_medium, utm_campaign,
                            client_timezone, client_language, client_platform,
                            screen_width, screen_height, viewport_width, viewport_height,
                            device_pixel_ratio, hardware_concurrency, device_memory_gb,
                            max_touch_points, network_type, color_scheme, webgl_renderer,
                            requester_json, client_metadata_json
                        ) VALUES (
                            ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?,
                            ?, ?, ?,
                            ?, ?, ?, ?, ?, ?,
                            ?, ?, ?, ?, ?,
                            ?, ?, ?, ?, ?,
                            ?, ?, ?, ?, ?,
                            ?, ?, ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?,
                            ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?
                        )
                        """,
                        (
                            timestamp,
                            1 if success else 0,
                            file_name,
                            int(file_size),
                            audio_format,
                            round(audio_duration_sec, 3) if audio_duration_sec is not None else None,
                            class_label,
                            is_ambulance_int,
                            confidence,
                            conf_percent,
                            error_message,
                            round(processing_time_ms, 3) if processing_time_ms is not None else None,
                            client_meta.get("visitor_id"),
                            client_meta.get("session_id"),
                            client_meta.get("fingerprint_hash"),
                            resolved_ip,
                            ip_hash,
                            ip_info.get("ip_source"),
                            ip_info.get("peer_ip"),
                            ip_info.get("forwarded_for"),
                            1 if ip_info.get("is_local_ip") else 0,
                            geo_info.get("source"),
                            geo_info.get("country_code"),
                            geo_info.get("country"),
                            geo_info.get("region"),
                            geo_info.get("city"),
                            geo_info.get("timezone"),
                            geo_info.get("isp"),
                            geo_info.get("asn"),
                            1 if geo_info.get("is_proxy") else 0,
                            1 if geo_info.get("is_hosting") else 0,
                            ua_info.get("user_agent") or user_agent,
                            ua_info.get("browser_name"),
                            ua_info.get("browser_version"),
                            ua_info.get("os_name"),
                            ua_info.get("os_version"),
                            ua_info.get("device_type"),
                            1 if ua_info.get("is_mobile") else 0,
                            1 if ua_info.get("is_bot") else 0,
                            ua_info.get("accept_language"),
                            ua_info.get("http_origin"),
                            ua_info.get("http_referer"),
                            client_meta.get("input_source"),
                            client_meta.get("sample_id"),
                            client_meta.get("page_url"),
                            client_meta.get("client_referrer"),
                            client_meta.get("utm_source"),
                            client_meta.get("utm_medium"),
                            client_meta.get("utm_campaign"),
                            client_meta.get("client_timezone"),
                            client_meta.get("client_language"),
                            client_meta.get("client_platform"),
                            client_meta.get("screen_width"),
                            client_meta.get("screen_height"),
                            client_meta.get("viewport_width"),
                            client_meta.get("viewport_height"),
                            client_meta.get("device_pixel_ratio"),
                            client_meta.get("hardware_concurrency"),
                            client_meta.get("device_memory_gb"),
                            client_meta.get("max_touch_points"),
                            client_meta.get("network_type"),
                            client_meta.get("color_scheme"),
                            client_meta.get("webgl_renderer"),
                            json.dumps(requester_snapshot),
                            json.dumps(client_meta) if client_meta else None,
                        ),
                    )
                    return int(cursor.lastrowid or 0)
        except Exception as exc:
            Logger.error(f"[HistoryLogger] Failed to log submission to SQLite: {exc}")
            return 0
