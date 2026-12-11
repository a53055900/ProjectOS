import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateSession, selectServerWorkspace, loginToServer } from './serverSession'
import { setRemoteSession, setRemoteWorkspace } from './remote'

describe('server session selection', () => {
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key),
    clear: () => memory.clear(),
  }
  beforeEach(() => vi.stubGlobal('sessionStorage', storage))
  afterEach(() => {
    storage.clear()
    setRemoteSession(null)
    setRemoteWorkspace(null)
  })

  it('logs in with same-origin cookies and stores CSRF only in session storage', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: { csrfToken: 'csrf-token' } }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    await loginToServer('admin', 'secret')
    expect(fetch.mock.calls[0]?.[1]?.credentials).toBe('same-origin')
    expect(sessionStorage.getItem('projectos.server.csrf')).toBe('csrf-token')
  })

  it('rejects client-controlled workspace paths and accepts opaque IDs', () => {
    expect(() => selectServerWorkspace('../outside')).toThrow(/编号无效/)
    expect(() => selectServerWorkspace('/var/lib/projectos/projectos.db')).toThrow(/编号无效/)
    activateSession('csrf-token', 'legacy')
    expect(sessionStorage.getItem('projectos.server.workspace')).toBe('legacy')
  })
})
