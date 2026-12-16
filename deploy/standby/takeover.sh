#!/usr/bin/env bash
# ============================================================
#  备机接管（在【备机】上跑）
#
#  用法：
#    bash takeover.sh --check        # 只看收到的最新数据有多新，不动服务
#    sudo bash takeover.sh           # 恢复数据并起服务（会要求输入 YES）
#    sudo bash takeover.sh --config  # 顺带把配置包解到 /root/config-restore-*
#    sudo bash takeover.sh --no-data # 只起服务，不恢复数据（演练用）
#
#  它做的事：
#    1. 检查备机 inbox 里最新快照的新鲜度
#    2. 停 api / cron（备机平时就是停的，幂等）
#    3. 用 dr-restore 把最新快照 + 附件恢复到 /var/lib/projectos
#    4. 起 api / cron，等 /health = 200
#    5. 打印切换清单（改 DNS / 改客户端地址 / 通知）
#
#  前提：备机已用 install.sh 装好同版本（默认端口 18880/18882），
#        且 standby-sync.sh 已在往 /var/backups/projectos-inbox 推数据。
# ============================================================
set -euo pipefail

INBOX="${PROJECTOS_INBOX:-/var/backups/projectos-inbox}"
DATA_DIR="${PROJECTOS_DATA_DIR:-/var/lib/projectos}"
API_PORT="${PROJECTOS_API_PORT:-18083}"
CONF_DIR="${PROJECTOS_CONF_DIR:-/etc/projectos}"
COMPOSE="${PROJECTOS_COMPOSE:-/opt/projectos/container/docker-compose.yml}"
CHECK_ONLY=0; WITH_CONFIG=0; NO_DATA=0; STALE_MIN=30

C_OK=$'\033[1;32m'; C_WARN=$'\033[1;33m'; C_ERR=$'\033[1;31m'; C_OFF=$'\033[0m'
log()  { printf '%s[takeover]%s %s\n' "$C_OK" "$C_OFF" "$*"; }
warn() { printf '%s[takeover]%s %s\n' "$C_WARN" "$C_OFF" "$*" >&2; }
die()  { printf '%s[takeover]%s %s\n' "$C_ERR" "$C_OFF" "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_ONLY=1; shift ;;
    --config) WITH_CONFIG=1; shift ;;
    --no-data) NO_DATA=1; shift ;;
    --stale) STALE_MIN="$2"; shift 2 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done

[[ -d "$INBOX/db" ]] || die "备机 inbox 为空：$INBOX（先确认主机的 standby-sync.sh 在跑）"

SNAP="$(readlink -f "$INBOX/db/latest" 2>/dev/null || true)"
[[ -n "$SNAP" && -d "$SNAP" ]] || die "inbox 里没有 latest 快照"
TS="$(basename "$SNAP")"
AGE_MIN=$(( ( $(date +%s) - $(stat -c %Y "$SNAP") ) / 60 ))

