#!/usr/bin/env node
// 工程项目中台 · 组装自包含 macOS .app
// 用法: node scripts/pack-mac.mjs
// 产物: release/工程项目中台.app （双击即运行，无需 npm install）

import { cp, mkdir, writeFile, chmod, rm, readFile, copyFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const SCRIPTS = join(ROOT, 'scripts')
const RELEASE = join(ROOT, 'release')
const APP = join(RELEASE, '工程项目中台.app')
const CONTENTS = join(APP, 'Contents')
const MACOS = join(CONTENTS, 'MacOS')
const RESOURCES = join(CONTENTS, 'Resources')
const RES_DIST = join(RESOURCES, 'dist')

if (!existsSync(DIST)) {
  console.error('❌ 未找到 dist/，请先执行 npm run build')
  process.exit(1)
}

// 清掉旧包，保证干净
if (existsSync(APP)) await rm(APP, { recursive: true, force: true })

await mkdir(MACOS, { recursive: true })
await mkdir(RESOURCES, { recursive: true })

// 1) 复制构建产物
await cp(DIST, RES_DIST, { recursive: true })
console.log('✓ 已复制构建产物到 .app/Contents/Resources/dist')

// 2) 复制静态服务器
await cp(join(SCRIPTS, 'serve.mjs'), join(RESOURCES, 'serve.mjs'))
console.log('✓ 已复制 serve.mjs')

// 2.2) 复制原生 WebView 窗口脚本 (JXA，无需编译)
await cp(join(SCRIPTS, 'webview.js'), join(RESOURCES, 'webview.js'))
console.log('✓ 已复制 webview.js')

// 2.5) 打包自带 node 二进制（使 .app 完全自包含，双击不依赖系统 PATH）
const nodeSrc = realpathSync(execSync('command -v node', { encoding: 'utf8' }).trim())
if (nodeSrc && existsSync(nodeSrc)) {
  const nodeDst = join(MACOS, 'node')
  await copyFile(nodeSrc, nodeDst)
  await chmod(nodeDst, 0o755)
  console.log('✓ 已内置 node 二进制 -> MacOS/node（.app 自包含，双击即可运行）')
} else {
  console.warn('⚠️ 未找到 node，.app 将依赖系统 node（双击可能因 PATH 问题失败）')
}

// 3) 写入启动器（与 scripts/launch.sh 同源，可执行）
const launchSrc = await readFile(join(SCRIPTS, 'launch.sh'), 'utf8')
const launchPath = join(MACOS, 'launch')
await writeFile(launchPath, launchSrc, { mode: 0o755 })
await chmod(launchPath, 0o755)
console.log('✓ 已写入 MacOS/launch 并赋予可执行权限')

// 4) Info.plist
const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>工程项目中台</string>
  <key>CFBundleDisplayName</key>
  <string>工程项目中台</string>
  <key>CFBundleIdentifier</key>
  <string>com.projectos.desktop</string>
  <key>CFBundleVersion</key>
  <string>0.1.0</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>launch</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>CFBundleGetInfoString</key>
  <string>工程项目中台 · 项目全生命周期施工管理系统（本地离线）</string>
</dict>
</plist>
`
await writeFile(join(CONTENTS, 'Info.plist'), infoPlist)
console.log('✓ 已写入 Info.plist')

// 5) PkgInfo
await writeFile(join(CONTENTS, 'PkgInfo'), 'APPL????')
console.log('✓ 已写入 PkgInfo')

console.log(`\n🎉 打包完成：${APP}`)
console.log('   双击「工程项目中台.app」即可在本地运行（无需联网、无需安装）。')
console.log('   已内含：上传照片修复（项目影像页点「上传」弹 macOS 原生文件框）。')

// 6) ad-hoc 自签名（本机有效；注意：无苹果开发者公证，Gatekeeper 仍可能拦双击）
try {
  execSync(`codesign --force --deep --sign - "${APP}"`, { stdio: 'inherit' })
  console.log('✓ 已自签名 (ad-hoc)')
} catch (e) {
  console.warn('⚠️ 自签名失败（不影响使用）')
}

// 7) Gatekeeper 放行指引（固化进输出，避免反复解释）
console.log('\n────────────────────────────────────────────')
console.log('⚠️  本 .app 未做苹果公证，macOS 会拦截「双击启动」')
console.log('   首次打开请用下面任一方式放行（只需一次）：')
console.log('')
console.log('   【方式A · 一劳永逸】终端执行（输开机密码）：')
console.log('     sudo spctl --global-disable')
console.log('     之后本机所有未签名 app 双击都能开。')
console.log('')
console.log('   【方式B · 单次】右键 .app → 打开 → 打开')
console.log('     系统记住信任后，本次双击即正常。')
console.log('')
console.log('   若仍提示「已损坏」：')
console.log('     xattr -dr com.apple.quarantine "' + APP + '"')
console.log('────────────────────────────────────────────')
