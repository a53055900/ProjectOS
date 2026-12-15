/**
 * 迁移链路缺陷 B（P1）回归测试：
 * 前端 DELETE 请求曾固定携带 content-type: application/json 却没有请求体，
 * Fastify 对「JSON content-type + 空 body」返回 400，导致删除请求全部被拒。
 * 修复后：无请求体的请求不设置 content-type；有请求体的照常设置。
 */
import { describe, expect, it, vi } from 'vitest'

type FetchCall = { url: string; init: RequestInit }
let calls: FetchCall[] = []

vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({ url, init })
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}))

import { createRemoteDataSource } from './remote'
import { setRemoteSession, setRemoteWorkspace } from './remote'

describe('RemoteDataSource 请求头 · 无体请求不带 content-type（缺陷 B 回归）', () => {
  it('remove() 的 DELETE 请求不设置 content-type，但仍带幂等键', async () => {
    calls = []
    const ds = createRemoteDataSource('projects', 'P')
    await ds.remove('p1')
    expect(calls.length).toBe(1)
    const headers = calls[0].init.headers as Record<string, string>
    expect(calls[0].url).toContain('/projects/p1')
    expect(calls[0].init.method).toBe('DELETE')
    expect(
      headers['Content-Type'],
      '无请求体的 DELETE 不应携带 content-type（Fastify 空 JSON body 返回 400）',
    ).toBeUndefined()
    expect(headers['Idempotency-Key']).toBeTruthy()
    expect(calls[0].init.body).toBeUndefined()
  })

  it('create()/update() 等有体请求照常携带 content-type', async () => {
    calls = []
    const ds = createRemoteDataSource('projects', 'P')
    await ds.create({ name: '新项目' } as never)
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers['Content-Type']).toContain('application/json')
    expect(calls[0].init.body).toBeTruthy()
  })

  it('attaches the selected workspace and CSRF token to remote requests', async () => {
    calls = []
    setRemoteSession('csrf-value')
    setRemoteWorkspace('workspace_opaque_id')
    const ds = createRemoteDataSource('projects', 'P')
    await ds.update('p1', { name: 'edited' } as never)
    const headers = new Headers(calls[1].init.headers)
    expect(headers.get('X-ProjectOS-Workspace')).toBe('workspace_opaque_id')
    expect(headers.get('X-ProjectOS-CSRF')).toBe('csrf-value')
    expect(calls[0].init.credentials).toBe('same-origin')
    setRemoteSession(null)
    setRemoteWorkspace(null)
  })
})
