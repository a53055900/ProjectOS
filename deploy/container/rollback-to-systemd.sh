#!/usr/bin/env bash
# 全量回滚到容器化第一阶段之前：
#   API -> systemd(projectos-api)，边缘 -> 宿主 Nginx，维护任务 -> 宿主 cron
# 数据/代码/证书路径从未改变，回滚不丢数据。
set -euo pipefail
cd /opt/projectos/container

echo "[1/5] 停止并移除 compose 容器（api/nginx/cron）"
docker compose down --remove-orphans || true

echo "[2/5] 恢复宿主 cron 片段"
LATEST=$(ls -t /root/projectos-maintenance.disabled-* 2>/dev/null | head -1 || true)
if [ -n "${LATEST:-}" ] && [ ! -f /etc/cron.d/projectos-maintenance ]; then
  install -m 644 -o root -g root "$LATEST" /etc/cron.d/projectos-maintenance
  echo "  已从 $LATEST 恢复 /etc/cron.d/projectos-maintenance"
else
  echo "  无需恢复（片段已存在或无备份）"
fi

echo "[3/5] 启动宿主 Nginx"
systemctl enable nginx >/dev/null 2>&1 || true
systemctl start nginx

echo "[4/5] 启动 systemd API"
systemctl enable projectos-api >/dev/null 2>&1 || true
systemctl restart projectos-api

echo "[5/5] 探活"
CODE=""
for i in $(seq 1 25); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18083/health || true)
  [ "$CODE" = "200" ] && break
  sleep 1
done
echo "  api 18083/health = $CODE"
curl -sk -o /dev/null -w '  nginx https 18882/health = %{http_code}\n' https://127.0.0.1:18882/health || true

if [ "$CODE" != "200" ]; then
  echo "!! API 回滚后仍异常，查看：journalctl -u projectos-api -n 60 --no-pager"
  journalctl -u projectos-api -n 40 --no-pager || true
  exit 1
fi
echo "ROLLBACK_OK $(date '+%F %T')"
