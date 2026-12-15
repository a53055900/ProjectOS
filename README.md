# ProjectOS · 工程项目中台

面向弱电工程 / 系统集成项目的全生命周期施工管理系统。覆盖项目立项、合同、成本、材料、分包、进度、验收、售后、设备库存等环节，支持本地离线 H5 运行，也可部署为前后端一体的服务端版本。

## 目录结构

```
.
├── src/            # 前端主程序（Vue 3 + TypeScript）
├── server/         # 后端服务（Fastify + SQLite）
├── scripts/        # 构建、打包、本地服务启动脚本
├── docs/           # 设计与方案文档
├── deploy.sh       # 旧版一键部署脚本（仅供开发环境参考）
├── UBUNTU-DEPLOYMENT.md   # Ubuntu 生产部署说明
└── archive/        # 历史版本归档
    └── 2026-09-16-前端源码/   # 早期纯前端版本（含各阶段审查与交付报告）
```

## 技术栈

- 前端：Vue 3、TypeScript、Vite 6、Pinia、Vue Router、Tailwind CSS 4、ECharts、Dexie（IndexedDB）
- 后端：Node.js 22、Fastify 5、better-sqlite3、scrypt 口令校验
- 测试：Vitest（前端 happy-dom / fake-indexeddb，后端注入式接口测试）
- 部署：Ubuntu 24.04 + systemd，CI 见 `.github/workflows/ubuntu-release.yml`

## 主要模块

项目总览与详情、任务、进度与延期、合同与客户、成本与采购、材料与设备库存、分包与员工、验收、变更、风险与问题、文档与照片、报表中心、系统设置。

## 本地运行

```sh
npm install
npm run dev          # 前端开发服务
npm run build        # 类型检查 + 生产构建
npm run test         # 单元测试
npm run serve        # 构建产物本地预览
```

后端服务：

```sh
cd server
npm install
npm run dev          # 开发模式（tsx watch）
npm run build && npm start
```

## 部署

生产部署以 `UBUNTU-DEPLOYMENT.md` 为准：

1. 在 Ubuntu 22/24 上执行 `./scripts/build-release.sh` 构建发布包（`better-sqlite3` 为原生模块，需在目标平台构建）。
2. 管理员凭据写入 `/etc/projectos/secret.env`（权限 0600），只保存 scrypt 校验值，不落明文。
3. 服务仅绑定 `127.0.0.1`，对外通过 SSH 隧道或经评审的反向代理暴露。
4. 数据目录 `/var/lib/projectos` 独立于发布目录，升级前备份。

## 说明

- `archive/` 下为 2026-09-16 的前端源码快照，仅作历史留存，依赖与构建方式以该目录内 `package.json` 为准。
- 仓库内不含任何真实生产凭据；`server/test` 中的口令仅为测试用例。