log "备机数据：$TS（$AGE_MIN 分钟前）"
du -sh "$INBOX" 2>/dev/null | awk '{print "  inbox 占用: "$1}'
du -sh "$INBOX/files/uploads" 2>/dev/null | awk '{print "  附件:  "$1}' || true
ls -lh "$SNAP"/*.db.gz 2>/dev/null | awk '{print "  "$9" "$5}' || true

if (( AGE_MIN > STALE_MIN )); then
  warn "数据已经 $AGE_MIN 分钟没更新（阈值 ${STALE_MIN} 分钟），主备同步可能断了。"
  warn "继续接管会丢掉这 $AGE_MIN 分钟的数据；确认要接就加 --stale 9999。"
  (( CHECK_ONLY )) && exit 2
  (( AGE_MIN > 9999 )) || exit 3
fi
(( CHECK_ONLY )) && { log "检查完毕，未改动任何服务"; exit 0; }

echo
cat <<EOF
即将在【本机（备机）】执行接管：
  数据    $(if (( NO_DATA )); then echo "不恢复（--no-data）"; else echo "恢复到快照 $TS + 补回附件"; fi)
  配置    $([[ $WITH_CONFIG -eq 1 ]] && echo "解到 /root/config-restore-* 供人工确认" || echo "不动")
  数据目录 ${DATA_DIR}（现有库会先移到 ${DATA_DIR}.pre-restore-<时间>）
  服务    启 api / cron，等待 /health=200
EOF
if [[ "${CONFIRM:-}" != "YES" ]]; then
  read -r -p "输入 YES 继续：" ans
  [[ "$ans" == "YES" ]] || { echo "已取消"; exit 0; }
fi

# ---------- 1. 停写 ----------
log "停止 api / cron（若在跑）…"
docker compose -f "$COMPOSE" stop api cron >/dev/null 2>&1 || true

# ---------- 2. 恢复数据 ----------
if (( ! NO_DATA )); then
  RESTORE=/opt/projectos/bin/dr-restore.sh
  [[ -f "$RESTORE" ]] || die "找不到 $RESTORE"
  mkdir -p "$DATA_DIR" "$DATA_DIR/uploads" "$DATA_DIR/thumbs"
  log "恢复数据库与附件…"
  set +e
  CONFIRM=YES PROJECTOS_DR_ROOT="$INBOX" PROJECTOS_DATA_DIR="$DATA_DIR" \
    bash "$RESTORE" db latest --files
  rc=$?
  set -e
  if (( rc != 0 )); then
    # dr-restore 起服务那一步可能失败（备机没有 systemd、或容器还没建），数据本身已恢复
    if [[ -f "$DATA_DIR/projectos.db" ]]; then
      warn "dr-restore 退出码 $rc（多发生在起服务阶段），数据已落盘，继续由本脚本拉起服务"
    else
      die "恢复失败：$DATA_DIR 里没有 projectos.db，别继续"
    fi
  fi
fi

# ---------- 3. 起服务 ----------
log "启动服务…"
docker compose -f "$COMPOSE" up -d api cron

ok=0
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${API_PORT}/health" 2>/dev/null | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 2
done
(( ok )) || die "API 未健康：docker logs --tail 120 projectos-api"

# ---------- 4. 配置包（可选） ----------
if (( WITH_CONFIG )); then
  PKG="$(ls -1t "$INBOX"/config/*.tar.gz 2>/dev/null | head -1 || true)"
  if [[ -n "$PKG" ]]; then
    log "解配置包到暂存目录…"
    PROJECTOS_DR_ROOT="$INBOX" bash /opt/projectos/bin/dr-restore.sh stage-config "$PKG"
    warn "确认后再覆盖：cp -a /root/config-restore-*/etc/projectos/. $CONF_DIR/ && docker restart projectos-api"
  else
    warn "没有配置包，跳过"
  fi
fi

# ---------- 5. 切换清单 ----------
IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
[[ -n "$IP" && "$IP" != 169.254.* ]] || IP="$(hostname -I | awk '{print $1}')"

echo
log "接管完成 ✅  本机入口：https://${IP}:18882"
cat <<EOF

接下来必须手动做（脚本代替不了）：
  1. 把访问入口切到这台：有域名改 DNS A 记录（TTL 提前调到 60s）；没域名就改客户端书签/快捷方式
  2. 证书：若本机 IP 与原机不同，浏览器会报证书名不匹配 → 点「继续访问」，或用同一 CA 重签（CA 在 ${CONF_DIR}/pki）
  3. 原机还在跑的话，先把它停掉再对外，否则两边都会被写，数据会分叉
  4. 通知使用的人：新地址、可能丢的几分钟数据（快照时间 $TS）
  5. 原机修好后不要直接启回来，先确认它上面的数据比这台旧，再从这台反向同步

验证：
  curl -s http://127.0.0.1:${API_PORT}/health
  登录后抽查：最近项目进度、库存余额、一张现场照片能不能打开
EOF