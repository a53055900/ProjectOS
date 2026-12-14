#!/usr/bin/env bash
# ProjectOS 本机灾备恢复脚本
#
# 用法：
#   dr-restore.sh list                      列出可用数据库快照与配置包
#   dr-restore.sh db latest [--files]       恢复最近一次数据库快照（--files 同时补回附件）
#   dr-restore.sh db 20261214-194500        恢复指定时间点快照
#   dr-restore.sh files                     仅把备份附件补回生产目录（不删除现有文件）
#   dr-restore.sh stage-config <配置包>     把配置包解到 /root/config-restore-* 供人工核对
#
# 安全策略：
#   - 恢复数据库前先停 API/cron，避免写入；当前库（含 WAL/SHM）整体移动到
#     /var/lib/projectos.pre-restore-<时间戳>/，不直接删除，可二次回退。
#   - 附件只做“补回/同名覆盖”，不使用 --delete，避免误删。
#   - 配置包不自动覆盖 /etc，只解到暂存目录，确认后按提示手动归位。
set -euo pipefail

DR_ROOT="${PROJECTOS_DR_ROOT:-/var/backups/projectos-dr}"
DB_ROOT="$DR_ROOT/db"
FILE_ROOT="$DR_ROOT/files"
DATA_DIR="${PROJECTOS_DATA_DIR:-/var/lib/projectos}"

c_red() { printf '\033[31m%s\033[0m\n' "$*"; }
c_grn() { printf '\033[32m%s\033[0m\n' "$*"; }
c_ylw() { printf '\033[33m%s\033[0m\n' "$*"; }

require_root() {
  [ "$(id -u)" = "0" ] || { c_red "请用 root 运行：sudo bash $0 ..."; exit 1; }
}

resolve_snapshot() {
  local key="$1"
  if [ "$key" = "latest" ]; then
    [ -e "$DB_ROOT/latest" ] || { c_red "没有 latest 指针"; exit 1; }
    readlink -f "$DB_ROOT/latest"
  else
    local p="$DB_ROOT/$key"
    [ -d "$p" ] || { c_red "快照不存在：$p"; exit 1; }
    echo "$p"
  fi
}

stop_writers() {
  c_ylw "停止 API 与 cron 容器（Nginx 保留，恢复期间接口返回 502）..."
  docker stop projectos-cron projectos-api >/dev/null 2>&1 || true
  # 兼容仍在使用 systemd 的回滚形态
  systemctl stop projectos-api >/dev/null 2>&1 || true
}

start_writers() {
  c_ylw "启动服务并等待健康检查..."
  if docker ps -a --format '{{.Names}}' | grep -qx projectos-api; then
    docker start projectos-api >/dev/null
    docker start projectos-cron >/dev/null 2>&1 || true
  else
    systemctl start projectos-api
  fi
  local code=""
  for i in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18083/health || true)
    [ "$code" = "200" ] && break
    sleep 1
  done
  if [ "$code" = "200" ]; then
    c_grn "服务已恢复：/health=200"
  else
    c_red "服务未在 30s 内健康（HTTP $code）。请查日志：docker logs projectos-api"
    exit 1
  fi
}

restore_files() {
  [ -d "$FILE_ROOT/uploads" ] || { c_ylw "无附件备份目录，跳过"; return; }
  c_ylw "补回附件（不删除目标新增文件）..."
  mkdir -p "$DATA_DIR/uploads" "$DATA_DIR/thumbs"
  rsync -a "$FILE_ROOT/uploads/" "$DATA_DIR/uploads/"
  if [ -d "$FILE_ROOT/thumbs" ]; then rsync -a "$FILE_ROOT/thumbs/" "$DATA_DIR/thumbs/"; fi
  c_grn "附件同步完成"
}

cmd_list() {
  echo "== 数据库快照（$DB_ROOT） =="
  ls -1t "$DB_ROOT" 2>/dev/null | grep -E '^[0-9]{8}-[0-9]{6}$' | head -20 || echo "（暂无）"
  [ -e "$DB_ROOT/latest" ] && echo "latest -> $(readlink "$DB_ROOT/latest")"
  echo
  echo "== 附件备份 =="
  du -sh "$FILE_ROOT"/* 2>/dev/null || echo "（暂无）"
  echo
  echo "== 配置包（$DR_ROOT/config） =="
  ls -1t "$DR_ROOT/config" 2>/dev/null | head -14 || echo "（暂无）"
}

cmd_db() {
  require_root
  local key="${1:-}"
  local with_files="no"
  if [ "${2:-}" = "--files" ]; then with_files="yes"; fi
  if [ "$key" = "--files" ]; then key="latest"; with_files="yes"; fi
  [ -n "$key" ] || { c_red "用法：dr-restore.sh db <latest|时间戳> [--files]"; exit 1; }

  local snap; snap="$(resolve_snapshot "$key")"
  echo "将使用快照：$snap"
  ls -lh "$snap"/*.db.gz 2>/dev/null || { c_red "快照内没有 .db.gz 文件"; exit 1; }

  if [ "${CONFIRM:-}" != "YES" ]; then
    read -r -p "恢复会覆盖当前数据库（旧库会先移走保留）。输入 YES 继续: " ans
    [ "$ans" = "YES" ] || { echo "已取消"; exit 0; }
  fi

  local ts; ts="$(date +%Y%m%d-%H%M%S)"
  local quarantine="$DATA_DIR.pre-restore-$ts"
  mkdir -p "$quarantine"
  chmod 700 "$quarantine"

  stop_writers

  # 移走当前库与 WAL/SHM，避免旧 WAL 回放覆盖恢复点
  for db in "$DATA_DIR"/*.db; do
    [ -e "$db" ] || continue
    local name; name="$(basename "$db")"
    mv "$db" "$quarantine/$name"
    [ -e "$DATA_DIR/$name-wal" ] && mv "$DATA_DIR/$name-wal" "$quarantine/$name-wal"
    [ -e "$DATA_DIR/$name-shm" ] && mv "$DATA_DIR/$name-shm" "$quarantine/$name-shm"
  done
  c_ylw "旧库已隔离到：$quarantine"

  for gz in "$snap"/*.db.gz; do
    local name; name="$(basename "$gz" .gz)"
    gunzip -c "$gz" > "$DATA_DIR/$name"
    chown root:root "$DATA_DIR/$name"
    chmod 600 "$DATA_DIR/$name"
    c_grn "已恢复 $name"
  done

  if [ "$with_files" = "yes" ]; then restore_files; fi

  start_writers
  c_grn "数据库恢复完成。确认无误后可删除隔离目录：$quarantine"
}

cmd_files() {
  require_root
  restore_files
}

cmd_stage_config() {
  require_root
  local pkg="${1:-}"
  [ -f "$pkg" ] || { c_red "配置包不存在：$pkg"; exit 1; }
  local dst="/root/config-restore-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$dst"
  tar -xzf "$pkg" -C "$dst"
  c_grn "配置已解到：$dst"
  echo "核对后按需手动归位，例如："
  echo "  cp -a $dst/etc/projectos /etc/projectos"
  echo "  cp -a $dst/etc/nginx/. /etc/nginx/"
  echo "  cp -a $dst/opt/projectos/container/. /opt/projectos/container/"
  echo "  systemctl restart nginx   # 或 docker restart projectos-nginx"
  echo "  docker restart projectos-api"
}

case "${1:-}" in
  list) cmd_list ;;
  db) shift; cmd_db "$@" ;;
  files) cmd_files ;;
  stage-config) shift; cmd_stage_config "$@" ;;
  *)
    grep '^#' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
