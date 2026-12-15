#!/usr/bin/env bash
# 发布前检查：线上前端产物是否仍与归档清单一致。
# 一致 -> 线上跑的就是清单登记的那一版（当前为 r76 / 5bb7657，与仓库 main 同源）。
# 不一致 -> 线上被其他构建覆盖或已发新版：先确认来源，再决定是同步清单还是回滚。
set -euo pipefail
cd "$(dirname "$0")/.."
MANIFEST="deploy/live-frontend-manifest.json"
RUN_TOOL="${RUN_TOOL:-/home/user/agent-scratch/sh/sshrun.py}"
VER=$(python3 -c "import json;d=json.load(open('$MANIFEST'));print(d.get('version','?'))")
WANT=$(python3 -c "import json;print(json.load(open('$MANIFEST'))['indexHtmlSha256'])")
GOT=$(python3 "$RUN_TOOL" "sha256sum /opt/projectos/frontend/index.html | cut -d' ' -f1" | tr -d '\r\n ')
echo "manifest: $WANT"
echo "live    : $GOT"
if [ "$WANT" = "$GOT" ]; then
  echo "OK：线上产物与清单一致（$VER，源码已入库）"
else
  echo "DRIFT：线上前端已与清单不一致，先确认来源再发布" >&2
  exit 1
fi
