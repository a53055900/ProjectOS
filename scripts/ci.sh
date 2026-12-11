#!/usr/bin/env bash
# 本地 CI：与 .github/workflows/ubuntu-release.yml 保持同一套门禁
# 用法：bash scripts/ci.sh          只跑前端
#       bash scripts/ci.sh --full   连后端一起跑（需要 better-sqlite3 编译环境）
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> [1/5] 类型检查 (vue-tsc)"
npm run typecheck

echo "==> [2/5] 代码规范 (eslint，0 error 才通过)"
npx eslint . --max-warnings=9999 --quiet

echo "==> [3/5] 单元测试 (vitest)"
npx vitest run

echo "==> [4/5] 生产构建"
npx vite build

if [[ "${1:-}" == "--full" ]]; then
  echo "==> [5/5] 后端测试与构建"
  (cd server && npm test -- --run && npm run build)
else
  echo "==> [5/5] 跳过后端（加 --full 一起跑）"
fi

echo "✅ CI 全部通过"