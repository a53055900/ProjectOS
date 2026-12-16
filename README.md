# ProjectOS · 工程项目中台

面向弱电工程 / 系统集成项目的全生命周期施工管理系统。覆盖项目立项、合同与客户、成本与采购、材料与设备库存、进度与延期、验收与变更、风险与问题、报表中心等环节；前端可本地离线运行，后端提供 Fastify + SQLite 服务与鉴权，配套完整的容器化部署与灾备脚本。

## 目录结构

```
.
├── src/              # 前端主程序（Vue 3 + TypeScript）
├── server/           # 后端服务（Fastify 5 + better-sqlite3）
├── server-patches/   # 服务端补丁层
├── scripts/          # 构建、发布、冒烟检查、CI 脚本
├── deploy/           # 部署编排：container / dr（灾备）/ uptime-kuma
├── docs/             # 设计、发布、审计等文档
├── public/           # 静态资源与品牌素材
├── ui-design-runs/   # UI 设计稿与产出记录
├── deploy.sh         # 旧版一键部署脚本（开发环境参考）
└── UBUNTU-DEPLOYMENT.md
```

## 技术栈

- 前端：Vue 3、TypeScript、Vite 6、Pinia、Vue Router、Tailwind CSS 4、ECharts、Dexie（IndexedDB）
- 后端：Node.js 22、Fastify 5、better-sqlite3、scrypt 口令校验与登录限流
- 质量：Vitest（前端 happy-dom / fake-indexeddb，后端注入式接口测试）、ESLint、Prettier、vue-tsc 类型检查
- 部署：Ubuntu 24.04 + systemd / Docker Compose，CI 见 `.github/workflows/`

## 主要模块

项目总览与详情、任务与进度、延期分析、合同与客户、成本与采购、材料与设备库存、分包与员工、验收、变更、风险与问题、文档与照片、报表中心、系统设置。

## 界面截览

以下截图取自本地演示实例（脱敏示例数据，非生产业务数据），由当前 `main` 分支构建产出，随版本更新同步替换。

| 工作台概览（待我处理 / 经营预警） | 项目管理 |
| --- | --- |
| ![工作台概览](docs/screenshots/01-dashboard.jpg) | ![项目管理](docs/screenshots/02-projects.jpg) |

| 项目详情（驾驶舱 / 健康度 / 成本） | 施工任务 |
| --- | --- |
| ![项目详情](docs/screenshots/03-project-detail.jpg) | ![施工任务](docs/screenshots/04-tasks.jpg) |

| 进度甘特 | 项目成本 |
| --- | --- |
| ![进度甘特](docs/screenshots/05-schedule.jpg) | ![项目成本](docs/screenshots/06-costs.jpg) |

| 库存中心（物料档案 / 条码） | 设备台账 |
| --- | --- |
| ![库存中心](docs/screenshots/07-materials.jpg) | ![设备管理](docs/screenshots/08-devices.jpg) |

| 合同与回款（应收账龄） | 客户管理 |
| --- | --- |
| ![合同与回款](docs/screenshots/09-contracts.jpg) | ![客户管理](docs/screenshots/10-customers.jpg) |

| 数据分析（多维汇总） | 报表中心 |
| --- | --- |
| ![数据分析](docs/screenshots/11-analytics.jpg) | ![报表中心](docs/screenshots/12-reports.jpg) |

| 系统设置（公司信息 / 单据统计抬头） | |
| --- | --- |
| ![系统设置](docs/screenshots/13-settings.jpg) | |

全部原图见 `docs/screenshots/`。

## 本地运行

```sh
npm install
npm run dev        # 前端开发服务
npm run verify     # 类型检查 + Lint + 单元测试
npm run build      # 生产构建
npm run serve      # 本地预览构建产物
```

后端服务：

```sh
cd server
npm install
npm run dev        # tsx watch
npm run build && npm start
```

## 部署与运维

- 生产部署以 `UBUNTU-DEPLOYMENT.md`、`docs/release-checklist.md` 为准；`scripts/build-release.sh` 在目标平台构建（`better-sqlite3` 为原生模块）。
- 容器编排见 `deploy/container/`（api / nginx / cron），含切换与一键回滚脚本。
- 灾备见 `deploy/dr/`：快照、配置包、恢复与演练校验。
- 监控见 `deploy/uptime-kuma/`。
- 管理员凭据只以 scrypt 校验值形式存放于 `/etc/projectos/secret.env`（0600），服务默认仅绑定 `127.0.0.1`。

## 说明

仓库不含真实生产凭据与业务数据库（`*.db`、`.env`、构建产物均已忽略）；`server/test` 中的口令仅为测试用例。

## 代码同步

云主机开发目录已配置提交后自动推送：`main` 分支的每次 `git commit` 都会在后台推送到 `origin`，日志见 `.git/github-sync.log`。未提交的改动不会同步，改动完成后请正常提交。
