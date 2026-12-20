"""Submitter metadata extraction, User-Agent parsing, and IP geolocation utilities."""

import asyncio
import hashlib
import ipaddress
import json
import os
import re
import threading
import time
from typing import Any, Dict, Optional, Tuple

import requests
from fastapi import Request

from utilities.logger import Logger

MAX_CLIENT_METADATA_BYTES = 16 * 1024
GEO_CACHE_TTL_SECONDS = 12 * 60 * 60
GEO_CACHE_MAX_ENTRIES = 1024
GEO_API_TIMEOUT_SECONDS = 1.5

_geo_cache_lock = threading.Lock()
_geo_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}


def _clean_str(value: Any, max_len: int = 256) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:max_len]


def _clean_int(value: Any, min_val: int = 0, max_val: int = 100000) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = int(value)
        if min_val <= num <= max_val:
            return num
    except (ValueError, TypeError):
        return None
    return None


def _clean_float(value: Any, min_val: float = 0.0, max_val: float = 1000.0) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
        if min_val <= num <= max_val:
            return round(num, 3)
    except (ValueError, TypeError):
        return None
    return None


def _is_global_ip(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str)
        return addr.is_global
    except ValueError:
        return False


def _hash_ip(ip_address: str) -> str:
    salt = os.getenv("IP_HASH_SALT", "")
    payload = f"{salt}:{ip_address}" if salt else ip_address
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def extract_ip_info(request: Request) -> Dict[str, Any]:
    """Extract real client IP across Cloudflare, Traefik/Nginx, and direct connections."""
    headers = request.headers
    peer_ip = request.client.host if request.client else "unknown"
    forwarded_for = _clean_str(headers.get("x-forwarded-for"), max_len=512)

    ip_address = peer_ip
    ip_source = "direct"

    cf_ip = _clean_str(headers.get("cf-connecting-ip"), max_len=64)
    true_client_ip = _clean_str(headers.get("true-client-ip"), max_len=64)
    real_ip = _clean_str(headers.get("x-real-ip"), max_len=64)

    if cf_ip:
        ip_address = cf_ip
        ip_source = "cf-connecting-ip"
    elif true_client_ip:
        ip_address = true_client_ip
        ip_source = "true-client-ip"
    elif real_ip:
        ip_address = real_ip
        ip_source = "x-real-ip"
    elif forwarded_for:
        candidates = [part.strip() for part in forwarded_for.split(",") if part.strip()]
        if candidates:
            # Prefer first public IP in chain, otherwise leftmost entry
            public_candidate = next((c for c in candidates if _is_global_ip(c)), candidates[0])
            ip_address = public_candidate
            ip_source = "x-forwarded-for"

    is_local = not _is_global_ip(ip_address)
    return {
        "ip_address": ip_address,
        "ip_hash": _hash_ip(ip_address),
        "ip_source": ip_source,
        "peer_ip": peer_ip,
        "forwarded_for": forwarded_for,
        "is_local_ip": is_local,
    }


