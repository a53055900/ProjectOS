import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('./db', () => ({ db: { name: 'server' } }))
import { resolveUrl, revokeUrl } from './blob'
import { setRemoteSession, setRemoteWorkspace } from '@/data/remote'

describe('remote blob previews', () => {
  afterEach(() => {
    revokeUrl('blob_123')
    vi.unstubAllGlobals()
    setRemoteSession(null)
    setRemoteWorkspace(null)
  })

  it('列表用缩略图接口地址，不再把原图整张拉进内存', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', {})
    setRemoteSession('csrf-token')
    setRemoteWorkspace('legacy')

    const url = await resolveUrl('blob_123')

    expect(url).toBe('/api/v1/blobs/blob_123/thumb?ws=legacy')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('预览大图走原图地址', async () => {
    vi.stubGlobal('window', {})
    setRemoteWorkspace('legacy')
    const url = await resolveUrl('blob_9', 'full')
    expect(url).toBe('/api/v1/blobs/blob_9?ws=legacy')
    revokeUrl('blob_9')
  })
})