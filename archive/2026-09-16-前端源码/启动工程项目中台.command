#!/bin/bash
# 工程项目中台 · 一键启动（双击本文件即可）
# 作用：自动拉起本地服务 + 打开浏览器跳转到系统界面

# 定位脚本所在目录（兼容中文路径 / 空格）
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

URL="http://127.0.0.1:4173/"

# ---- 1) 找 node（双击运行时终端 PATH 可能不含 node，逐个候选探测）----
NODE=""
for c in \
  "$HOME/.workbuddy/binaries/node/versions/22.22.2-2/bin/node" \
  "$(command -v node 2>/dev/null)" \
  "/usr/local/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/bin/node" ; do
  if [ -n "$c" ] && [ -x "$c" ]; then NODE="$c"; break; fi
done

if [ -z "$NODE" ]; then
  echo "❌ 未找到 node 运行环境"
  echo "   请确认已安装 Node.js，或把 node 路径加进 PATH 后重试。"
  read -n 1 -s -r -p "按任意键退出..."
  exit 1
fi

# ---- 2) 服务已在运行就直接跳转，否则拉起本地服务 ----
if curl -s -o /dev/null --max-time 1 "$URL" 2>/dev/null; then
  echo "✓ 服务已在运行，直接打开浏览器"
else
  echo "正在启动本地服务..."
  nohup "$NODE" scripts/serve.mjs 4173 >/tmp/工程项目中台.log 2>&1 &
  sleep 1
fi

# ---- 3) 打开浏览器跳转 ----
echo "➜ 打开界面：$URL"
open "$URL"

# 若 curl 不存在（极老系统），兜底直接 open
exit 0
