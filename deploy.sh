#!/usr/bin/env bash
# ============================================================
# 工程项目中台 · 一键部署/升级脚本（Ubuntu + systemd + nginx）
# 用法:
#   sudo ./deploy.sh            # 安装或升级（保留数据，幂等可重复执行）
#   sudo ./deploy.sh --status   # 查看运行状态
#   sudo ./deploy.sh --rollback # 回滚到上一版（保留数据）
# 数据目录: /var/lib/projectos（SQLite + 上传文件，升级不触碰）
# ============================================================
set -euo pipefail

APP_NAME="projectos"
INSTALL_DIR="/opt/${APP_NAME}"
DATA_DIR="/var/lib/${APP_NAME}"
SERVICE="${APP_NAME}-api"
PORT="${PROJECTOS_PORT:-18083}"
SERVER_ROOT="${SERVER_ROOT:-http://127.0.0.1:${PORT}}"
FRONTEND_DIR="${INSTALL_DIR}/frontend"
RELEASE_ID="${PROJECTOS_RELEASE_ID:-$(date +%Y%m%d%H%M%S)}"

log() { echo -e "\033[1;32m[deploy]\033[0m $*"; }
warn() { echo -e "\033[1;33m[deploy]\033[0m $*" >&2; }

# ---------- 状态 ----------
if [[ "${1:-}" == "--status" ]]; then
  systemctl status "${SERVICE}" --no-pager || true
  curl -s "${SERVER_ROOT}/health" && echo
  if [[ -f "${FRONTEND_DIR}/.release" ]]; then echo "frontend release: $(cat "${FRONTEND_DIR}/.release")"; fi
  exit 0
fi

[[ $EUID -eq 0 ]] || { warn "请用 sudo 运行"; exit 1; }

# ---------- 静态门禁（CI 同款）----------
# 部署前先跑类型检查 / ESLint / 单测，任何一项挂了都拒绝上线，避免把坏构建发到生产。
# 紧急情况可加 --skip-ci 跳过（不建议）。
if [[ "${1:-}" != "--skip-ci" && -d node_modules ]]; then
  log "运行发布门禁（typecheck + eslint + vitest）..."
  if ! bash scripts/ci.sh > /tmp/projectos-ci.log 2>&1; then
    warn "门禁未通过，已中止部署。日志：/tmp/projectos-ci.log"
    tail -20 /tmp/projectos-ci.log >&2
    exit 1
  fi
  log "门禁通过"
fi

# ---------- 回滚 ----------
if [[ "${1:-}" == "--rollback" ]]; then
  if [[ -d "${INSTALL_DIR}/.prev" ]]; then
    systemctl stop "${SERVICE}" || true
    rm -rf "${INSTALL_DIR}/.current-bak"
    mv "${INSTALL_DIR}/server" "${INSTALL_DIR}/.current-bak"
    mv "${INSTALL_DIR}/.prev" "${INSTALL_DIR}/server"
    systemctl start "${SERVICE}"
    log "已回滚到上一版（数据未动）"
    exit 0
  fi
  warn "没有可回滚的历史版本"
  exit 1
fi

# ---------- 目录准备（幂等） ----------
log "准备目录…"
mkdir -p "${INSTALL_DIR}" "${DATA_DIR}" "${DATA_DIR}/uploads" "${DATA_DIR}/backups"
cd "$(dirname "$0")"

# ---------- 后端 ----------
PREV_SERVER="${INSTALL_DIR}/.prev"
if [[ -d "${INSTALL_DIR}/server" ]]; then
  log "检测到已有安装 → 升级模式（数据目录不动）"
  systemctl stop "${SERVICE}" || true
  rm -rf "${INSTALL_DIR}/.prev"
  mv "${INSTALL_DIR}/server" "${INSTALL_DIR}/.prev"
fi

log "安装后端…"
mkdir -p "${INSTALL_DIR}/server"
cp -r server/src server/package.json server/package-lock.json server/tsconfig.json "${INSTALL_DIR}/server/"
if [[ -d server/dist ]]; then cp -r server/dist "${INSTALL_DIR}/server/"; fi
# 补丁层（boot.cjs + patches/）只存在于服务器，升级时从上一版原样搬回，否则会被 .prev 带走、服务退回裸内核
if [[ -f "${PREV_SERVER}/boot.cjs" ]]; then
  cp "${PREV_SERVER}/boot.cjs" "${INSTALL_DIR}/server/boot.cjs"
  log "已保留补丁层启动入口 boot.cjs"
fi
if [[ -d "${PREV_SERVER}/patches" ]]; then
  cp -r "${PREV_SERVER}/patches" "${INSTALL_DIR}/server/patches"
  log "已保留 patches/（$(ls -1 "${PREV_SERVER}/patches" | wc -l) 个补丁文件）"
fi

