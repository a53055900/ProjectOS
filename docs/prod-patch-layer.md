# 生产补丁层（kernel + patches）运维说明

线上后端不是 `server/src` 直接编译出来的那一份，而是**内核 + 运行期补丁**：

```
/opt/projectos/server/
├── dist/index.cjs          # 内核（esbuild 单文件，2026-12-10 构建，禁止随便重建）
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

systemd 的 `ExecStart` 指向 `boot.cjs`。回滚补丁：把对应 `.cjs` 改回备份或从
`boot.cjs` 的 `PATCHES` 列表里移除后 `systemctl restart projectos-api`。

## 为什么不能直接重建内核

`dist/index.cjs` 里累积了若干只存在于现场、没有进 git 的修正（空 body 容忍等）。
用 `server/src` 重新构建虽然能覆盖大部分功能，但会丢掉这些修正，因此日常只做
「补丁层 + 前端构建」的增量发布。**内核与源码的表注册表需要人工保持一致**：
`server/src/db/registry.ts` 里的表必须同样存在于内核中，否则对应资源接口直接 404。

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