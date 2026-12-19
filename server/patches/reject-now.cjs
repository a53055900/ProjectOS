'use strict'
/**
 * 钩子里"立刻拒绝"的正确姿势（r188 修复）
 *
 * 背景：Fastify 5 里 `reply.sent` 的判定是 `hijacked || raw.writableEnded`。
 * 只要应用里存在异步 onSend 钩子（审计、访问控制在用），`reply.send()` 之后
 * 响应还没落盘，`reply.sent` 仍是 false —— 于是 preHandler 里"拒了"的请求
 * 会继续走到 handler，出现「返回 409 但数据已被写入」。
 *
 * 这个工具用 `reply.hijack()` + 手写响应，保证拒绝即中止：
 * hijack 之后 sent 恒为 true，后续钩子与 handler 全部跳过。
 *
 * 只用于「拒绝」场景；正常响应仍走 reply.send()。
 */
module.exports = function rejectNow(reply, status, code, message, extra, topExtra) {
  const requestId = String((reply.request && reply.request.id) || '')
  const payload = JSON.stringify({
    error: { code, message, requestId, ...(extra || {}) },
    ...(topExtra || {}),
  })
  try {
    reply.hijack()
    reply.raw.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
    })
    reply.raw.end(payload)
  } catch {
    /* 响应已经开始就别再折腾了 */
  }
  return reply
}
