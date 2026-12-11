import { beforeEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { dataMode } from './mode'
import { setRemoteSession, setRemoteWorkspace } from './remote'
import { getDataSource, invalidateDataSourceCache } from './runtime'

interface RecordRow { id: string; name: string; createdAt: string; updatedAt: string }
class TestDb extends Dexie {
  records!: Dexie.Table<RecordRow, string>
  constructor() { super('runtime-server-only-test'); this.version(1).stores({ records: 'id' }) }
}

describe('server-only data runtime', () => {
  let db: TestDb
  beforeEach(async () => {
    db = new TestDb()
    await db.open()
    await db.records.clear()
    dataMode.value = 'remote'
    setRemoteSession('csrf-test')
    setRemoteWorkspace('legacy')
    invalidateDataSourceCache()
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      return new Response(JSON.stringify({ id: body?.id ?? 'server-record', name: body?.name ?? 'server', createdAt: 'now', updatedAt: 'now' }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }))
  })

  it('writes through the server even when legacy settings request local mode', async () => {
    const source = getDataSource<RecordRow>(db.records, 'rec')
    const saved = await source.create({ name: 'server-only' })

    expect(saved.name).toBe('server-only')
    expect(fetch).toHaveBeenCalledOnce()
    expect(await db.records.count()).toBe(0)
  })
})
