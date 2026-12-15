#!/bin/bash
# 工程项目中台 · 本地桌面启动器 (macOS / Linux)
# 双击 .app 或执行本脚本即可：启动本地服务 + 用 Chrome 无边框窗口打开。
# 兼容两种位置：
#   A) 在 .app 内部  -> 使用 Contents/Resources/dist，并优先使用包内自带 node
#   B) 在项目根 scripts/ 下 -> 使用 ../dist，依赖系统 node

set -u

# ---- 定位目录 ----
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ "$SCRIPT_DIR" == *".app/Contents/MacOS"* ]]; then
  DIST_DIR="$SCRIPT_DIR/../Resources/dist"
  SERVER_DIR="$SCRIPT_DIR/../Resources"
  BUNDLED_NODE="$SCRIPT_DIR/node"
else
  DIST_DIR="$SCRIPT_DIR/../dist"
  SERVER_DIR="$SCRIPT_DIR"
  BUNDLED_NODE=""
fi
SERVER="$SERVER_DIR/serve.mjs"

# ---- 定位 node（优先包内自带，彻底摆脱系统 PATH 依赖）----
NODE=""
if [ -n "$BUNDLED_NODE" ] && [ -x "$BUNDLED_NODE" ]; then
  NODE="$BUNDLED_NODE"
elif command -v node >/dev/null 2>&1; then
  NODE=node
elif [ -x /usr/local/bin/node ]; then
  NODE=/usr/local/bin/node
elif [ -x /opt/homebrew/bin/node ]; then
  NODE=/opt/homebrew/bin/node
fi

if [ -z "$NODE" ]; then
  # 找不到 node：弹窗提示，避免静默退出
  osascript -e 'display dialog "未能找到 Node.js，工程项目中台无法启动。\n请安装 Node.js (https://nodejs.org) 后重试。" buttons {"确定"} default button "确定" with icon stop' 2>/dev/null
  echo "❌ 未找到 node"
  exit 1
fi

# ---- 选取端口（默认 4173，占用则递增）----
PORT=4173
while (command -v lsof >/dev/null 2>&1 && lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1); do
  PORT=$((PORT + 1))
done

URL="http://127.0.0.1:$PORT/"

# ---- 启动静态服务（后台）----
"$NODE" "$SERVER" "$DIST_DIR" "$PORT" &
SRV_PID=$!

cleanup() {
  kill "$SRV_PID" 2>/dev/null
}
trap cleanup EXIT INT TERM

# ---- 等待服务就绪 ----
READY=0
for i in $(seq 1 40); do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
    READY=1
    break
  fi
  sleep 0.3
done

if [ "$READY" -ne 1 ]; then
  osascript -e 'display dialog "本地服务未能启动，请检查 Node.js 是否可用，或重启后再试。" buttons {"确定"} default button "确定" with icon stop' 2>/dev/null
  echo "❌ 本地服务未能启动"
  exit 1
fi

# ---- 打开应用窗口 ----
LOG="$HOME/Library/Logs/projectos-desktop.log"
mkdir -p "$(dirname "$LOG")" 2>/dev/null
echo "[$(date)] 服务就绪: $URL" >>"$LOG"
OPENED=0
# 优先：系统原生 WebView 窗口（无边框、不依赖 Chrome）；失败则回退浏览器
WEBVIEW_JS=""
if [[ "$SCRIPT_DIR" == *".app/Contents/MacOS"* ]]; then
  WEBVIEW_JS="$SCRIPT_DIR/../Resources/webview.js"
else
  WEBVIEW_JS="$SCRIPT_DIR/webview.js"
fi
if [ -f "$WEBVIEW_JS" ] && command -v osascript >/dev/null 2>&1; then
  osascript -l JavaScript "$WEBVIEW_JS" "$URL" >>"$LOG" 2>&1 &
  WVPID=$!
  sleep 2
  if kill -0 $WVPID 2>/dev/null; then
    OPENED=1
    echo "[$(date)] 已用原生 WebView 窗口打开" >>"$LOG"
  else
    echo "[$(date)] WebView 不可用，回退浏览器" >>"$LOG"
  fi
fi
# 回退：Chrome 二进制 -> 默认浏览器
if [ "$OPENED" -ne 1 ]; then
  CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if [ -x "$CHROME_BIN" ]; then
    "$CHROME_BIN" --app="$URL" --new-window >>"$LOG" 2>&1 &
    OPENED=1
  elif [ -d "/Applications/Google Chrome.app" ]; then
    open -a "Google Chrome" --args --app="$URL" --new-window >>"$LOG" 2>&1 &
    OPENED=1
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL"; OPENED=1
  elif command -v open >/dev/null 2>&1; then
    open "$URL"; OPENED=1
  fi
  sleep 2
  if [ "$OPENED" -eq 1 ] && ! pgrep -f "app=$URL" >/dev/null 2>&1; then
    open "$URL" >>"$LOG" 2>&1 || echo "请手动打开: $URL" >>"$LOG"
  fi
fi

# 保持进程存活，使 .app 在 Dock 中可被退出；退出时清理服务
wait "$SRV_PID"