# 仓库里带了内核补丁就以仓库版本为准（server/boot.cjs、server/patches/ 已纳入 git）。
# 这样补丁层也有版本历史和 code review，不会再出现「只存在于服务器、改坏了没人知道」。
if [[ -f server/boot.cjs ]]; then cp server/boot.cjs "${INSTALL_DIR}/server/boot.cjs"; fi
if [[ -d server/patches ]]; then cp -f server/patches/*.cjs "${INSTALL_DIR}/server/patches/"; fi
cd "${INSTALL_DIR}/server"
if command -v npm >/dev/null 2>&1; then
  npm ci --omit=dev --no-audit --no-fund 2>/dev/null || npm install --omit=dev --no-audit --no-fund
else
  warn "未找到 npm，请手动安装依赖"
fi
# 无 dist 时现场构建（esbuild 单文件打包；tsc 产物为 ESM 且缺扩展名，无法直接运行）
# 注意：--external 列表必须与 server/package.json 的 build 脚本一致。
# 不能改成 --packages=external —— vue 等前端依赖是被打进内核的，外部化后启动会报 Cannot find module 'vue'。
if [[ ! -f dist/index.cjs ]]; then
  npx esbuild src/index.ts --bundle --platform=node --target=node22 --format=cjs \
    --external:fastify --external:@fastify/* --external:better-sqlite3 --external:dayjs --external:xlsx \
    --outfile=dist/index.cjs
fi
cd - >/dev/null

# ---------- systemd ----------
# 有 boot.cjs 就从它启动（内核 + 补丁层），否则退回直接跑内核。
# 注意：绝不能无条件写 dist/index.cjs —— 那样补丁层全部失效，个人信息/成本/权限等功能会静默消失。
ENTRY="${INSTALL_DIR}/server/boot.cjs"
[[ -f "${ENTRY}" ]] || ENTRY="${INSTALL_DIR}/server/dist/index.cjs"
log "配置 systemd 服务… 启动入口: ${ENTRY}"
cat > "/etc/systemd/system/${SERVICE}.service" <<UNIT
[Unit]
Description=ProjectOS API (Fastify + SQLite)
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}/server
ExecStart=$(command -v node) ${ENTRY}
Environment=PROJECTOS_HOST=127.0.0.1
Environment=PROJECTOS_PORT=${PORT}
Environment=PROJECTOS_DATA_DIR=${DATA_DIR}
Environment=NODE_ENV=production
# P1-1 CORS 白名单：默认拒绝所有跨源请求（同源 nginx 反代 /api/ 不受影响）。
# 如需放开指定来源，取消下行注释并改成实际站点（多个用英文逗号分隔）：
#Environment=PROJECTOS_ALLOWED_ORIGINS=https://your-domain.example.com
Restart=on-failure
RestartSec=3
User=root
# SQLite 数据目录保护
ProtectSystem=full
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "${SERVICE}" >/dev/null
systemctl restart "${SERVICE}"

# ---------- 前端 ----------
log "安装前端…"
if [[ -d dist ]]; then
  mkdir -p "${INSTALL_DIR}"
  rm -rf "${INSTALL_DIR}/frontend.prev"
  if [[ -d "${FRONTEND_DIR}" ]]; then mv "${FRONTEND_DIR}" "${INSTALL_DIR}/frontend.prev"; fi
  mkdir -p "${FRONTEND_DIR}"
  cp -r dist/* "${FRONTEND_DIR}/"
  printf "%s\n" "${RELEASE_ID}" > "${FRONTEND_DIR}/.release"
else
  warn "当前目录无 dist/（前端构建产物），跳过前端部署 —— 请先 npm run build"
fi

# ---------- nginx ----------
if command -v nginx >/dev/null 2>&1; then
  log "配置 nginx 反向代理…"
  NGINX_CONF="/etc/nginx/sites-available/${APP_NAME}"
  cat > "${NGINX_CONF}" <<NGINX
server {
    listen ${PROJECTOS_FRONTEND_PORT:-18882};
    server_name _;

    root ${FRONTEND_DIR};
    index index.html;

    # 前端路由回退
    location / {
        try_files \$uri \$uri/ /index.html;
    }

    # API 反向代理 → Fastify
    location /api/v1/ {
        proxy_pass http://127.0.0.1:${PORT}/api/v1/;
        proxy_set_header Host \$http_host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 60s;
        client_max_body_size 60m;
    }

    location /health {
        proxy_pass http://127.0.0.1:${PORT}/health;
    }
}
NGINX
  ln -sf "${NGINX_CONF}" "/etc/nginx/sites-enabled/${APP_NAME}"
  rm -f "/etc/nginx/sites-enabled/default" 2>/dev/null || true
  nginx -t && systemctl reload nginx
else
  warn "未安装 nginx，跳过代理配置 —— 请手工将 /api/v1/ 反代到 127.0.0.1:${PORT}"
fi

# ---------- 验证 ----------
sleep 2
log "健康检查…"
if curl -sf "${SERVER_ROOT}/health" >/dev/null; then
  log "后端健康检查通过: ${SERVER_ROOT}/health"
else
  warn "后端健康检查失败 —— journalctl -u ${SERVICE} -n 50 查看日志"
  exit 1
fi
log "部署完成 → 前端 http://<本机IP>:${PROJECTOS_FRONTEND_PORT:-18882}/ ，版本 ${RELEASE_ID}，API ${SERVER_ROOT}"
