import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword, hashSessionToken } from '../src/auth/crypto.js'

describe('authentication crypto', () => {
  it('verifies only the password used to create a salted verifier', async () => {
    const verifier = await hashPassword('sample-passphrase')
    expect(await verifyPassword('sample-passphrase', verifier)).toBe(true)
    expect(await verifyPassword('other-passphrase', verifier)).toBe(false)
  })

  it('uses a unique salt and stores only a digest for session tokens', async () => {
    const first = await hashPassword('sample-passphrase')
    const second = await hashPassword('sample-passphrase')
    expect(first).not.toBe(second)

    const token = 'opaque-session-token'
    const digest = hashSessionToken(token)
    expect(digest).not.toContain(token)
    expect(digest).toHaveLength(64)
  })
})
