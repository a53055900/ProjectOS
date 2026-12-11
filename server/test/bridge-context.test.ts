import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { runWithDatabase } from '../src/bridge/database.js'
import { db } from '../src/bridge/database.js'

describe('request-scoped metrics database bridge', () => {
  it('keeps asynchronous metric reads bound to the selected workspace database', async () => {
    const first = new Database(':memory:')
    const second = new Database(':memory:')
    for (const conn of [first, second]) conn.exec('CREATE TABLE projects (id TEXT, name TEXT, deletedAt TEXT)')
    first.prepare('INSERT INTO projects VALUES (?, ?, NULL)').run('p', 'first')
    second.prepare('INSERT INTO projects VALUES (?, ?, NULL)').run('p', 'second')

    const [a, b] = await Promise.all([
      runWithDatabase(first, async () => { await new Promise((resolve) => setTimeout(resolve, 10)); return (await db.projects.get('p'))?.name }),
      runWithDatabase(second, async () => (await db.projects.get('p'))?.name),
    ])
    expect(a).toBe('first')
    expect(b).toBe('second')
    first.close()
    second.close()
  })
})
