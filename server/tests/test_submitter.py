"""Unit tests for submitter IP, User-Agent, geolocation, and client telemetry parsing."""

import asyncio
import json
from types import SimpleNamespace
from typing import Dict, Optional

import pytest
from starlette.datastructures import Headers

from utilities import submitter


def _make_request(
    headers: Optional[Dict[str, str]] = None,
    peer_ip: str = "127.0.0.1",
):
    return SimpleNamespace(
        headers=Headers(headers or {}),
        client=SimpleNamespace(host=peer_ip) if peer_ip is not None else None,
    )


class TestExtractIpInfo:
    def test_direct_local_connection(self):
        req = _make_request(peer_ip="127.0.0.1")
        info = submitter.extract_ip_info(req)

        assert info["ip_address"] == "127.0.0.1"
        assert info["ip_source"] == "direct"
        assert info["peer_ip"] == "127.0.0.1"
        assert info["is_local_ip"] is True
        assert len(info["ip_hash"]) == 24

    def test_cloudflare_header_takes_precedence(self):
        req = _make_request(
            headers={
                "cf-connecting-ip": "203.0.113.10",
                "true-client-ip": "203.0.113.11",
                "x-real-ip": "203.0.113.12",
                "x-forwarded-for": "203.0.113.13, 10.0.0.1",
            },
            peer_ip="172.17.0.1",
        )
        info = submitter.extract_ip_info(req)

        assert info["ip_address"] == "203.0.113.10"
        assert info["ip_source"] == "cf-connecting-ip"
        assert info["peer_ip"] == "172.17.0.1"
        assert info["forwarded_for"] == "203.0.113.13, 10.0.0.1"

    def test_x_forwarded_for_prefers_first_public_ip(self):
        req = _make_request(
            headers={"x-forwarded-for": "10.0.0.5, 192.168.1.2, 8.8.8.8, 1.1.1.1"},
            peer_ip="127.0.0.1",
        )
        info = submitter.extract_ip_info(req)

        assert info["ip_address"] == "8.8.8.8"
        assert info["ip_source"] == "x-forwarded-for"
        assert info["is_local_ip"] is False

    def test_ip_hash_changes_with_salt(self, monkeypatch: pytest.MonkeyPatch):
        req = _make_request(peer_ip="8.8.4.4")
        unsalted = submitter.extract_ip_info(req)["ip_hash"]

        monkeypatch.setenv("IP_HASH_SALT", "secret-salt")
        salted = submitter.extract_ip_info(req)["ip_hash"]

        assert unsalted != salted
        assert len(salted) == 24


