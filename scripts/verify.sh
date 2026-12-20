#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

RUN_MODEL_TESTS=1
RUN_BUILD=0
RUN_LIVE_SMOKE=0

usage() {
    cat <<'EOF'
Usage: ./scripts/verify.sh [options]

Runs sequential, memory-safe verification across backend and frontend.

Options:
  --no-model    Skip pytest tests marked @pytest.mark.model (fast CI mode)
  --build       Also run Next.js production build (website/npm run build)
  --live        Also run live end-to-end smoke checks against running servers
  --all         Run everything (backend, frontend, production build, live smoke)
  -h, --help    Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --no-model) RUN_MODEL_TESTS=0 ;;
        --build) RUN_BUILD=1 ;;
        --live) RUN_LIVE_SMOKE=1 ;;
        --all)
            RUN_MODEL_TESTS=1
            RUN_BUILD=1
            RUN_LIVE_SMOKE=1
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
    shift
done

echo "==> [1/2] Backend verification (pytest)"
PYTEST_BIN="${ROOT_DIR}/server/.venv/bin/pytest"
if [[ ! -x "$PYTEST_BIN" ]]; then
    PYTEST_BIN="$(command -v pytest || true)"
fi
if [[ -z "$PYTEST_BIN" ]]; then
    echo "Error: pytest not found. Install server/requirements-dev.txt into server/.venv." >&2
    exit 1
fi

PYTEST_ARGS=(-v)
if [[ "$RUN_MODEL_TESTS" -eq 0 ]] || [[ ! -f "${ROOT_DIR}/server/model.h5" ]]; then
    PYTEST_ARGS+=(-m "not model")
    echo "    (Running fast backend suite without model.h5 inference tests)"
else
    echo "    (Running full backend suite including real model.h5 inference tests)"
fi

(cd "${ROOT_DIR}/server" && "$PYTEST_BIN" "${PYTEST_ARGS[@]}")

echo ""
echo "==> [2/2] Frontend verification (typecheck, lint, format:check, vitest)"
(cd "${ROOT_DIR}/website" && npm run verify)

if [[ "$RUN_BUILD" -eq 1 ]]; then
    echo ""
    echo "==> [Optional] Frontend production build (npm run build)"
    (cd "${ROOT_DIR}/website" && npm run build)
fi

if [[ "$RUN_LIVE_SMOKE" -eq 1 ]]; then
    echo ""
    echo "==> [Optional] Live full-stack E2E smoke test"
    python3 "${ROOT_DIR}/scripts/smoke_e2e.py"
fi

echo ""
echo "All verification checks passed."
