#!/usr/bin/env bash
# ============================================================
#  主 → 备 数据同步（在【生产机】上跑，cron 每 5 分钟）
#
#  推什么：
#    db/<时间戳>/     最近一次 5 分钟库快照（projectos.db / auth.db / workspaces-registry.db）
#    files/           uploads + thumbs（增量 rsync）
#    config/          当天的配置包（secret.env、nginx、证书、compose、bin），有变化才传
#
#  用法：
#    sudo bash standby-sync.sh --host 10.0.0.5 --user root
#    sudo bash standby-sync.sh --host 10.0.0.5 --user root --port 2222 --key /root/.ssh/id_ed25519_standby
#
#  前置：主备之间已配好免密 SSH（ssh-copy-id），备机已装同版本并建好目录。
# ============================================================
set -euo pipefail

SRC_ROOT="${PROJECTOS_DR_ROOT:-/var/backups/projectos-dr}"
SRC_DB="$SRC_ROOT/db"
SRC_FILES="$SRC_ROOT/files"
SRC_CONFIG="$SRC_ROOT/config"
DEST="/var/backups/projectos-inbox"
KEEP=300          # 备机保留快照数（300 × 5min ≈ 25 小时）
HOST=""; USER_="root"; PORT=22; KEY=""; DRY=0

C_OK=$'\033[1;32m'; C_WARN=$'\033[1;33m'; C_ERR=$'\033[1;31m'; C_OFF=$'\033[0m'
log()  { printf '%s[sync]%s %s\n' "$C_OK" "$C_OFF" "$*"; }
warn() { printf '%s[sync]%s %s\n' "$C_WARN" "$C_OFF" "$*" >&2; }
die()  { printf '%s[sync]%s %s\n' "$C_ERR" "$C_OFF" "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) HOST="$2"; shift 2 ;;
    --user) USER_="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --key)  KEY="$2"; shift 2 ;;
    --dest) DEST="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
[[ -n "$HOST" ]] || die "必须给 --host（备机 IP）"

SSH_OPTS=(-p "$PORT" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
[[ -n "$KEY" ]] && SSH_OPTS+=(-i "$KEY")
SSH=(ssh "${SSH_OPTS[@]}" "${USER_}@${HOST}")
RSH="ssh -p ${PORT} -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 ${KEY:+-i $KEY}"

if (( DRY )); then
  cat <<EOF
[dry-run] 计划执行：
  ssh ${USER_}@${HOST} -p ${PORT}  "mkdir -p $DEST/db/<时间戳> $DEST/files $DEST/config"
  rsync -a -e "ssh -p ${PORT}" --delete <最新快照>/  ${USER_}@${HOST}:$DEST/db/<时间戳>/
  rsync -a -e "ssh -p ${PORT}" /var/backups/projectos-dr/files/  ${USER_}@${HOST}:$DEST/files/
  rsync -a -e "ssh -p ${PORT}" <配置包>  ${USER_}@${HOST}:$DEST/config/
  ssh ${USER_}@${HOST} -p ${PORT}  "更新 latest 指向、只留最新 ${KEEP} 份快照"
未做任何传输，退出。
EOF
  exit 0
fi

# ---------- 1. 确保有一次新鲜快照 ----------
LATEST="$(readlink -f "$SRC_DB/latest" 2>/dev/null || true)"
[[ -n "$LATEST" && -d "$LATEST" ]] || die "本机没有快照，先确认 /etc/cron.d/projectos-dr 在跑"
AGE=$(( $(date +%s) - $(stat -c %Y "$LATEST") ))
if (( AGE > 600 )); then
  warn "最新快照已 $((AGE/60)) 分钟，先手动打一份"
  node /opt/projectos/bin/dr-snapshot.cjs >/dev/null 2>&1 || warn "手动打快照失败，继续用现有最新"
  LATEST="$(readlink -f "$SRC_DB/latest")"
fi

# ---------- 2. 传输 ----------
TS="$(basename "$LATEST")"
log "推送快照 $TS → ${HOST}:${DEST}"
"${SSH[@]}" "mkdir -p '$DEST/db/$TS' '$DEST/files' '$DEST/config'"

rsync -a -e "$RSH" --delete "$LATEST/" "${USER_}@${HOST}:${DEST}/db/${TS}/"

log "同步附件（增量）"
rsync -a -e "$RSH" "$SRC_FILES/" "${USER_}@${HOST}:${DEST}/files/"

CFG="$(readlink -f "$SRC_CONFIG/latest.tar.gz" 2>/dev/null || true)"
if [[ -n "$CFG" && -f "$CFG" ]]; then
  log "同步配置包 $(basename "$CFG")"
  rsync -a -e "$RSH" "$CFG" "${USER_}@${HOST}:${DEST}/config/"
fi

# ---------- 3. 备机侧：指 latest、清旧 ----------
"${SSH[@]}" bash -s <<EOF
set -e
cd '$DEST/db'
ln -sfn '$TS' latest
ls -1 | grep -E '^[0-9]{8}-[0-9]{6}\$' | sort -r | tail -n +$((KEEP+1)) | xargs -r rm -rf
echo "备机快照数: \$(ls -1 | grep -cE '^[0-9]{8}-[0-9]{6}\$')"
du -sh '$DEST' | awk '{print "备机占用: "\$1}'
EOF

log "完成：$TS（备机 $DEST）"