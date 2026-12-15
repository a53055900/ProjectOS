#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
VERSION=${1:-$(date -u +%Y%m%d%H%M%S)}
[[ "$VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || exit 2
OUT="$ROOT/release/$VERSION"
[[ ! -e "$OUT" ]] || { echo 'Release exists' >&2; exit 2; }
mkdir -p "$OUT/frontend" "$OUT/server"
npm ci --no-audit --no-fund
npm run build
(cd server && npm ci --no-audit --no-fund && npx esbuild src/index.ts --bundle --platform=node --target=node22 --format=cjs --packages=external --outfile="$OUT/server/index.cjs")
cp -a dist/. "$OUT/frontend/"
cp server/package.json server/package-lock.json "$OUT/server/"
(cd "$OUT/server" && npm ci --omit=dev --no-audit --no-fund)
printf '%s\n' "$VERSION" > "$OUT/RELEASE_VERSION"
(cd "$OUT" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
echo "Built release at $OUT"