class TestParseUserAgent:
    def test_desktop_chrome_with_sec_ch_headers(self):
        ua = (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
        headers = Headers(
            {
                "sec-ch-ua": '"Brave";v="126", "Chromium";v="126"',
                "sec-ch-ua-platform": '"Windows"',
                "sec-ch-ua-mobile": "?0",
                "accept-language": "en-US,en;q=0.9,id;q=0.8",
                "origin": "http://localhost:3000",
                "referer": "http://localhost:3000/",
            }
        )
        parsed = submitter.parse_user_agent(ua, headers)

        assert parsed["browser_name"] == "Brave"
        assert parsed["browser_version"] == "126.0.0.0"
        assert parsed["os_name"] == "Windows"
        assert parsed["os_version"] == "10.0"
        assert parsed["device_type"] == "desktop"
        assert parsed["is_mobile"] is False
        assert parsed["is_bot"] is False
        assert parsed["accept_language"] == "en-US,en;q=0.9,id;q=0.8"

    def test_ios_mobile_safari(self):
        ua = (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
            "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
        )
        parsed = submitter.parse_user_agent(ua, Headers({}))

        assert parsed["browser_name"] == "Safari"
        assert parsed["browser_version"] == "17.4"
        assert parsed["os_name"] == "iOS"
        assert parsed["os_version"] == "17.4"
        assert parsed["device_type"] == "mobile"
        assert parsed["is_mobile"] is True
        assert parsed["is_bot"] is False

    def test_android_tablet_detection(self):
        ua = (
            "Mozilla/5.0 (Linux; Android 13; SM-X700) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        )
        parsed = submitter.parse_user_agent(ua, Headers({}))

        assert parsed["os_name"] == "Android"
        assert parsed["device_type"] == "tablet"
        assert parsed["is_mobile"] is False

    def test_bot_and_headless_detection(self):
        parsed = submitter.parse_user_agent("curl/8.5.0", Headers({}))
        assert parsed["browser_name"] == "curl"
        assert parsed["is_bot"] is True
        assert parsed["device_type"] == "bot"


class TestResolveGeolocation:
    def test_local_ip_short_circuits(self):
        geo = asyncio.run(submitter.resolve_geolocation("127.0.0.1", Headers({})))
        assert geo["source"] == "local"
        assert geo["country_code"] == "LOCAL"

    def test_cloudflare_geo_headers_used_without_http_call(self, monkeypatch: pytest.MonkeyPatch):
        def _fail_if_called(_ip: str):
            raise AssertionError("External geo API should not be called when CF headers exist")

        monkeypatch.setattr(submitter, "_fetch_ip_api_sync", _fail_if_called)

        headers = Headers(
            {
                "cf-ipcountry": "id",
                "cf-region": "East Kalimantan",
                "cf-ipcity": "Balikpapan",
                "cf-timezone": "Asia/Makassar",
                "cf-asn": "AS7713",
                "cf-ray": "abc123-SIN",
            }
        )
        geo = asyncio.run(submitter.resolve_geolocation("8.8.8.8", headers))

        assert geo["source"] == "cloudflare"
        assert geo["country_code"] == "ID"
        assert geo["city"] == "Balikpapan"
        assert geo["region"] == "East Kalimantan"
        assert geo["timezone"] == "Asia/Makassar"
        assert geo["asn"] == "AS7713"

    def test_ip_api_fallback_caches_results(self, monkeypatch: pytest.MonkeyPatch):
        calls = {"count": 0}

        def _fake_fetch(ip: str):
            calls["count"] += 1
            return {
                "source": "ip-api",
                "country_code": "ID",
                "country": "Indonesia",
                "region": "East Kalimantan",
                "city": "Balikpapan",
                "timezone": "Asia/Makassar",
                "isp": "Telkom Indonesia",
                "asn": "AS7713",
                "is_proxy": False,
                "is_hosting": False,
            }

        monkeypatch.setattr(submitter, "_fetch_ip_api_sync", _fake_fetch)

        first = asyncio.run(submitter.resolve_geolocation("8.8.8.8", Headers({})))
        second = asyncio.run(submitter.resolve_geolocation("8.8.8.8", Headers({})))

        assert calls["count"] == 1
        assert first["source"] == "ip-api"
        assert first["country_code"] == "ID"
        assert second == first

    def test_ip_api_error_degrades_gracefully(self, monkeypatch: pytest.MonkeyPatch):
        def _boom(_ip: str):
            raise RuntimeError("network timeout")

        monkeypatch.setattr(submitter, "_fetch_ip_api_sync", _boom)

        geo = asyncio.run(submitter.resolve_geolocation("1.1.1.1", Headers({})))
        assert geo == {"source": "unavailable"}


class TestParseClientMetadata:
    def test_valid_payload_sanitization(self):
        payload = json.dumps(
            {
                "visitor_id": "vis-123",
                "session_id": "ses-456",
                "fingerprint_hash": "fp-789",
                "input_source": "sample",
                "sample_id": "ambulance-1",
                "page_url": "http://localhost:3000/?utm_source=demo",
                "referrer": "https://github.com/",
                "utm_source": "demo",
                "utm_medium": "web",
                "utm_campaign": "launch",
                "timezone": "Asia/Makassar",
                "language": "en-US",
                "languages": ["en-US", "id-ID"],
                "platform": "Linux",
                "screen_width": 1920,
                "screen_height": 1080,
                "viewport_width": 1280,
                "viewport_height": 720,
                "device_pixel_ratio": 1.5,
                "hardware_concurrency": 8,
                "device_memory_gb": 8,
                "max_touch_points": 0,
                "network_type": "4g",
                "color_scheme": "dark",
                "webgl_renderer": "ANGLE (Intel)",
            }
        )

        parsed = submitter.parse_client_metadata(payload)
        assert parsed["visitor_id"] == "vis-123"
        assert parsed["input_source"] == "sample"
        assert parsed["sample_id"] == "ambulance-1"
        assert parsed["screen_width"] == 1920
        assert parsed["color_scheme"] == "dark"
        assert parsed["client_languages"] == ["en-US", "id-ID"]

    def test_rejects_malformed_oversized_and_invalid_values(self):
        assert submitter.parse_client_metadata(None) == {}
        assert submitter.parse_client_metadata("{not-json") == {}
        assert submitter.parse_client_metadata("[]") == {}
        assert submitter.parse_client_metadata("x" * (submitter.MAX_CLIENT_METADATA_BYTES + 10)) == {}

        weird = json.dumps(
            {
                "input_source": "unknown-source",
                "color_scheme": "neon",
                "screen_width": -50,
                "screen_height": True,
                "device_pixel_ratio": 9999,
            }
        )
        parsed = submitter.parse_client_metadata(weird)
        assert parsed["input_source"] is None
        assert parsed["color_scheme"] is None
        assert parsed["screen_width"] is None
        assert parsed["screen_height"] is None
        assert parsed["device_pixel_ratio"] is None
