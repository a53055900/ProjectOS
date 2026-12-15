#!/usr/bin/env node
// 工程项目中台 · Windows 打包脚本
// 组装一个自包含目录：node.exe + serve.mjs + dist + 启动脚本，无需安装 Node。
import { cp, mkdir, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(__dirname, '..')
const SCRIPTS = join(ROOT, 'scripts')
const DIST = join(ROOT, 'dist')
const OUT = join(ROOT, 'release', '工程项目中台-windows')
const NODE_EXE = join(SCRIPTS, 'node-win', 'node.exe')

if (!existsSync(DIST)) {
  console.error('✗ 未找到 dist/，请先运行 npm run build')
  process.exit(1)
}
if (!existsSync(NODE_EXE)) {
  console.error('✗ 缺少 Windows 运行时 scripts/node-win/node.exe，请先下载放置')
  process.exit(1)
}

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })

await cp(NODE_EXE, join(OUT, 'node.exe'))
console.log('✓ node.exe (内置 Windows 运行时)')

await cp(join(SCRIPTS, 'serve.mjs'), join(OUT, 'serve.mjs'))
console.log('✓ serve.mjs (零依赖静态服务器)')

await cp(DIST, join(OUT, 'dist'), { recursive: true })
console.log('✓ dist (构建产物)')

await cp(join(SCRIPTS, 'start.bat'), join(OUT, 'start.bat'))
await cp(join(SCRIPTS, 'stop.bat'), join(OUT, 'stop.bat'))
console.log('✓ start.bat / stop.bat')

const readme = `工程项目中台 · Windows 版（本地离线运行）
========================================

【怎么用】
1. 把整个「工程项目中台-windows」文件夹拷到目标 Windows 电脑。
2. 双击 start.bat —— 会自动起本地服务，并用 Chrome/Edge 无边框窗口打开应用。
   - 若没装 Chrome/Edge，会自动用系统默认浏览器打开（功能一样，只是有地址栏）。
3. 关闭 start.bat 弹出的黑窗口 = 停止服务；或双击 stop.bat 停止。

【数据】
- 数据存在本机浏览器的 IndexedDB，完全离线，不上传任何服务器。
- 换电脑时，在应用内「设置」页用备份/导出功能导出，再到新电脑导入即可。

【注意】
- 本包已内置 node.exe，无需安装 Node.js。
- 若从网上下载解压后，双击 node.exe / start.bat 被 Windows SmartScreen 拦，
  点「仍要运行 / 更多信息 → 仍要运行」即可（node.exe 为 Node.js 官方签名二进制）。
- 同一台电脑多次运行会复用 127.0.0.1:4173，不会冲突。

【目录结构】
  node.exe        内置 Node 运行时
  serve.mjs       本地静态服务器
  dist/           应用构建产物
  start.bat       启动器（双击即用）
  stop.bat        停止服务
`

await writeFile(join(OUT, 'README.txt'), readme, 'utf8')
console.log('✓ README.txt')

console.log(`\n🎉 Windows 包完成：${OUT}`)
console.log('   双击 start.bat 即可运行（无需联网、无需安装 Node）。')
