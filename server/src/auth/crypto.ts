import crypto from 'node:crypto'

const scrypt = (password: string, salt: Buffer, keyLength: number, options: crypto.ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error)
      else resolve(derivedKey)
    })
  })
const KEY_LENGTH = 64
const COST = 1 << 15
const BLOCK_SIZE = 8
const PARALLELIZATION = 1
const MAX_MEMORY = 64 * 1024 * 1024

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 1 || password.length > 1024) throw new Error('Password must contain 1-1024 characters')
  const salt = crypto.randomBytes(16)
  const hash = (await scrypt(password, salt, KEY_LENGTH, { N: COST, r: BLOCK_SIZE, p: PARALLELIZATION, maxmem: MAX_MEMORY })) as Buffer
  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLELIZATION}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

export async function verifyPassword(password: string, verifier: string): Promise<boolean> {
  const [algorithm, costText, blockText, parallelText, saltText, hashText, extra] = verifier.split('$')
  if (algorithm !== 'scrypt' || !costText || !blockText || !parallelText || !saltText || !hashText || extra !== undefined) return false
  const cost = Number(costText)
  const blockSize = Number(blockText)
  const parallelization = Number(parallelText)
  if (!Number.isSafeInteger(cost) || cost < (1 << 14) || cost > (1 << 18) || blockSize !== 8 || parallelization !== 1) return false
  try {
    const salt = Buffer.from(saltText, 'base64url')
    const expected = Buffer.from(hashText, 'base64url')
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false
    const actual = (await scrypt(password, salt, expected.length, { N: cost, r: blockSize, p: parallelization, maxmem: MAX_MEMORY })) as Buffer
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}