def parse_user_agent(user_agent: str, headers: Any) -> Dict[str, Any]:
    """Parse browser, OS, and device category from User-Agent and Sec-CH-UA headers."""
    ua = user_agent or ""
    ua_lower = ua.lower()

    sec_ch_ua = _clean_str(headers.get("sec-ch-ua"), max_len=256)
    sec_ch_platform = _clean_str(headers.get("sec-ch-ua-platform"), max_len=64)
    sec_ch_mobile = _clean_str(headers.get("sec-ch-ua-mobile"), max_len=16)

    if sec_ch_platform:
        sec_ch_platform = sec_ch_platform.strip('"')

    # Bot detection
    bot_markers = ("bot", "crawler", "spider", "slurp", "curl/", "wget/", "python-requests", "httpx", "postman", "headlesschrome")
    is_bot = any(marker in ua_lower for marker in bot_markers)

    # Browser detection (order matters)
    browser_patterns = [
        ("HeadlessChrome", r"HeadlessChrome/([\d.]+)"),
        ("Edge", r"Edg(?:A|iOS)?/([\d.]+)"),
        ("Opera", r"(?:OPR|Opera)/([\d.]+)"),
        ("Samsung Internet", r"SamsungBrowser/([\d.]+)"),
        ("Firefox", r"(?:Firefox|FxiOS)/([\d.]+)"),
        ("Chrome", r"(?:Chrome|CriOS)/([\d.]+)"),
        ("Safari", r"Version/([\d.]+).*Safari"),
        ("curl", r"curl/([\d.]+)"),
        ("Python Requests", r"python-requests/([\d.]+)"),
    ]
    browser_name = "Unknown"
    browser_version = None
    for name, pattern in browser_patterns:
        match = re.search(pattern, ua, re.IGNORECASE)
        if match:
            browser_name = name
            browser_version = match.group(1)
            break

    # Refine Brave if exposed in Sec-CH-UA
    if sec_ch_ua and "Brave" in sec_ch_ua:
        browser_name = "Brave"

    # OS detection
    os_name = "Unknown"
    os_version = None
    os_patterns = [
        ("iOS", r"(?:iPhone|iPad|iPod).*OS ([\d_]+)"),
        ("Android", r"Android ([\d.]+)"),
        ("Windows", r"Windows NT ([\d.]+)"),
        ("macOS", r"Mac OS X ([\d_]+)"),
        ("ChromeOS", r"CrOS [^\s]+ ([\d.]+)"),
        ("Linux", r"Linux"),
    ]
    for name, pattern in os_patterns:
        match = re.search(pattern, ua, re.IGNORECASE)
        if match:
            os_name = name
            if match.lastindex:
                os_version = match.group(1).replace("_", ".")
            break

    if os_name == "Unknown" and sec_ch_platform:
        os_name = sec_ch_platform

    # Device type detection
    is_tablet = any(k in ua_lower for k in ("ipad", "tablet", "playbook", "silk")) or (
        "android" in ua_lower and "mobile" not in ua_lower
    )
    is_mobile = (
        sec_ch_mobile == "?1"
        or any(k in ua_lower for k in ("iphone", "ipod", "mobile", "windows phone", "blackberry"))
    ) and not is_tablet

    if is_bot:
        device_type = "bot"
    elif is_tablet:
        device_type = "tablet"
    elif is_mobile:
        device_type = "mobile"
    elif os_name in ("Windows", "macOS", "Linux", "ChromeOS"):
        device_type = "desktop"
    else:
        device_type = "unknown"

    return {
        "user_agent": _clean_str(ua, max_len=512) or "unknown",
        "browser_name": browser_name,
        "browser_version": browser_version,
        "os_name": os_name,
        "os_version": os_version,
        "device_type": device_type,
        "is_mobile": is_mobile,
        "is_bot": is_bot,
        "sec_ch_ua": sec_ch_ua,
        "sec_ch_platform": sec_ch_platform,
        "sec_ch_mobile": sec_ch_mobile,
        "accept_language": _clean_str(headers.get("accept-language"), max_len=256),
        "http_origin": _clean_str(headers.get("origin"), max_len=256),
        "http_referer": _clean_str(headers.get("referer"), max_len=512),
    }


def _fetch_ip_api_sync(ip_address: str) -> Dict[str, Any]:
    """Fetch geolocation from ip-api.com with a strict short timeout."""
    url = (
        f"http://ip-api.com/json/{ip_address}"
        "?fields=status,country,countryCode,regionName,city,timezone,isp,org,as,proxy,hosting"
    )
    resp = requests.get(url, timeout=GEO_API_TIMEOUT_SECONDS)
    resp.raise_for_status()
    data = resp.json()
    if data.get("status") != "success":
        return {"source": "unavailable"}

    return {
        "source": "ip-api",
        "country_code": _clean_str(data.get("countryCode"), max_len=16),
        "country": _clean_str(data.get("country"), max_len=128),
        "region": _clean_str(data.get("regionName"), max_len=128),
        "city": _clean_str(data.get("city"), max_len=128),
        "timezone": _clean_str(data.get("timezone"), max_len=64),
        "isp": _clean_str(data.get("isp") or data.get("org"), max_len=128),
        "asn": _clean_str(data.get("as"), max_len=128),
        "is_proxy": bool(data.get("proxy", False)),
        "is_hosting": bool(data.get("hosting", False)),
    }


async def resolve_geolocation(ip_address: str, headers: Any) -> Dict[str, Any]:
    """Resolve geolocation via Cloudflare headers first, then cached async IP geo fallback."""
    if not _is_global_ip(ip_address):
        return {
            "source": "local",
            "country_code": "LOCAL",
            "country": "Local / Private Network",
            "region": None,
            "city": None,
            "timezone": None,
            "isp": None,
            "asn": None,
            "is_proxy": False,
            "is_hosting": False,
        }

    # 1. Cloudflare geo headers (zero latency)
    cf_country = _clean_str(headers.get("cf-ipcountry"), max_len=16)
    if cf_country and cf_country.upper() not in ("XX", "T1"):
        return {
            "source": "cloudflare",
            "country_code": cf_country.upper(),
            "country": None,
            "region": _clean_str(headers.get("cf-region"), max_len=128),
            "city": _clean_str(headers.get("cf-ipcity"), max_len=128),
            "timezone": _clean_str(headers.get("cf-timezone"), max_len=64),
            "isp": None,
            "asn": _clean_str(headers.get("cf-asn"), max_len=64),
            "cf_ray": _clean_str(headers.get("cf-ray"), max_len=64),
            "is_proxy": False,
            "is_hosting": False,
        }

    # 2. In-memory TTL cache lookup
    now = time.time()
    with _geo_cache_lock:
        cached = _geo_cache.get(ip_address)
        if cached and (now - cached[0]) < GEO_CACHE_TTL_SECONDS:
            return dict(cached[1])

    # 3. Lightweight async fallback (non-blocking, bounded 1.5s timeout)
    try:
        result = await asyncio.to_thread(_fetch_ip_api_sync, ip_address)
    except Exception as exc:
        Logger.debug(f"[Submitter] Geo fallback skipped for {ip_address}: {exc}")
        result = {"source": "unavailable"}

    with _geo_cache_lock:
        if len(_geo_cache) >= GEO_CACHE_MAX_ENTRIES:
            # Evict oldest entry
            oldest_key = min(_geo_cache.items(), key=lambda item: item[1][0])[0]
            _geo_cache.pop(oldest_key, None)
        _geo_cache[ip_address] = (now, result)

    return dict(result)


