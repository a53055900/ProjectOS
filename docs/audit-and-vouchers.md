# 付款凭证与操作留痕

## 一、付款必须带凭证

- 规则：`type = 付款` 的流水必须挂一个已上传成功的附件（`voucherFileId` 指向 `blobs.id`），
  否则服务端直接 400 `VOUCHER_REQUIRED`，不入账、不进人工成本。
- 卡点在服务端补丁 `server/patches/pay-proof.cjs`（preHandler），前端只是提前提示；
  改前端绕不过去。批量接口 `/labor-entries/batch` 也逐条校验。
- 允许的文件：图片 / PDF，单文件 20MB 内。上传走既有的 `/api/v1/blobs/upload`（内容寻址、自动去重）。
- 查看：分包用工流水行上的「凭证」按钮；blob 接口要带工作区与 CSRF 头，
  页面先用 fetch 取回再转 object URL，不用 `<img src>` 直连。

## 二、所有写操作留痕

- 补丁 `server/patches/audit-trail.cjs`，挂在 `onResponse`，覆盖全部 `/api/v1/*` 的
  POST / PUT / PATCH / DELETE。新增模块自动有留痕，不用逐表开发。
- 每条记录：操作人（员工姓名优先，其次账号）、时间（UTC 存储，页面按本地时区显示）、
  来源 IP（优先 `X-Forwarded-For`）、对象表与记录 id、动作、字段级 `before`/`after`。
- 删除类会存整行快照，删完还能查回原值。附件上传记录文件名、大小、类型。
- 设置同步（`settings`）标为 `sync`，页面默认折叠，避免每次开页的技术写入淹没业务操作。
- 留痕只增不改：页面没有编辑/删除入口，写库只 INSERT。

## 三、分包对账单（打印）

- 入口：分包用工每人卡片上的「对账单」，路由 `/print/labor/:subId`。
- A4 一页：抬头、分包信息、逐笔流水（含累计已付）、应付/已付/欠款与大写、
  对账说明、付款凭证缩略图（最多 4 张）、三方签字栏。
- 浏览器「打印 → 另存为 PDF」即为正式单据；页脚带单据编号与生成时间。

## 四、发布注意

- 新增列走 `server/src/db/registry.ts`，启动时 `migrate` 自动 `ALTER TABLE` 补齐。
- 后端改动需要 `cd server && npm run build` 后重传 `dist/index.cjs` + `patches/`，再重启服务。
- 发布仍走 `bash scripts/release.sh`，会顺带打源码包并归档到服务器 `releases/source/`。
