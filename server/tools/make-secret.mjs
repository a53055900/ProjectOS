/**
 * 生成管理员凭据文件（安装向导调用）
 *
 * 用法：node make-secret.mjs <用户名> <明文密码> <输出文件>
 *
 * 为什么单独放一个脚本：密码必须 scrypt 派生后落盘，PowerShell 里算不了；
 * 安装包自带 node.exe，这里用同一套参数（N=32768,r=8,p=1,64字节）生成，
 * 保证与 server/src/auth/crypto.ts 的 verifyPassword 完全对得上。
 *
 * 生成的文件只含两行、不含明文密码；Windows 上靠目录 ACL 保护（ProgramData 默认仅管理员可读）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const [, , username, password, outFile] = process.argv
if (!username || !password || !outFile) {
  console.error('用法: node make-secret.mjs <用户名> <密码> <输出文件>')
  process.exit(2)
}

const COST = 1 << 15
const BLOCK_SIZE = 8
const PARALLELIZATION = 1
const KEY_LENGTH = 64
const MAX_MEMORY = 64 * 1024 * 1024

function derive(pw, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pw, salt, KEY_LENGTH, { N: COST, r: BLOCK_SIZE, p: PARALLELIZATION, maxmem: MAX_MEMORY }, (e, k) => (e ? reject(e) : resolve(k)))
  })
}

const salt = crypto.randomBytes(16)
const hash = await derive(password, salt)
const verifier = `scrypt$${COST}$${BLOCK_SIZE}$${PARALLELIZATION}$${salt.toString('base64url')}$${hash.toString('base64url')}`

const target = path.resolve(outFile)
fs.mkdirSync(path.dirname(target), { recursive: true })
// 先写临时文件再改名：中途断电不会留下半截凭据文件
const tmp = `${target}.tmp`
fs.writeFileSync(
  tmp,
  [
    '# 由安装向导自动生成，请勿外传。修改密码请用「工作台 › 个人信息 / 改密码」，',
    '# 或用 node tools/make-secret.mjs 重新生成后重启服务。',
    `PROJECTOS_ADMIN_USERNAME=${username}`,
    `PROJECTOS_ADMIN_PASSWORD_VERIFIER=${verifier}`,
    '',
  ].join('\n'),
  'utf8',
)
fs.renameSync(tmp, target)
try {
  fs.chmodSync(target, 0o600)
} catch {
  /* Windows 无 POSIX 位，忽略 */
}
console.log(`已写入 ${target}`)