#!/usr/bin/env python3
"""Live end-to-end smoke verification against running API & Web servers.

Uses only the Python standard library so it can run anywhere (local dev, Docker, CI, or staging).
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Dict, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]
SAMPLES_DIR = REPO_ROOT / "web" / "public" / "samples"

SAMPLE_FILES = [
    ("ambulance-siren-1.wav", "ambulance-1", True),
    ("ambulance-siren-2.wav", "ambulance-2", True),
    ("traffic-noise-1.wav", "traffic-1", False),
    ("traffic-noise-2.wav", "traffic-2", False),
]


def http_get(
    url: str,
    timeout: float = 10.0,
    extra_headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, bytes, Dict[str, str]]:
    headers = {"User-Agent": "iesc-smoke-e2e/1.0"}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, method="GET", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(), dict(resp.headers.items())
    except urllib.error.HTTPError as err:
        return err.code, err.read(), dict(err.headers.items())


def http_post_multipart(
    url: str,
    file_field: Tuple[str, bytes, str],
    form_fields: Optional[Dict[str, str]] = None,
    timeout: float = 30.0,
    extra_headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, bytes]:
    boundary = f"----IESCSmokeBoundary{uuid.uuid4().hex}"
    body = bytearray()

    for key, value in (form_fields or {}).items():
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode())
        body.extend(value.encode("utf-8"))
        body.extend(b"\r\n")

    filename, content, content_type = file_field
    body.extend(f"--{boundary}\r\n".encode())
    body.extend(
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'.encode()
    )
    body.extend(f"Content-Type: {content_type}\r\n\r\n".encode())
    body.extend(content)
    body.extend(b"\r\n")
    body.extend(f"--{boundary}--\r\n".encode())

    headers = {
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "User-Agent": "iesc-smoke-e2e/1.0",
    }
    if extra_headers:
        headers.update(extra_headers)

    req = urllib.request.Request(
        url,
        data=bytes(body),
        method="POST",
        headers=headers,
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def main() -> int:
    parser = argparse.ArgumentParser(description="Run live smoke E2E checks against API + Web.")
    parser.add_argument(
        "--api-url",
        default=os.getenv("SMOKE_API_URL", "http://localhost:3001/api").rstrip("/"),
        help="Backend API base URL (default: http://localhost:3001/api)",
    )
    parser.add_argument(
        "--web-url",
        default=os.getenv("SMOKE_WEB_URL", "http://localhost:3000").rstrip("/"),
        help="Frontend web base URL (default: http://localhost:3000)",
    )
    parser.add_argument(
        "--api-key",
        default=os.getenv("API_KEY", ""),
        help="X-API-Key header value for direct API server checks (default: API_KEY env var)",
    )
    parser.add_argument(
        "--skip-classify",
        action="store_true",
        help="Skip live /classify/ inference checks",
    )
    args = parser.parse_args()
    api_headers = {"X-API-Key": args.api_key} if args.api_key else {}

    failures = []

    def check(label: str, ok: bool, detail: str = "") -> None:
        prefix = "PASS" if ok else "FAIL"
        suffix = f" ({detail})" if detail else ""
        print(f"  [{prefix}] {label}{suffix}")
        if not ok:
            failures.append(f"{label}{suffix}")

    print(f"Running live smoke E2E verification\n  API: {args.api_url}\n  WEB: {args.web_url}\n")

    # 1. API auth, root & health
    if args.api_key:
        try:
            status, _, _ = http_get(f"{args.api_url}/health")
            check("GET /api/health rejects missing X-API-Key", status == 401, f"HTTP {status}")
        except Exception as exc:
            check("GET /api/health rejects missing X-API-Key", False, str(exc))

    try:
        status, body, _ = http_get(f"{args.api_url}/", extra_headers=api_headers)
        check("GET /api/", status == 200 and b"ambulance.irswanda.com" in body, f"HTTP {status}")
    except Exception as exc:
        check("GET /api/", False, str(exc))

    try:
        status, body, _ = http_get(f"{args.api_url}/health", extra_headers=api_headers)
        data = json.loads(body.decode("utf-8"))
        check(
            "GET /api/health",
            status == 200 and data.get("status") == "healthy",
            f"HTTP {status}, model_loaded={data.get('model', {}).get('is_loaded')}",
        )
    except Exception as exc:
        check("GET /api/health", False, str(exc))

    # 2. Web HTML & bundled sample audio assets
    try:
        status, body, _ = http_get(f"{args.web_url}/")
        html = body.decode("utf-8", errors="ignore")
        check(
            "GET / (web HTML)",
            status == 200 and "Indonesian Emergency Sound Classification" in html,
            f"HTTP {status}",
        )
    except Exception as exc:
        check("GET / (web HTML)", False, str(exc))

    for file_name, _, _ in SAMPLE_FILES:
        try:
            status, body, _ = http_get(f"{args.web_url}/samples/{file_name}")
            is_wav = len(body) > 44 and body[:4] == b"RIFF" and body[8:12] == b"WAVE"
            check(
                f"GET /samples/{file_name}",
                status == 200 and is_wav,
                f"HTTP {status}, {len(body)} bytes",
            )
        except Exception as exc:
            check(f"GET /samples/{file_name}", False, str(exc))

    # 3. Live classification & validation checks
    if not args.skip_classify:
        # Invalid file rejection
        try:
            status, body = http_post_multipart(
                f"{args.api_url}/classify/",
                file_field=("invalid.txt", b"not audio", "text/plain"),
                form_fields={"metadata": json.dumps({"input_source": "upload", "utm_source": "smoke_e2e"})},
                extra_headers=api_headers,
            )
            payload = json.loads(body.decode("utf-8"))
            check(
                "POST /api/classify/ rejects invalid extension",
                status == 400 and payload.get("success") is False,
                f"HTTP {status}",
            )
        except Exception as exc:
            check("POST /api/classify/ rejects invalid extension", False, str(exc))

        # Classify one ambulance sample + one traffic sample via direct API
        for file_name, sample_id, expected_is_ambulance in (SAMPLE_FILES[0], SAMPLE_FILES[2]):
            sample_path = SAMPLES_DIR / file_name
            try:
                status, body = http_post_multipart(
                    f"{args.api_url}/classify/",
                    file_field=(file_name, sample_path.read_bytes(), "audio/wav"),
                    form_fields={
                        "metadata": json.dumps(
                            {
                                "visitor_id": "smoke-e2e-runner",
                                "session_id": f"smoke-{uuid.uuid4().hex[:8]}",
                                "input_source": "sample",
                                "sample_id": sample_id,
                                "utm_source": "smoke_e2e",
                            }
                        )
                    },
                    extra_headers=api_headers,
                )
                payload = json.loads(body.decode("utf-8"))
                result = payload.get("data") or {}
                ok = (
                    status == 201
                    and payload.get("success") is True
                    and result.get("isAmbulance") is expected_is_ambulance
                    and float(result.get("confidence", 0)) >= 0.85
                )
                check(
                    f"POST /api/classify/ ({file_name})",
                    ok,
                    f"HTTP {status}, isAmbulance={result.get('isAmbulance')}, confidence={result.get('confidencePercent')}",
                )
            except Exception as exc:
                check(f"POST /api/classify/ ({file_name})", False, str(exc))

        # Classify via Next.js server-to-server BFF proxy (no client X-API-Key needed)
        try:
            bff_file, bff_sample_id, bff_expected = SAMPLE_FILES[0]
            status, body = http_post_multipart(
                f"{args.web_url}/api/classify",
                file_field=(bff_file, (SAMPLES_DIR / bff_file).read_bytes(), "audio/wav"),
                form_fields={
                    "metadata": json.dumps(
                        {
                            "visitor_id": "smoke-e2e-bff",
                            "session_id": f"smoke-{uuid.uuid4().hex[:8]}",
                            "input_source": "sample",
                            "sample_id": bff_sample_id,
                            "utm_source": "smoke_e2e_bff",
                        }
                    )
                },
            )
            payload = json.loads(body.decode("utf-8"))
            result = payload.get("data") or {}
            ok = (
                status == 201
                and payload.get("success") is True
                and result.get("isAmbulance") is bff_expected
                and float(result.get("confidence", 0)) >= 0.85
            )
            check(
                f"POST {args.web_url}/api/classify (Next.js BFF -> API)",
                ok,
                f"HTTP {status}, isAmbulance={result.get('isAmbulance')}, confidence={result.get('confidencePercent')}",
            )
        except Exception as exc:
            check(f"POST {args.web_url}/api/classify (Next.js BFF -> API)", False, str(exc))

    print()
    if failures:
        print(f"Smoke E2E verification FAILED ({len(failures)} check(s) failed).")
        return 1

    print("All live smoke E2E checks PASSED.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
