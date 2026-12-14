#!/usr/bin/env bash
# ProjectOS 配置/密钥/程序版本灾备包（由 /etc/cron.d/projectos-dr 每天 02:30 调用，也可手动执行）
#
# 打包恢复一台机器所需的“非业务数据”部分：
#   管理员密钥、Nginx 配置与证书/CA、systemd 单元、cron 片段、
#   compose 编排与运维脚本、后端启动/补丁/依赖清单、前端产物、初始密码文件。
# 业务数据库与照片由 dr-snapshot.cjs 高频备份，不在此包内（避免重复且包过大）。
#
# 安全：包含私钥与口令校验值，产物权限 600、目录 700；仅本机 root 可读。
#       同步到异机/云端前必须先加密。
set -euo pipefail

DR_ROOT="${PROJECTOS_DR_ROOT:-/var/backups/projectos-dr}"
CFG_ROOT="$DR_ROOT/config"
KEEP=14
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$CFG_ROOT/projectos-config-$TS.tar.gz"

mkdir -p "$CFG_ROOT"
chmod 700 "$DR_ROOT" "$CFG_ROOT" 2>/dev/null || true

MANIFEST="$(mktemp /tmp/projectos-manifest.XXXXXX.txt)"
trap 'rm -f "$MANIFEST"' EXIT

{
  echo "ProjectOS 配置灾备清单"
  echo "生成时间: $(date -Is)"
  echo "主机: $(hostname)"
  echo "系统: $(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")"
  echo "内核: $(uname -r)"
  echo "Node: $(/usr/bin/node -v 2>/dev/null || echo n/a)"
  echo "Docker: $(docker --version 2>/dev/null || echo n/a)"
  echo "Compose: $(docker compose version 2>/dev/null || echo n/a)"
  echo
  echo "== 镜像 =="
  docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}' 2>/dev/null || true
  echo
  echo "== 容器 =="
  docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}}' 2>/dev/null || true
  echo
  echo "== 磁盘 =="
  df -h /
} > "$MANIFEST"

# 仅收集实际存在的路径（相对 / 打包，恢复时 tar -C / 解回原路径）
PATHS=()
add() { if [ -e "/$1" ]; then PATHS+=("$1"); fi; }

add etc/projectos
add etc/nginx
add etc/cron.d/projectos-dr
add etc/cron.d/projectos-maintenance
add etc/systemd/system/projectos-api.service
add etc/systemd/system/projectos-api.service.d
add opt/projectos/container
add opt/projectos/bin
add opt/projectos/frontend
add opt/projectos/server/boot.cjs
add opt/projectos/server/dist
add opt/projectos/server/patches
add opt/projectos/server/package.json
add opt/projectos/server/package-lock.json
add root/.projectos-admin-password

# 容器化切换前停用的宿主 cron 片段（回滚用）
for f in /root/projectos-maintenance.disabled-*; do
  [ -e "$f" ] && PATHS+=("root/$(basename "$f")")
done

# manifest 放在包根，文件名为 projectos-manifest.txt
tar -czf "$OUT" \
  -C / "${PATHS[@]}" \
  -C "$(dirname "$MANIFEST")" "$(basename "$MANIFEST")" \
  --transform "s|$(basename "$MANIFEST")|projectos-manifest.txt|"

chmod 600 "$OUT"

# latest 指针
ln -sfn "$(basename "$OUT")" "$CFG_ROOT/latest.tar.gz"

# 仅保留最近 KEEP 份
mapfile -t OLD < <(ls -1t "$CFG_ROOT"/projectos-config-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)))
for f in "${OLD[@]:-}"; do
  [ -n "$f" ] && rm -f "$f"
done

echo "配置灾备包完成: $OUT ($(du -h "$OUT" | cut -f1))，保留 $KEEP 份"
