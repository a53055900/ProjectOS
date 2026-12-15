import type { FastifyInstance } from 'fastify'
import { verifyPassword } from '../auth/crypto.js'
import { AuthStore } from '../auth/store.js'
import { readCookie, SESSION_COOKIE } from '../auth/http.js'
import { loadAdminConfig } from '../auth/config.js'

export async function registerAuthRoutes(app: FastifyInstance, store: AuthStore): Promise<void> {
  app.post<{ Body: { username?: string; password?: string } }>('/api/v1/auth/login', async (request, reply) => {
    const config = loadAdminConfig()
    const expectedUser = config?.username
    const verifier = config?.passwordVerifier
    const username = request.body?.username ?? ''
    const password = request.body?.password ?? ''
    if (!expectedUser || !verifier || username !== expectedUser || !(await verifyPassword(password, verifier))) {
      reply.code(401)
      return { error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码错误', requestId: request.id } }
    }
    const created = store.create(username)
    reply.header('Set-Cookie', `${SESSION_COOKIE}=${created.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`)
    return { data: { username, csrfToken: created.session.csrfToken } }
  })

  app.get('/api/v1/auth/session', async (request, reply) => {
    if (!request.session) {
      reply.code(401)
      return { error: { code: 'AUTH_REQUIRED', message: '需要登录', requestId: request.id } }
    }
    return { data: { username: request.session.username, csrfToken: request.session.csrfToken } }
  })

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE)
    if (token) store.revoke(token)
    reply.header('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    return { data: { loggedOut: true } }
  })
}
