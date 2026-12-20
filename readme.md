## Disclaimer: The CNN Model Is Not Included In The Public Repository

## Tech Stack

![Keras](https://img.shields.io/badge/Keras-%23D00000.svg?style=for-the-badge&logo=Keras&logoColor=white)
![Bulma](https://img.shields.io/badge/bulma-00D0B1?style=for-the-badge&logo=bulma&logoColor=white)
![SASS](https://img.shields.io/badge/SASS-hotpink.svg?style=for-the-badge&logo=SASS&logoColor=white)
![Next JS](https://img.shields.io/badge/Next-black?style=for-the-badge&logo=next.js&logoColor=white)
![Fast API](https://img.shields.io/badge/FastAPI-005571?style=for-the-badge&logo=fastapi)
![Docker](https://img.shields.io/badge/docker-%230db7ed.svg?style=for-the-badge&logo=docker&logoColor=white)
![NPM](https://img.shields.io/badge/NPM-%23CB3837.svg?style=for-the-badge&logo=npm&logoColor=white)
![NodeJS](https://img.shields.io/badge/node.js-6DA55F?style=for-the-badge&logo=node.js&logoColor=white)

![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/python-3670A0?style=for-the-badge&logo=python&logoColor=ffdd54)

## Project Setup

### 1. Setting Up The Environment Variables

```bash
$ cp .env.example .env
```

### 2. Running The Project

```bash
# Development
$ docker compose --profile development up --build

# or

$ docker compose --profile development up
```

```bash
# Production using prebuilt GHCR images (recommended for VPS — no build on server)
$ docker compose -f docker-compose.production.yaml pull
$ docker compose -f docker-compose.production.yaml up -d --no-build

# Or build locally from source
$ docker compose -f docker-compose.production.yaml up -d --build

# Or via profiles in docker-compose.yaml
$ docker compose --profile production up -d --build
```

> **Production Model, GHCR & Data Notes:**
> - **Prebuilt Images (GHCR):** Published automatically on `master`/`main` pushes and `v*.*.*` tags via `.github/workflows/publish-ghcr.yml`:
>   - `ghcr.io/nothydra/indonesian-emergency-sound-classification-server:latest`
>   - `ghcr.io/nothydra/indonesian-emergency-sound-classification-website:latest`
>   - Pin a release or commit SHA via `IMAGE_TAG=v1.0.0` or `IMAGE_TAG=sha-<shortsha>` in `.env`.
>   - Configure the GitHub Repository Variable `NEXT_PUBLIC_CLASSIFICATION_URL` (Settings → Secrets and variables → Actions → Variables) so the GHCR website image bakes in your production API URL.
> - **CNN Model (`model.h5`):** GHCR images do not bundle the private CNN model. On your VPS, uncomment `./server/model.h5:/app/model.h5:ro` in `docker-compose.production.yaml` (or set `SERVER_MODEL_URL` in `.env` when building locally from source).
> - **Persistent History:** Submission history (`history.db`) is persisted across container rebuilds in the `server_data` Docker volume (`/app/data`).
> - **CORS:** Set `CORS_ORIGINS` (comma-separated) in `.env` if deploying under a custom frontend domain.

## Testing & Verification

### 1. Run Full Verification Suite

```bash
# Run backend pytest (auto-includes real model.h5 inference tests when present)
# + frontend typecheck, ESLint, Prettier check, and Vitest unit/component tests
$ ./scripts/verify.sh

# Fast CI mode (skip model.h5 tests)
$ ./scripts/verify.sh --no-model

# Include Next.js production build and live full-stack smoke test
$ ./scripts/verify.sh --build --live
```

### 2. Run Individual Suites

```bash
# Backend (install dev deps once into server/.venv)
$ uv pip install --python server/.venv/bin/python -r server/requirements-dev.txt
$ cd server && .venv/bin/pytest -v

# Frontend
$ cd website && npm run verify   # typecheck + lint + format:check + vitest
$ cd website && npm test         # vitest only

# Live smoke verification against running API (:3001) and Website (:3000)
$ python3 scripts/smoke_e2e.py
```
