# 发布清单（每次上线照做）

代码改动、补丁改动、配置改动，都算一次发布。发布只有一条命令：

```bash
bash scripts/release.sh        # 门禁 → 前端/后端构建 → 打源码包 → 上传 → 部署 → 健康检查
```

这条命令现在一条龙跑完，不用再手工 tar + sftp：

- 后端会一起构建（`server: npm run build`），把 `dist/index.cjs`、`boot.cjs`、`patches/` 打成一个包上传；
- 远端先备份旧的 `dist/index.cjs` 与 `boot.cjs` 到 `/opt/projectos/server/backup/<时间戳>/`（留最近 3 份）；
- 重启后轮询 `http://127.0.0.1:18083/health`，25 秒内拿不到 200 就自动回滚并打印 `journalctl` 末尾 40 行；
- 健康才归档源码包并校验 sha256，然后清理远端临时包。

只发前端：`bash scripts/release.sh --fe-only`（不动后端）；只打包：`bash scripts/release.sh --pack`。

## 为什么必须带着源码包

线上跑的是构建产物（`/opt/projectos/frontend` 的 hash 资源 + `/opt/projectos/server/dist/index.cjs`）。
构建产物没法读、没法改、也没法在别的机器上重编。真出事（回滚、换服务器、代码丢失、跟客户交付）时，
只有源码包能救。所以规则是：**只发 dist 不发源码 = 不算发布完**。

## 源码包里有什么

- `src/`、`server/src/`、`server/patches/`、`server/boot.cjs`：前端、后端、补丁层全部源码
- `public/`、`docs/`、`scripts/`、`deploy.sh`、`UBUNTU-DEPLOYMENT.md`：配套
- 构建配置与锁文件：`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts` 等
- `VERSION.txt`：版本号、Git 提交、工作区是否干净、重建与部署步骤

不含 `node_modules`、`dist`、`.git`，所以只有 1.3 MB 左右。

## 产物落在哪

| 位置 | 路径 | 用途 |
| --- | --- | --- |
| 构建机 | `dist-release/source/` | 当次发布留档（已 gitignore） |
| 服务器 | `/opt/projectos/releases/source/` | 灾备，保留最近 10 份，带 `.sha256` |

## 手工补打（只打包不发布）

```bash
bash scripts/release.sh --pack
# 或
bash scripts/pack-source.sh
```

## 恢复一套干净环境

```bash
tar xzf ProjectOS-源码-*.tar.gz && cd ProjectOS-源码-*
npm ci && npm run build
cd server && npm ci && npm run build
sudo bash ../deploy.sh          # 数据目录 /var/lib/projectos 不动
```
