#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SERVER_ROOT=${PROJECTOS_SMOKE_SERVER_ROOT:-"$ROOT/server"}
SERVER_ENTRY=${PROJECTOS_SMOKE_SERVER_ENTRY:-"$SERVER_ROOT/dist/index.cjs"}
PORT=${PROJECTOS_SMOKE_PORT:-18183}
DATA_DIR=$(mktemp -d)
LOG_FILE=$(mktemp)
PID=
cleanup() {
  if [[ -n "$PID" ]]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  rm -rf -- "$DATA_DIR"
  rm -f -- "$LOG_FILE"
}
trap cleanup EXIT
(cd "$SERVER_ROOT" && PROJECTOS_HOST=127.0.0.1 PROJECTOS_PORT="$PORT" PROJECTOS_DATA_DIR="$DATA_DIR" NODE_ENV=production node "$SERVER_ENTRY") >"$LOG_FILE" 2>&1 &
PID=$!
BASE="http://127.0.0.1:$PORT"
for _ in $(seq 1 30); do
  if curl -fsS "$BASE/health" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$PID" 2>/dev/null; then cat "$LOG_FILE" >&2; exit 1; fi
  sleep 1
done
curl -fsS "$BASE/health" | rg -q 'status.*ok'
if command -v ss >/dev/null 2>&1; then
  ss -ltn | rg -q "127\.0\.0\.1:$PORT([[:space:]]|$)"
  ! ss -ltn | rg -q "0\.0\.0\.0:$PORT([[:space:]]|$)|\[::\]:$PORT([[:space:]]|$)"
fi
STATUS=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v1/workspaces")
[[ "$STATUS" == 401 ]] || { cat "$LOG_FILE" >&2; echo "Expected anonymous API to return 401, got $STATUS" >&2; exit 1; }
echo "Server smoke checks passed on 127.0.0.1:$PORT"
