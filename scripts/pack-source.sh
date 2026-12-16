#!/usr/bin/env bash
# ============================================================
# 打源码包（交付 / 归档 / 灾备都用它）
#
#   用法：bash scripts/pack-source.sh [输出目录]
#   默认：dist-release/source/
#
# 产出三个文件：
#   ProjectOS-源码-<版本>-<时间>.tar.gz   源码本体（含 VERSION.txt）
#   ProjectOS-源码-<版本>-<时间>.tar.gz.sha256
#   ProjectOS-源码-<版本>-<时间>.txt      版本摘要（不装包也能看）
#
# 打包范围：前端 src、后端 server/src 与补丁层、构建配置、部署脚本、
#           docs、public、锁文件。排除 node_modules / dist / 构建缓存。
# 约定：每次上线（改代码、改补丁、改配置）都必须出一份，代码里不允许
#      只发 dist 不发源码 —— 出问题时光有构建产物没法查、没法重编。
# ============================================================
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
OUT_DIR="${1:-dist-release/source}"
mkdir -p "${OUT_DIR}"

STAMP="$(date +%Y%m%d-%H%M)"
PKG_VER="$(node -p "require('./package.json').version" 2>/dev/null || echo 0.0.0)"
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '-')"
HASH="$(git rev-parse --short HEAD 2>/dev/null || echo 'nogit')"
COMMITS="$(git rev-list --count HEAD 2>/dev/null || echo 0)"
DIRTY_COUNT="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
VER="v${PKG_VER}-r${COMMITS}-${HASH}"
NAME="ProjectOS-源码-${VER}-${STAMP}"

STAGE="$(mktemp -d)"
trap 'rm -rf "${STAGE}"' EXIT
DEST="${STAGE}/${NAME}"
mkdir -p "${DEST}"

# ---------- 收集源码（白名单，避免把 node_modules / dist 打进去）----------
copy() {
  for p in "$@"; do
    [[ -e "${ROOT}/${p}" ]] || continue
    mkdir -p "${DEST}/$(dirname "${p}")"
    cp -R "${ROOT}/${p}" "${DEST}/$(dirname "${p}")/"
  done
}

copy src server/src server/test server/patches public docs scripts deploy container db-migrations
for f in \
  server/boot.cjs server/package.json server/package-lock.json server/tsconfig.json server/tsconfig.check.json \
  server/vitest.config.ts \
  package.json package-lock.json index.html tsconfig.json \
  vite.config.ts vitest.config.ts eslint.config.js deploy.sh \
  UBUNTU-DEPLOYMENT.md; do
  copy "${f}"
done

# 打包时排除运行时垃圾
find "${DEST}" -type d \( -name node_modules -o -name dist -o -name .git \) -prune -exec rm -rf {} + 2>/dev/null || true
find "${DEST}" -type f \( -name '*.log' -o -name '.DS_Store' -o -name '*.tsbuildinfo' \) -delete 2>/dev/null || true

# ---------- 版本说明 ----------
if [[ "${DIRTY_COUNT}" == "0" ]]; then
  DIRTY_NOTE="干净（与 ${HASH} 一致）"
else
  DIRTY_NOTE="有 ${DIRTY_COUNT} 个未提交改动，包内代码 = 工作区当前状态"
fi

cat >"${DEST}/VERSION.txt" <<EOF
ProjectOS 源码包
================================
版本        ${VER}
Git 分支    ${BRANCH}
Git 提交    ${HASH}（第 ${COMMITS} 个提交）
工作区      ${DIRTY_NOTE}
打包时间    $(date '+%Y-%m-%d %H:%M:%S %Z')

技术栈
  前端  Vue 3 + Vite + TypeScript，Dexie v9（新增 subcontractors / laborEntries）
  后端  Fastify + SQLite，表结构由 server/src/db/registry.ts 注册表生成
  补丁层 server/boot.cjs + server/patches/*.cjs（启动时装载）

从源码重建
  前端  npm ci && npm run build          → dist/
  后端  cd server && npm ci && npm run build → server/dist/index.cjs
  门禁  bash scripts/ci.sh               （typecheck + eslint + vitest + build）

部署
  sudo bash deploy.sh                    （幂等；数据目录 /var/lib/projectos 不动）
  sudo bash deploy.sh --status | --rollback
EOF

cat >"${STAGE}/${NAME}.txt" <<EOF
${NAME}
版本 ${VER} · 分支 ${BRANCH} · 提交 ${HASH}
工作区 ${DIRTY_NOTE}
打包 $(date '+%Y-%m-%d %H:%M')
EOF

# ---------- 压缩 + 校验 ----------
TARBALL="${OUT_DIR}/${NAME}.tar.gz"
tar czf "${TARBALL}" -C "${STAGE}" "${NAME}" "${NAME}.txt"
( cd "${OUT_DIR}" && sha256sum "$(basename "${TARBALL}")" > "$(basename "${TARBALL}").sha256" )

FILES="$(tar tzf "${TARBALL}" | grep -vc '/$' || true)"
SIZE="$(du -h "${TARBALL}" | cut -f1)"

echo "源码包：${TARBALL}"
echo "  大小 ${SIZE} · ${FILES} 个文件 · 版本 ${VER}"
echo "  校验 $(cat "${OUT_DIR}/$(basename "${TARBALL}").sha256")"