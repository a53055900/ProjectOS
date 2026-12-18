#!/usr/bin/env bash
# ============================================================
# 一条命令发布：门禁 → 构建前端 + 后端 → 打源码包 → 上传 → 远端部署 → 健康检查
#
#   bash scripts/release.sh            完整发布（前端 + 后端 + 源码包）
#   bash scripts/release.sh --pack     只打源码包，不构建不上传
#   bash scripts/release.sh --skip-ci  跳过门禁（急修，不建议）
#   bash scripts/release.sh --fe-only  只发前端，不动后端
#
# 上传/执行工具默认用 agent 的 put.py / sshrun.py，可用环境变量覆盖：
#   PUT_TOOL  上传脚本（put.py），可写成「python3 /path/put.py」
#   RUN_TOOL  远程执行脚本（sshrun.py），同上
#   DEPLOY_SUDO  是否 sudo 执行（默认 1）
# 工具不存在时只做本地打包 + 构建，不报错退出。
#
# 部署失败会自动回滚后端 dist/index.cjs 与 boot.cjs，并打出 journalctl 尾巴。
# 源码包每次必产出，随发布归档到 /opt/projectos/releases/source/（保留最近 10 份）。
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-full}"
case "${MODE}" in
  full | --pack | --skip-ci | --fe-only) ;;
  *) echo "未知参数：${MODE}（可用：full / --pack / --skip-ci / --fe-only）" >&2; exit 2 ;;
esac

PUT_TOOL="${PUT_TOOL:-/home/user/agent-scratch/sh/put.py}"
RUN_TOOL="${RUN_TOOL:-/home/user/agent-scratch/sh/sshrun.py}"
DEPLOY_SUDO="${DEPLOY_SUDO:-1}"

log() { printf '\033[1;32m[release]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[release]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[release]\033[0m %s\n' "$*" >&2; exit 1; }

# ---------- 1. 门禁 ----------
if [[ "${MODE}" == "full" || "${MODE}" == "--fe-only" ]]; then
  log "跑发布门禁（typecheck + eslint + vitest + build）…"
  bash scripts/ci.sh
fi

# ---------- 2. 构建前端 ----------
# 注意：full 模式的 ci.sh 已经构建过；--skip-ci / --fe-only 必须在这里真构建一次，
# 否则会把上一次 dist/ 的旧产物当成新版本发上去（改完样式线上没变化，就是这么来的）。
if [[ "${MODE}" == "--skip-ci" || "${MODE}" == "--fe-only" ]]; then
  log "构建前端（npm run build）…"
  npm run build >/dev/null 2>&1 || die "前端构建失败"
fi
if [[ "${MODE}" != "--pack" ]]; then
  [[ -f dist/index.html ]] || die "缺少 dist/index.html，前端构建没成功"
  log "前端产物：$(du -sh dist | cut -f1)，JS chunk $(ls dist/assets/*.js 2>/dev/null | wc -l) 个"
fi

# ---------- 3. 构建后端 ----------
BE_TARBALL=/tmp/be.tgz
if [[ "${MODE}" == "full" || "${MODE}" == "--skip-ci" ]]; then
  log "构建后端（server: npm run build）…"
  ( cd server && npm run build ) || die "后端构建失败"
  [[ -f server/dist/index.cjs ]] || die "缺少 server/dist/index.cjs"
  tar czf "${BE_TARBALL}" -C server dist/index.cjs boot.cjs patches
  log "后端产物：$(du -h "${BE_TARBALL}" | cut -f1)（index.cjs $(du -h server/dist/index.cjs | cut -f1)）"
fi

# ---------- 4. 打源码包（每次必出）----------
log "打源码包…"
bash scripts/pack-source.sh
# 用 sed 读完整输入：| head 会提前关管道，配合 pipefail 让 ls 吃 SIGPIPE，脚本直接 141 退出
SRC_PKG="$(ls -t dist-release/source/*.tar.gz | sed -n '1p')"
SRC_SUM="${SRC_PKG}.sha256"
[[ -f "${SRC_SUM}" ]] || die "源码包缺少校验文件：${SRC_SUM}"
log "源码包：$(basename "${SRC_PKG}")  $(du -h "${SRC_PKG}" | cut -f1)"
log "SHA256：$(cut -d' ' -f1 <"${SRC_SUM}")"

if [[ "${MODE}" == "--pack" ]]; then
  exit 0
fi

# ---------- 5. 检查上传 / 执行工具 ----------
PUT_TOOL="${PUT_TOOL#python3 }"
RUN_TOOL="${RUN_TOOL#python3 }"
if [[ ! -f "${PUT_TOOL}" || ! -f "${RUN_TOOL}" ]]; then
  warn "缺少上传/执行工具（PUT_TOOL=${PUT_TOOL}，RUN_TOOL=${RUN_TOOL}），只做了本地打包与构建"
  exit 0
fi
command -v python3 >/dev/null || die "本机缺少 python3（上传/执行工具依赖 paramiko）"

