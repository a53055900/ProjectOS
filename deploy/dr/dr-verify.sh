#!/usr/bin/env bash
# 灾备产物隔离演练：解压最新 DB 快照到 /tmp 校验，比对附件数，检查配置包内容。不触碰生产数据。
set -euo pipefail
DR=/var/backups/projectos-dr
SNAP="$(readlink -f "$DR/db/latest")"
T=/tmp/dr-restore-test
rm -rf "$T"
mkdir -p "$T"

echo "使用快照: $SNAP"
for gz in "$SNAP"/*.db.gz; do
  gunzip -c "$gz" > "$T/$(basename "$gz" .gz)"
done

cat > "$T/v.cjs" <<'EOF'
const Database = require('/opt/projectos/server/node_modules/better-sqlite3')
const dir = '/tmp/dr-restore-test'
const map = {
  'projectos.db': ['projects', 'tasks', 'photos'],
  'auth.db': ['auth_sessions', 'employee_accounts'],
}
for (const [f, tables] of Object.entries(map)) {
  const db = new Database(`${dir}/${f}`, { readonly: true })
  const ok = db.pragma('integrity_check', { simple: true })
  const rows = {}
  for (const t of tables) rows[t] = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c
  console.log(`  ${f}: integrity=${ok}`, JSON.stringify(rows))
  if (ok !== 'ok') process.exitCode = 1
  db.close()
}
EOF
/usr/bin/node "$T/v.cjs"

echo "== 附件文件数（源 vs 备份） =="
printf "  uploads 源=%s 备=%s\n" "$(find /var/lib/projectos/uploads -type f | wc -l)" "$(find "$DR/files/uploads" -type f | wc -l)"
printf "  thumbs  源=%s 备=%s\n" "$(find /var/lib/projectos/thumbs -type f | wc -l)" "$(find "$DR/files/thumbs" -type f | wc -l)"

echo "== 配置包关键条目 =="
tar -tzf "$DR/config/latest.tar.gz" | grep -E \
  "etc/projectos/secret.env|etc/nginx/ssl/projectos.key|opt/projectos/container/docker-compose.yml|opt/projectos/bin/dr-(snapshot|restore|config)" \
  | sort -u | sed 's/^/  /'

rm -rf "$T"
echo "DRILL_OK"
