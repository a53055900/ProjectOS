import { RemoteError, VersionConflictError } from '@/data/types'

export function friendlyRemoteError(error: unknown): string {
  if (error instanceof VersionConflictError) return '记录已被其他人修改，请刷新后重试'
  if (error instanceof RemoteError) {
    if (error.code === 'AUTH_REQUIRED') return '登录已过期，请重新登录'
    if (error.code === 'CSRF_REQUIRED') return '安全校验已过期，请刷新页面后重试'
    if (error.code === 'WORKSPACE_REQUIRED') return '请先选择服务器工作区'
    if (error.code === 'FORBIDDEN' || error.code === 'ORIGIN_FORBIDDEN') return '没有权限执行此操作'
    if (error.code === 'VALIDATION_FAILED' || error.code === 'REFERENCE_INVALID') return error.message || '提交数据不完整'
    if (error.code === 'NETWORK') return '服务器连接失败，请检查网络后重试'
    return error.message || '服务器暂时无法处理请求'
  }
  return error instanceof Error ? error.message : '请稍后重试'
}
