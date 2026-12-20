"""Constant-time X-API-Key authentication dependency for FastAPI endpoints."""

import hmac
import os

from fastapi import HTTPException, Request


def get_configured_api_key() -> str:
    """Return the configured server API key from environment variables."""
    return os.getenv("API_KEY", "").strip()


async def verify_api_key(request: Request) -> None:
    """Enforce fail-closed X-API-Key authentication on all protected routes."""
    expected_key = get_configured_api_key()
    if not expected_key:
        raise HTTPException(
            status_code=503,
            detail="Server API key is not configured",
        )

    provided_key = (request.headers.get("x-api-key") or "").strip()
    if not provided_key or not hmac.compare_digest(provided_key, expected_key):
        raise HTTPException(
            status_code=401,
            detail="Invalid or missing API key",
        )
