#!/usr/bin/env bash
# 边缘 Nginx 切换：宿主 nginx -> projectos-nginx 容器（host 网络，端口/配置不变）
# 失败自动把宿主 Nginx 拉回。API 容器与数据不受影响。
set -euo pipefail
cd /opt/projectos/container
TS=$(date +%Y%m%d-%H%M%S)
LOG=/var/log/projectos-nginx-cutover.log
exec > >(tee -a "$LOG") 2>&1

echo "===== $(date '+%F %T') Nginx 容器化切换开始 ====="

echo "[1/6] 备份宿主 /etc/nginx"
tar czf "/root/nginx-pre-container-$TS.tgz" -C /etc nginx
echo "  -> /root/nginx-pre-container-$TS.tgz"

echo "[2/6] 构建 Nginx 镜像"
docker compose build nginx

echo "[3/6] 容器内 nginx -t 配置预检（不占端口）"
docker compose run --rm --no-deps nginx nginx -t

rollback_nginx() {
  echo "!! 切换失败，回滚到宿主 Nginx"
  docker compose stop nginx >/dev/null 2>&1 || true
  docker compose rm -f nginx >/dev/null 2>&1 || true
  systemctl enable nginx >/dev/null 2>&1 || true
  systemctl start nginx || true
  sleep 2
  curl -sk -o /dev/null -w '  回滚后 https /health -> %{http_code}\n' https://127.0.0.1:18882/health || true
}
trap rollback_nginx ERR

echo "[4/6] 停止宿主 Nginx（单元保留，验证通过后再 disable）"
systemctl stop nginx

echo "[5/6] 启动 Nginx 容器"
docker compose up -d nginx
sleep 3

echo "[6/6] 本机验证"
H=$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:18882/health || true)
R=$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:18882/ || true)
L=$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:18882/login.html || true)
echo "  /health=$H  /=$R  /login.html=$L"
[ "$H" = "200" ] || { echo "health 非 200"; exit 1; }
{ [ "$R" = "302" ] || [ "$R" = "200" ]; } || { echo "首页状态异常"; exit 1; }
[ "$L" = "200" ] || { echo "登录页异常"; exit 1; }

systemctl disable nginx >/dev/null 2>&1 || true
trap - ERR

echo "== 容器状态 =="
docker ps --filter name=projectos-nginx --format '{{.Names}} | {{.Image}} | {{.Status}}'
echo "===== NGINX_CUTOVER_OK $(date '+%F %T') ====="
