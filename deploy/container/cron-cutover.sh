#!/usr/bin/env bash
# 维护 cron 切换：宿主 /etc/cron.d/projectos-maintenance -> projectos-cron 容器
# 切换前用一次性容器实跑 make-thumbs 与 backup-db；切换后轮询确认整分钟任务真实触发。
# 任何一步失败：停 cron 容器并把宿主 cron 片段装回 /etc/cron.d。
set -euo pipefail
cd /opt/projectos/container
TS=$(date +%Y%m%d-%H%M%S)
LOG=/var/log/projectos-cron-cutover.log
exec > >(tee -a "$LOG") 2>&1

restore_host_cron() {
  echo "!! 切换失败/未观察到调度，恢复宿主 cron"
  docker compose stop cron >/dev/null 2>&1 || true
  docker compose rm -f cron >/dev/null 2>&1 || true
  local latest
  latest=$(ls -t /root/projectos-maintenance.disabled-* 2>/dev/null | head -1 || true)
  if [ -n "${latest:-}" ] && [ ! -f /etc/cron.d/projectos-maintenance ]; then
    install -m 644 -o root -g root "$latest" /etc/cron.d/projectos-maintenance
    echo "  已从 $latest 恢复 /etc/cron.d/projectos-maintenance"
  fi
}

echo "===== $(date '+%F %T') cron 容器化切换开始 ====="

echo "[1/6] 构建 cron 镜像"
docker compose build cron

echo "[2/6] 一次性容器验证维护脚本（与生产同一挂载/原生模块）"
echo "--- make-thumbs ---"
docker compose run --rm --no-deps cron /usr/local/bin/node /opt/projectos/bin/make-thumbs.cjs
echo "--- backup-db ---"
docker compose run --rm --no-deps cron /usr/local/bin/node /opt/projectos/bin/backup-db.cjs

echo "[3/6] 移走宿主 cron 片段（保留到 /root，可回滚）"
if [ -f /etc/cron.d/projectos-maintenance ]; then
  mv /etc/cron.d/projectos-maintenance "/root/projectos-maintenance.disabled-$TS"
  echo "  -> /root/projectos-maintenance.disabled-$TS"
fi

echo "[4/6] 修正容器任务文件属主/权限"
# cron 只加载 root 属主、且非 group/other 可写的 /etc/cron.d 文件；
# 打包解包常把属主带成业务 uid，会导致 crond 静默忽略（WRONG FILE OWNER）。
chown root:root cron/projectos-cron
chmod 644 cron/projectos-cron

echo "[5/6] 启动 cron 容器"
docker compose up -d cron
sleep 3
docker ps --filter name=projectos-cron --format '{{.Names}} | {{.Image}} | {{.Status}}'

echo "[6/6] 轮询最多 120s，确认 crond 按分钟触发 ..."
ok=0
for i in $(seq 1 20); do
  sleep 6
  if docker logs projectos-cron 2>&1 | grep -qE "skip=|made="; then
    ok=1; break
  fi
done

if [ "$ok" != "1" ]; then
  echo "!! 未观察到周期任务输出，最近日志："
  docker logs projectos-cron --tail 40 2>&1 || true
  restore_host_cron
  exit 1
fi

echo "CRON_TRIGGER_OK"
docker logs -t projectos-cron 2>&1 | grep -E "thumbs:|backup|cleanup" | tail -6
echo "===== CRON_CUTOVER_OK $(date '+%F %T') ====="
