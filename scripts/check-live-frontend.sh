#!/usr/bin/env bash
# 发布前检查：线上前端产物是否仍与归档清单一致。
# 一致 -> 说明线上仍是 rc3 产物；若你正准备从仓库发版，请先确认这是否符合预期。
# 不一致 -> 线上已被其他构建覆盖，需要同步清单或确认来源。
set -euo pipefail
cd "$(dirname "$0")/.."
MANIFEST="deploy/live-frontend-manifest.json"
RUN_TOOL="${RUN_TOOL:-/home/user/agent-scratch/sh/sshrun.py}"
WANT=$(python3 -c "import json;print(json.load(open('$MANIFEST'))['indexHtmlSha256'])")
GOT=$(python3 "$RUN_TOOL" "sha256sum /opt/projectos/frontend/index.html | cut -d' ' -f1" | tr -d '\r\n ')
echo "manifest: $WANT"
echo "live    : $GOT"
if [ "$WANT" = "$GOT" ]; then
  echo "OK：线上仍是归档的 rc3 产物（源码未入库，发版前请注意）"
else
  echo "DRIFT：线上前端已与归档不一致，先确认来源再发布" >&2
  exit 1
fi
