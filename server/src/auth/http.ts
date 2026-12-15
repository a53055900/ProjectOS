import type { FastifyReply, FastifyRequest } from 'fastify'
import { AuthStore, type Session } from './store.js'
import type { WorkspaceDbContext, WorkspaceStore } from '../db/workspaces.js'

declare module 'fastify' {
  interface FastifyRequest { session?: Session }
  interface FastifyRequest { workspace?: WorkspaceDbContext }
}

export const SESSION_COOKIE = 'projectos_session'
export const CSRF_HEADER = 'x-projectos-csrf'
export const WORKSPACE_HEADER = 'x-projectos-workspace'

export function readCookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1)
}

export function installWorkspaceHook(app: { addHook: (name: 'preHandler', hook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>) => void }, store: WorkspaceStore): void {
  app.addHook('preHandler', async (request, reply) => {
    if (request.url === '/health' || request.url === '/api/v1/auth/login' || request.url === '/api/v1/auth/session' || request.url === '/api/v1/auth/logout' || request.url === '/api/v1/workspaces') return
    const testBypass = process.env.NODE_ENV === 'test' && process.env.PROJECTOS_TEST_AUTH_BYPASS === '1'
    const id = (request.headers[WORKSPACE_HEADER] as string | undefined) ?? (testBypass ? 'legacy' : undefined)
    if (!id) {
      reply.code(400).send({ error: { code: 'WORKSPACE_REQUIRED', message: '需要选择工作区', requestId: request.id } })
      return
    }
    try {
      request.workspace = store.resolve(id)
    } catch {
      reply.code(404).send({ error: { code: 'WORKSPACE_NOT_FOUND', message: '工作区不存在', requestId: request.id } })
    }
  })
}

export function installAuthHook(app: { addHook: (name: 'preHandler', hook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>) => void }, store: AuthStore): void {
  app.addHook('preHandler', async (request, reply) => {
    if (process.env.NODE_ENV === 'test' && process.env.PROJECTOS_TEST_AUTH_BYPASS === '1') return
    const publicRoute = request.url === '/health' || request.url === '/api/v1/auth/login'
    if (publicRoute) return
    const token = readCookie(request.headers.cookie, SESSION_COOKIE)
    const session = token ? store.get(token) : null
    if (!session) {
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED', message: '需要登录', requestId: request.id } })
      return
    }
    request.session = session
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
      const origin = request.headers.origin
      const host = request.headers.host
      if (origin && !origin.endsWith(`://${host}`)) {
        reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: '来源不被允许', requestId: request.id } })
        return
      }
      if (request.headers[CSRF_HEADER] !== session.csrfToken) {
        reply.code(403).send({ error: { code: 'CSRF_REQUIRED', message: 'CSRF 校验失败', requestId: request.id } })
        return
      }
    }
  })
}
