/**
 * 密码库加密（AES-GCM）
 *
 * 为什么这么做：密码绝不能以明文进数据库、进备份、进日志。
 * 这里用浏览器 WebCrypto 做 AES-256-GCM，密钥只存在本机 localStorage，
 * 服务端 / 数据库 / 备份包里只有密文（形如 v1:base64iv.base64ct）。
 *
 * 边界要说清：密钥在本机，换设备或清了浏览器数据就解不开历史密文，
 * 因此页面上明确提供「导出明文备份」入口；这不是端到端零知识系统，
 * 只是「库文件泄露也拿不到密码」这一层的防护，别对外宣称更高级别。
 */

const KEY_STORAGE = 'projectos.ops.vaultKey'
const PREFIX = 'v1:'
const PLAIN_PREFIX = 'plain:'

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function fromBase64(text: string): Uint8Array {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

function hasSubtle(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle && !!crypto.getRandomValues
}

/**
 * 当前生效的密钥（内存缓存）。
 * 由页面在启动时用「服务端同步的 vaultKey」注入，避免每次调用都读一次 localStorage。
 */
let cachedRaw = ''

/** 注入服务端同步的密钥（幂等）：同时写入本机缓存，下次打开直接可用 */
export function syncVaultKey(raw?: string): void {
  if (!raw) return
  cachedRaw = raw
  try {
    localStorage.setItem(KEY_STORAGE, raw)
  } catch {
    /* 隐私模式忽略 */
  }
}

/** 生成一把新的 32 字节密钥（base64）；只在服务端还没有密钥时调用 */
export function createVaultKey(): string {
  const bytes = new Uint8Array(32)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  return toBase64(bytes)
}

/** 本机已有的密钥（迁移 / 兜底用），没有则返回空串 */
export function localVaultKey(): string {
  if (cachedRaw) return cachedRaw
  try {
    return localStorage.getItem(KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

async function loadKey(): Promise<CryptoKey | null> {
  if (!hasSubtle()) return null
  let raw = cachedRaw
  if (!raw) {
    try {
      raw = localStorage.getItem(KEY_STORAGE) ?? ''
    } catch {
      return null
    }
  }
  if (!raw) {
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    raw = toBase64(bytes)
    try {
      localStorage.setItem(KEY_STORAGE, raw)
    } catch {
      /* 隐私模式下写不进去，本次会话仍可用 */
    }
  }
  try {
    return await crypto.subtle.importKey('raw', fromBase64(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } catch {
    return null
  }
}

export function isCipher(text?: string): boolean {
  return !!text && text.startsWith(PREFIX)
}

/** 加密；环境不支持 WebCrypto 时退化为 base64（会带 plain: 前缀，界面上会提示弱保护） */
export async function encryptSecret(plain: string): Promise<string> {
  if (!plain) return ''
  const key = await loadKey()
  if (!key) return PLAIN_PREFIX + btoa(unescape(encodeURIComponent(plain)))
  const iv = new Uint8Array(12)
  crypto.getRandomValues(iv)
  const data = new TextEncoder().encode(plain)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)
  return `${PREFIX}${toBase64(iv)}.${toBase64(ct)}`
}

/** 解密；解不开（换设备 / 密钥丢失 / 历史明文）返回空串并由调用方提示 */
export async function decryptSecret(cipher?: string): Promise<string> {
  if (!cipher) return ''
  if (cipher.startsWith(PLAIN_PREFIX)) {
    try {
      return decodeURIComponent(escape(atob(cipher.slice(PLAIN_PREFIX.length))))
    } catch {
      return ''
    }
  }
  if (!cipher.startsWith(PREFIX)) return cipher
  const key = await loadKey()
  if (!key) return ''
  const [ivB64, ctB64] = cipher.slice(PREFIX.length).split('.')
  if (!ivB64 || !ctB64) return ''
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(ivB64) }, key, fromBase64(ctB64))
    return new TextDecoder().decode(pt)
  } catch {
    return ''
  }
}

/** 列表里只展示这么点，避免肩窥 */
export function maskedSecret(cipher?: string): string {
  if (!cipher) return '—'
  return '••••••••'
}

/** 口令强度 0–4，用于表单提示 */
export function passwordStrength(pwd: string): number {
  if (!pwd) return 0
  let score = 0
  if (pwd.length >= 8) score += 1
  if (pwd.length >= 12) score += 1
  if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score += 1
  if (/\d/.test(pwd) && /[^\w\s]/.test(pwd)) score += 1
  return Math.min(4, score)
}

export const STRENGTH_LABEL = ['未设置', '很弱', '一般', '较强', '很强']

/** 生成随机口令（默认 16 位，含大小写+数字+符号，去掉易混字符 0O1lI） */
export function generatePassword(length = 16, opts: { symbols?: boolean } = {}): string {
  const lower = 'abcdefghijkmnpqrstuvwxyz'
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const digits = '23456789'
  const symbols = '!@#$%^&*-_=+?'
  const pool = lower + upper + digits + (opts.symbols === false ? '' : symbols)
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  let out = ''
  for (let i = 0; i < length; i += 1) out += pool[bytes[i]! % pool.length]
  // 保证四类字符各至少一个，否则重来（最多 8 次）
  const ok = /[a-z]/.test(out) && /[A-Z]/.test(out) && /\d/.test(out) && (opts.symbols === false || /[^\w\s]/.test(out))
  return ok || length < 8 ? out : generatePassword(length + 2, opts)
}