def parse_client_metadata(raw_metadata: Optional[str]) -> Dict[str, Any]:
    """Safely parse and sanitize optional client-supplied telemetry JSON."""
    if not raw_metadata:
        return {}

    if len(raw_metadata.encode("utf-8", errors="ignore")) > MAX_CLIENT_METADATA_BYTES:
        Logger.debug("[Submitter] Ignoring oversized client metadata payload")
        return {}

    try:
        parsed = json.loads(raw_metadata)
        if not isinstance(parsed, dict):
            return {}
    except json.JSONDecodeError:
        Logger.debug("[Submitter] Ignoring malformed client metadata JSON")
        return {}

    allowed_sources = {"upload", "sample", "record"}
    raw_source = _clean_str(parsed.get("input_source"), max_len=32)
    input_source = raw_source if raw_source in allowed_sources else None

    raw_color = _clean_str(parsed.get("color_scheme"), max_len=16)
    color_scheme = raw_color if raw_color in ("dark", "light") else None

    raw_langs = parsed.get("languages")
    languages = None
    if isinstance(raw_langs, list):
        languages = [_clean_str(item, max_len=32) for item in raw_langs[:8] if _clean_str(item, max_len=32)]

    return {
        "visitor_id": _clean_str(parsed.get("visitor_id"), max_len=64),
        "session_id": _clean_str(parsed.get("session_id"), max_len=64),
        "fingerprint_hash": _clean_str(parsed.get("fingerprint_hash"), max_len=64),
        "input_source": input_source,
        "sample_id": _clean_str(parsed.get("sample_id"), max_len=64),
        "page_url": _clean_str(parsed.get("page_url"), max_len=512),
        "client_referrer": _clean_str(parsed.get("referrer"), max_len=512),
        "utm_source": _clean_str(parsed.get("utm_source"), max_len=128),
        "utm_medium": _clean_str(parsed.get("utm_medium"), max_len=128),
        "utm_campaign": _clean_str(parsed.get("utm_campaign"), max_len=128),
        "client_timezone": _clean_str(parsed.get("timezone"), max_len=64),
        "client_language": _clean_str(parsed.get("language"), max_len=32),
        "client_languages": languages,
        "client_platform": _clean_str(parsed.get("platform"), max_len=64),
        "screen_width": _clean_int(parsed.get("screen_width"), 0, 20000),
        "screen_height": _clean_int(parsed.get("screen_height"), 0, 20000),
        "viewport_width": _clean_int(parsed.get("viewport_width"), 0, 20000),
        "viewport_height": _clean_int(parsed.get("viewport_height"), 0, 20000),
        "device_pixel_ratio": _clean_float(parsed.get("device_pixel_ratio"), 0.1, 10.0),
        "hardware_concurrency": _clean_int(parsed.get("hardware_concurrency"), 0, 512),
        "device_memory_gb": _clean_float(parsed.get("device_memory_gb"), 0.0, 512.0),
        "max_touch_points": _clean_int(parsed.get("max_touch_points"), 0, 64),
        "network_type": _clean_str(parsed.get("network_type"), max_len=32),
        "color_scheme": color_scheme,
        "webgl_renderer": _clean_str(parsed.get("webgl_renderer"), max_len=160),
    }


async def collect_submitter_context(request: Request, raw_client_metadata: Optional[str] = None) -> Dict[str, Any]:
    """Assemble full server-side + client-side submitter context for a request."""
    ip_info = extract_ip_info(request)
    ua_info = parse_user_agent(request.headers.get("user-agent", "unknown"), request.headers)
    geo_info = await resolve_geolocation(ip_info["ip_address"], request.headers)
    client_meta = parse_client_metadata(raw_client_metadata)

    return {
        "ip": ip_info,
        "ua": ua_info,
        "geo": geo_info,
        "client": client_meta,
    }
