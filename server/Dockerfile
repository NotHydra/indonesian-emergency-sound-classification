FROM python:3.10-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt


FROM python:3.10-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH="/app/src" \
    PORT=3001 \
    TF_CPP_MIN_LOG_LEVEL=2

WORKDIR /app

# Runtime audio dependencies (ffmpeg for pydub conversions, libsndfile1 for librosa/soundfile)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 1000 appuser \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin appuser

COPY --from=builder /opt/venv /opt/venv
COPY --chown=appuser:appuser src ./src

RUN mkdir -p /app/data && chown -R appuser:appuser /app/data

# Optional build-time model download for self-contained production images
ARG SERVER_MODEL_URL=""
RUN if [ -n "$SERVER_MODEL_URL" ]; then \
        python -c "import os, requests; r = requests.get(os.environ['SERVER_MODEL_URL'], stream=True, timeout=120); r.raise_for_status(); open('/app/model.h5', 'wb').writelines(r.iter_content(1024 * 1024))" \
        && test -s /app/model.h5 \
        && chown appuser:appuser /app/model.h5; \
    else \
        echo "SERVER_MODEL_URL not provided; mount model.h5 at /app/model.h5 or set MODEL_PATH at runtime"; \
    fi

EXPOSE 3001


FROM base AS development

USER appuser

CMD ["sh", "-c", "exec uvicorn main:app --app-dir src --host 0.0.0.0 --port ${PORT:-3001} --reload"]


FROM base AS production

LABEL org.opencontainers.image.source="https://github.com/NotHydra/indonesian-emergency-sound-classification" \
      org.opencontainers.image.description="FastAPI + TensorFlow/Keras CNN API server for Indonesian emergency sound classification"

USER appuser

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os, urllib.request; req = urllib.request.Request(f'http://127.0.0.1:{os.getenv(\"PORT\", \"3001\")}/api/health', headers={'X-API-Key': os.getenv('API_KEY', '')}); urllib.request.urlopen(req, timeout=3)" || exit 1

CMD ["sh", "-c", "exec uvicorn main:app --app-dir src --host 0.0.0.0 --port ${PORT:-3001} --workers ${UVICORN_WORKERS:-1} --proxy-headers --forwarded-allow-ips='*'"]