put() { # put <本地> <远端>
  python3 "${PUT_TOOL}" "$1" "$2" >/dev/null || die "上传失败：$1 → $2"
}
run() { # run <远端命令>
  if [[ "${DEPLOY_SUDO}" == "1" ]]; then
    python3 "${RUN_TOOL}" "$1" sudo
  else
    python3 "${RUN_TOOL}" "$1"
  fi
}

# ---------- 6. 上传 ----------
FE_TARBALL=/tmp/fe.tgz
tar czf "${FE_TARBALL}" -C dist .
STAMP="$(date +%Y%m%d-%H%M%S)"
PKG_NAME="$(basename "${SRC_PKG}")"
SUM_NAME="$(basename "${SRC_SUM}")"

log "上传产物（前端 $(du -h "${FE_TARBALL}" | cut -f1) / 源码包 $(du -h "${SRC_PKG}" | cut -f1)）…"
put "${FE_TARBALL}" /tmp/fe.tgz
put "${SRC_PKG}" "/tmp/${PKG_NAME}"
put "${SRC_SUM}" "/tmp/${SUM_NAME}"
if [[ "${MODE}" != "--fe-only" ]]; then
  put "${BE_TARBALL}" /tmp/be.tgz
fi
log "上传完成"

# ---------- 7. 远端部署 + 健康检查 + 归档 ----------
REMOTE_SCRIPT=$(
  cat <<EOS
set -e
STAMP="${STAMP}"
PKG="/tmp/${PKG_NAME}"
SUM="/tmp/${SUM_NAME}"
REL=/opt/projectos/releases/source
BAK=/opt/projectos/server/backup/\$STAMP

mkdir -p "\$BAK"
[ -f /opt/projectos/server/dist/index.cjs ] && cp /opt/projectos/server/dist/index.cjs "\$BAK/index.cjs"
[ -f /opt/projectos/server/boot.cjs ] && cp /opt/projectos/server/boot.cjs "\$BAK/boot.cjs"

if [ "${MODE}" != "--fe-only" ]; then
  echo "· 替换后端 dist / boot.cjs / patches"
  tar xzf /tmp/be.tgz -C /opt/projectos/server
fi

echo "· 替换前端产物"
rm -rf /opt/projectos/frontend/assets
tar xzf /tmp/fe.tgz -C /opt/projectos/frontend

echo "· 重启 projectos-api（Docker 容器优先，systemd 兜底）"
docker restart projectos-api 2>/dev/null || systemctl restart projectos-api
code=""
for i in \$(seq 1 25); do
  code=\$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18083/health || true)
  [ "\$code" = "200" ] && break
  sleep 1
done
if [ "\$code" != "200" ]; then
  echo "✗ 健康检查失败（HTTP \$code），回滚后端"
  [ -f "\$BAK/index.cjs" ] && cp "\$BAK/index.cjs" /opt/projectos/server/dist/index.cjs
  [ -f "\$BAK/boot.cjs" ] && cp "\$BAK/boot.cjs" /opt/projectos/server/boot.cjs
  docker restart projectos-api 2>/dev/null || systemctl restart projectos-api
  sleep 2
  docker logs projectos-api --tail 40 2>&1 || journalctl -u projectos-api -n 40 --no-pager || true
  exit 1
fi
echo "✓ 服务健康（/health 200）"

echo "· 归档源码包"
mkdir -p "\$REL"
cp "\$PKG" "\$SUM" "\$REL"/
cd "\$REL" && sha256sum -c "\$(basename "\$SUM")" | sed 's/^/  /'
ls -1t "\$REL"/*.tar.gz 2>/dev/null | tail -n +11 | xargs -r rm -f
ls -1t "\$REL"/*.sha256 2>/dev/null | tail -n +11 | xargs -r rm -f
echo "  远端源码包 \$(ls -1 "\$REL"/*.tar.gz | wc -l) 份"

echo "· 清理临时包与旧备份"
rm -f /tmp/fe.tgz /tmp/be.tgz "\$PKG" "\$SUM"
ls -1dt /opt/projectos/server/backup/*/ 2>/dev/null | tail -n +4 | xargs -r rm -rf
EOS
)

printf '%s\n' "${REMOTE_SCRIPT}" >/tmp/release-remote.sh
put /tmp/release-remote.sh /tmp/release-remote.sh

log "远端部署开始…"
set +e
DEPLOY_OUT=$(run "bash /tmp/release-remote.sh" 2>&1)
DEPLOY_CODE=$?
set -e
printf '%s\n' "${DEPLOY_OUT}"

if [[ ${DEPLOY_CODE} -ne 0 ]] || printf '%s' "${DEPLOY_OUT}" | grep -q '健康检查失败'; then
  die "远端部署失败（退出码 ${DEPLOY_CODE}），后端已按备份回滚，详见上面的日志"
fi

log "发布完成 · 源码包 $(basename "${SRC_PKG}")"
log "站点 https://221.208.204.178:18882/#/ · 后端 http://127.0.0.1:18083"