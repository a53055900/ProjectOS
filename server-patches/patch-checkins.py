#!/usr/bin/env python3
"""给 /opt/projectos/server/dist/index.cjs 增加 checkins 表与员工权限映射（幂等）"""
import shutil, sys, time

PATH = '/opt/projectos/server/dist/index.cjs'
src = open(PATH, encoding='utf-8').read()

if '"checkins"' in src:
    print('already patched')
    sys.exit(0)

TABLE_SNIPPET = '''      {
        name: "checkins",
        resource: "checkins",
        tier: "T4",
        indexes: [["employeeId"], ["kind"], ["date"], ["projectId"], ["at"]],
        cols: [
          t("employeeId"),
          t("kind"),
          t("projectId"),
          t("date"),
          t("at"),
          r("latitude"),
          r("longitude"),
          r("accuracy"),
          t("address"),
          t("photoId"),
          t("remark"),
          t("device")
        ]
      }
'''

anchor = '      }\n    ];\n    TABLE_BY_NAME = new Map(TABLES.map((d) => [d.name, d]));'
count = src.count(anchor)
if count != 1:
    print(f'anchor count={count}, abort')
    sys.exit(1)

src = src.replace(anchor, '      },\n' + TABLE_SNIPPET + '    ];\n    TABLE_BY_NAME = new Map(TABLES.map((d) => [d.name, d]));', 1)

mod_anchor = '  photos: "photo",\n'
if mod_anchor not in src:
    print('module anchor missing')
    sys.exit(1)
src = src.replace(mod_anchor, mod_anchor + '  checkins: "report",\n', 1)

bak = PATH + '.bak-checkins-' + time.strftime('%H%M%S')
shutil.copy2(PATH, bak)
open(PATH, 'w', encoding='utf-8').write(src)
print('patched, backup', bak)
