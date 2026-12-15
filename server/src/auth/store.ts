import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import { hashSessionToken } from './crypto.js'

export interface Session {
  tokenHash: string
  username: string
  csrfToken: string
  expiresAt: number
}

export class AuthStore {
  constructor(private readonly db: Database.Database, private readonly ttlMs = 8 * 60 * 60 * 1000) {
    db.exec(`CREATE TABLE IF NOT EXISTS auth_sessions (tokenHash TEXT PRIMARY KEY, username TEXT NOT NULL, csrfToken TEXT NOT NULL, expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL)`)
  }

  create(username: string): { token: string; session: Session } {
    const token = crypto.randomBytes(32).toString('base64url')
    const session = { tokenHash: hashSessionToken(token), username, csrfToken: crypto.randomBytes(24).toString('base64url'), expiresAt: Date.now() + this.ttlMs }
    this.db.prepare('INSERT INTO auth_sessions (tokenHash, username, csrfToken, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?)').run(session.tokenHash, session.username, session.csrfToken, session.expiresAt, Date.now())
    return { token, session }
  }

  get(token: string): Session | null {
    const row = this.db.prepare('SELECT tokenHash, username, csrfToken, expiresAt FROM auth_sessions WHERE tokenHash = ?').get(hashSessionToken(token)) as Session | undefined
    if (!row || row.expiresAt <= Date.now()) {
      if (row) this.revoke(token)
      return null
    }
    return row
  }

  revoke(token: string): void {
    this.db.prepare('DELETE FROM auth_sessions WHERE tokenHash = ?').run(hashSessionToken(token))
  }
}
