#!/usr/bin/env bash
# ============================================================
# 一条命令发布：门禁 → 构建前端 → 打源码包 → 上传 → 远端部署
#
#   bash scripts/release.sh            完整发布
#   bash scripts/release.sh --pack     只打源码包，不上传不部署
#   bash scripts/release.sh --skip-ci  跳过门禁（急修，不建议）
#
# 远端凭据走环境变量，没配置就只做本地打包 + 构建：
#   DEPLOY_HOST  SSH 主机        PUT_TOOL  上传脚本（put.py）
#   DEPLOY_USER  SSH 用户        RUN_TOOL  远程执行脚本（sshrun.py）
#   DEPLOY_SUDO  是否 sudo 执行（默认 1）
#
# 每次发布必产出一份源码包，并随前端一起上传到
# /opt/projectos/releases/source/（保留最近 10 份）。
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-full}"
PUT_TOOL="${PUT_TOOL:-/home/user/agent-scratch/sh/put.py}"
RUN_TOOL="${RUN_TOOL:-/home/user/agent-scratch/sh/sshrun.py}"
DEPLOY_SUDO="${DEPLOY_SUDO:-1}"

log() { printf '\033[1;32m[release]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[release]\033[0m %s\n' "$*" >&2; }

# ---------- 1. 门禁 ----------
if [[ "${MODE}" != "--pack" && "${MODE}" != "--skip-ci" ]]; then
  log "跑发布门禁（typecheck + eslint + vitest + build）…"
  bash scripts/ci.sh
fi

# ---------- 2. 构建前端 ----------
if [[ "${MODE}" != "--pack" ]]; then
  [[ -d dist ]] || { warn "缺少 dist/，请先 npm run build"; exit 1; }
  log "前端产物：$(du -sh dist | cut -f1)，index $(ls dist/assets/*.js 2>/dev/null | wc -l) 个 chunk"
fi

# ---------- 3. 打源码包（每次必出）----------
log "打源码包…"
bash scripts/pack-source.sh
SRC_PKG="$(ls -t dist-release/source/*.tar.gz | head -1)"
SRC_SUM="${SRC_PKG}.sha256"
log "源码包：$(basename "${SRC_PKG}")  $(du -h "${SRC_PKG}" | cut -f1)"

if [[ "${MODE}" == "--pack" ]]; then
  exit 0
fi

# ---------- 4. 上传 ----------
# 允许把 PUT_TOOL 写成「python3 /path/put.py」或直接给脚本路径，两种都认
PUT_TOOL="${PUT_TOOL#python3 }"
RUN_TOOL="${RUN_TOOL#python3 }"
if [[ ! -f "${PUT_TOOL}" || ! -f "${RUN_TOOL}" ]]; then
  warn "未配置远端（PUT_TOOL / RUN_TOOL / DEPLOY_HOST），只做了本地打包与构建"
  exit 0
fi

TARBALL=/tmp/fe.tgz
tar czf "${TARBALL}" -C dist .
log "上传前端与源码包…"
python3 "${PUT_TOOL}" "${TARBALL}" /tmp/fe.tgz >/dev/null
python3 "${PUT_TOOL}" "${SRC_PKG}" "/tmp/$(basename "${SRC_PKG}")" >/dev/null
python3 "${PUT_TOOL}" "${SRC_SUM}" "/tmp/$(basename "${SRC_SUM}")" >/dev/null

# ---------- 5. 远端部署 + 归档源码包 ----------
REMOTE_SCRIPT=$(cat <<'EOS'
set -e
bash /tmp/deploy.sh
PKG=$(ls -t /tmp/ProjectOS-源码-*.tar.gz | head -1)
SUM="${PKG}.sha256"
REL=/opt/projectos/releases/source
mkdir -p "$REL"
cp "$PKG" "$SUM" "$REL"/
cd "$REL" && sha256sum -c "$(basename "$SUM")" >/dev/null && echo "源码包校验通过"
ls -1t "$REL"/*.tar.gz | tail -n +11 | xargs -r rm -f
ls -1t "$REL"/*.sha256 | tail -n +11 | xargs -r rm -f
echo "远端源码包 $(ls -1 "$REL"/*.tar.gz | wc -l) 份："
ls -lht "$REL" | head -4
EOS
)
printf '%s\n' "${REMOTE_SCRIPT}" >/tmp/release-remote.sh
python3 "${PUT_TOOL}" /tmp/release-remote.sh /tmp/release-remote.sh >/dev/null
if [[ "${DEPLOY_SUDO}" == "1" ]]; then
  python3 "${RUN_TOOL}" 'bash /tmp/release-remote.sh' sudo
else
  python3 "${RUN_TOOL}" 'bash /tmp/release-remote.sh'
fi

log "完成。源码包：$(basename "${SRC_PKG}")"