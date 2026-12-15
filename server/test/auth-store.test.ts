import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { AuthStore } from '../src/auth/store.js'

describe('AuthStore', () => {
  it('creates, reads, expires, and revokes opaque sessions', () => {
    const db = new Database(':memory:')
    const store = new AuthStore(db, 20)
    const created = store.create('admin')
    expect(created.token).not.toContain('admin')
    expect(store.get(created.token)?.csrfToken).toBe(created.session.csrfToken)
    store.revoke(created.token)
    expect(store.get(created.token)).toBeNull()
    db.close()
  })

  it('does not return expired sessions', async () => {
    const db = new Database(':memory:')
    const store = new AuthStore(db, 1)
    const created = store.create('admin')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.get(created.token)).toBeNull()
    db.close()
  })
})
