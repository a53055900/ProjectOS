import type { FastifyInstance } from 'fastify'
import { WorkspaceStore } from '../db/workspaces.js'

export async function registerWorkspaceRoutes(app: FastifyInstance, store: WorkspaceStore): Promise<void> {
  app.get('/api/v1/workspaces', async () => ({ data: store.list().map(({ id, name, status }) => ({ id, name, status })) }))
  app.post<{ Body: { name?: string } }>('/api/v1/workspaces', async (request, reply) => {
    const name = request.body?.name
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 80) {
      reply.code(400)
      return { error: { code: 'INVALID_WORKSPACE_NAME', message: '工作区名称无效', requestId: request.id } }
    }
    const context = store.create(name)
    reply.code(201)
    return { data: { id: context.id, name: context.name, status: 'active' } }
  })
}
