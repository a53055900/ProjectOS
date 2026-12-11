import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteTable } from './remoteDb'
import { setRemoteSession, setRemoteWorkspace } from './remote'

describe('remote database adapter', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads every server page instead of truncating at the first page', async () => {
    setRemoteSession('csrf')
    setRemoteWorkspace('legacy')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), 'http://projectos.test')
      const items = url.searchParams.has('cursor') ? [{ id: 'b', createdAt: '2', updatedAt: '2', name: 'second' }] : [{ id: 'a', createdAt: '1', updatedAt: '1', name: 'first' }]
      return new Response(JSON.stringify({ items, nextCursor: url.searchParams.has('cursor') ? undefined : 'next' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const rows = await new RemoteTable<any>('projects', 'prj').toArray()

    expect(rows.map((row) => row.id)).toEqual(['a', 'b'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('limit=1000')
  })
})
