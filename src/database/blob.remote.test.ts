import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('./db', () => ({ db: { name: 'server' } }))
import { resolveUrl } from './blob'
import { setRemoteSession, setRemoteWorkspace } from '@/data/remote'

describe('remote blob previews', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    setRemoteSession(null)
    setRemoteWorkspace(null)
  })

  it('downloads protected remote blobs with session headers and returns a preview URL', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['png']), { status: 200, headers: { 'Content-Type': 'image/png' } }))
    const createObjectURL = vi.fn(() => 'blob:preview')
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', {})
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() })
    setRemoteSession('csrf-token')
    setRemoteWorkspace('legacy')

    const url = await resolveUrl('blob_123')

    expect(url).toBe('blob:preview')
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/blobs/blob_123', {
      credentials: 'same-origin',
      headers: { 'X-ProjectOS-Workspace': 'legacy', 'X-ProjectOS-CSRF': 'csrf-token' },
    })
  })
})
