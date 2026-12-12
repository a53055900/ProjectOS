# 生产补丁层（kernel + patches）运维说明

线上后端是**内核 + 运行期补丁**两层：内核由 `server/src` 构建，补丁是只存在于服务器的增量代码。

```
/opt/projectos/server/
├── dist/index.cjs          # 内核（esbuild 单文件，2026-12-12 由 server/src 重建）
├── boot.cjs                # 启动入口，加载内核并逐个挂补丁
└── patches/
    ├── integrity.cjs       # 数据完整性（级联软删 / 上传校验）
    ├── business.cjs        # 业务状态机 / 库存流水 / 归档只读
    ├── access.cjs          # 项目级隔离 / 角色模板
    ├── security.cjs        # 安全加固
    ├── cost.cjs            # 成本与告警
    ├── activation.cjs      # 员工账号开通 / 改密策略
    ├── labor.cjs           # 人力冲突
    └── profile.cjs         # 个人信息中心（含登录记录）
```

systemd 的 `ExecStart` 指向 `boot.cjs`。补丁层现在**已纳入仓库**（`server/boot.cjs`、
`server/patches/*.cjs`），`deploy.sh` 会随之安装：升级时先保留服务器上的旧版本，
再用仓库版本覆盖，所以补丁也能走 code review 与回滚。回滚补丁：把对应 `.cjs` 改回备份或从
`boot.cjs` 的 `PATCHES` 列表里移除后 `systemctl restart projectos-api`。

## 内核已经和源码对齐（2026-12-12）

历史上 `dist/index.cjs` 曾比源码旧、靠手工改 dist 补功能（结算表就是这么补进去的）。
2026-12-12 已用 `server/src` 重新构建内核并切换，构建参数与 `server/package.json`
的 `build` 脚本一致（`--external:fastify --external:@fastify/* --external:better-sqlite3
--external:dayjs --external:xlsx`，**不能**用 `--packages=external`，否则 vue 解析不到）。

重建前做过等价性验证：新旧内核在同一份生产数据副本上，路由表 36 条完全一致、
表注册表逐字一致、46 个只读接口（全部资源列表 + 7 个聚合 + settings/workspaces/session）
响应逐字段一致，settlements 的增查改删全部通过。

以后改后端就是：改 `server/src` → `npm run build`（在 server 目录）→ 替换
`/opt/projectos/server/dist/index.cjs` → `systemctl restart projectos-api`。
备份命名 `dist/index.cjs.bak-<时间戳>`，回滚直接换回来。

## 2026-12-12 两次故障与处置

| 故障 | 根因 | 处置 |
| --- | --- | --- |
| 结算台账起 10 个页面白屏 | 内核编译自旧源码，注册表缺 `settlements` 表 → `/api/v1/settlements` 404；前端错误边界捕获后**不会随路由复位**，于是一个页面报错后所有页面都停在「页面渲染出错」 | 内核补回 `settlements` 表定义（与 `registry.ts` 一致）；`ErrorBoundary` 暴露 `reset()`，`App.vue` 监听 `route.fullPath` 复位；结算页加就地降级（加载失败只影响本页，可重试） |
| 个人信息页登录记录 / 改密入口静默失效 | `profile.cjs` 与内核都注册了 `POST /api/v1/auth/change-password`，Fastify 抛 `FST_ERR_DUPLICATED_ROUTE`，整个补丁装载失败，被 boot 的 try/catch 吞成一行 error | 补丁不再重复注册改密路由；新增 `register()` 查重（已有同名路由就跳过并告警），单个路由冲突不再拖垮整包 |

## 启动自检（新增）

`boot.cjs` 现在会：

1. 逐个装载补丁，失败时记录**完整堆栈**并汇总（不再只有一行 message）；
2. 核对关键路由是否存在（`app.hasRoute`）；
3. 监听端口后用真实请求探测通用资源路由（`404` = 注册表缺表），结果写进日志与
   `/var/lib/projectos/boot-report.json`；
4. 提供 `GET /health/patches`（需登录）查看补丁装载与探测结果。

自检不通过时打 `fatal` 日志。若希望「不完整就不许起来」，在 systemd 里加
`Environment=PROJECTOS_STRICT_BOOT=1`。

## 发布后验收

```bash
curl -s http://127.0.0.1:18083/health
cat /var/lib/projectos/boot-report.json          # status 应为 ok，8 个补丁全 true
journalctl -u projectos-api -n 50 | grep '\[boot\]'
```

前端改动必须 `npm run build` 后把 `dist/` 覆盖到 `/opt/projectos/frontend/`，
带 manifest 的页面用无痕窗口验证一次，避免 Service Worker 旧壳干扰。
## 前端「跟着项目刷新」的约定（2026-12-12）

全局当前项目存在 `app.settings.currentProjectId`，页面里改项目筛选的控件都写回它。
两条取数路线，写法不一样，别再混：

- **整表拉到前端再过滤**（人员、物料、问题、设备…）：用 `computed` 过滤数组，天然跟着变。
- **按项目从服务端取数**（员工日报 `reportService.byProject`、成本列表/汇总、售后工单）：
  必须 `watch(pid, load)`，否则切项目后只会重渲染旧数组。曾经的 bug 就是漏了这一句。

成本页这类有多次 `await` 的取数，进入时先记下 `target = pid.value`，每个 await 之后
比对一次，防止慢响应把上一个项目的数字盖回来。

## 网关限流与 429

nginx 对 `/api/v1/` 有限流（`limit_req_zone projectos_api`，2026-12-12 起 60r/s、burst 120，
原来是 30r/s / burst 60）。办公网多人共用一个出口 IP，额度是共享的：一个页面要拉十几条
1000 行列表，撞上就会被 nginx 直接拒成 429，前端表现为整页「页面渲染出错」。

前端 `fetchWithRetry` 现在对 429 也走退避重试（请求没进后端，重发安全）。如果再出现大面积
429，先看 `nginx` 的限流日志（`/var/log/nginx/error.log` 中 `limiting requests`），再考虑按
session 而不是按 IP 计数。
