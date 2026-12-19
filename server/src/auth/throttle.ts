/**
 * 登录限流与失败锁定（P1）
 *
 * 为什么要做：/api/v1/auth/login 之前是裸奔的——没有任何次数限制，
 * 拿到用户名就可以无限次试密码。这是整套系统里唯一一个「不需要登录
 * 就能发起的写操作」，不设防等于把门锁拆了。
 *
 * 两档设计（不是一刀切）：
 *   账号级（核心）：同一账号连续错 5 次锁 10 分钟。
 *     这一档不依赖客户端 IP，所以 nginx 反代下也不会误伤整家公司。
 *    IP 级（兜底）：单 IP 每分钟 60 次。
 *     设得比较宽，是因为反代后所有请求可能共用一个出口 IP，
 *     收得太紧会把一次早高峰的集体登录判成攻击。
 *
 * 只在内存里维护，服务重启即清零：
 *   锁定的目的是打断正在进行的爆破，不是长期黑名单；
 *   重启后不清零反而会留下「谁把自己锁了」的坑。
 */
const FAIL_LIMIT = 5
const LOCK_MS = 10 * 60 * 1000
const IP_WINDOW_MS = 60 * 1000
const IP_LIMIT = 60

interface FailRecord {
  count: number
  until: number
  lastAt: number
}

const fails = new Map<string, FailRecord>()
const ipHits = new Map<string, number[]>()

/** 惰性清理：每次调用顺带清过期项，避免内存随时间无限增长 */
function sweep(now: number): void {
  if (fails.size > 2000) {
    for (const [key, rec] of fails) {
      if (rec.until <= now && now - rec.lastAt > LOCK_MS) fails.delete(key)
    }
  }
  if (ipHits.size > 2000) {
    for (const [key, hits] of ipHits) {
      const live = hits.filter((t) => now - t < IP_WINDOW_MS)
      if (live.length) ipHits.set(key, live)
      else ipHits.delete(key)
    }
  }
}

/** 账号是否处于锁定期，返回剩余秒数（0 表示未锁） */
export function lockRemaining(username: string): number {
  const now = Date.now()
  sweep(now)
  const rec = fails.get(username)
  if (!rec || rec.until <= now) return 0
  return Math.ceil((rec.until - now) / 1000)
}

/** 记一次失败；触发锁定时返回 true（调用方据此在日志里留一条安全事件） */
export function recordFailure(username: string): boolean {
  const now = Date.now()
  const rec = fails.get(username) ?? { count: 0, until: 0, lastAt: now }
  // 距上次失败超过锁定时长，视为新一轮尝试
  if (now - rec.lastAt > LOCK_MS) rec.count = 0
  rec.count += 1
  rec.lastAt = now
  if (rec.count >= FAIL_LIMIT) {
    rec.until = now + LOCK_MS
    rec.count = 0
    fails.set(username, rec)
    return true
  }
  fails.set(username, rec)
  return false
}

/** 登录成功：清掉该账号的失败计数 */
export function clearFailures(username: string): void {
  fails.delete(username)
}

/** 单 IP 频率闸：超出返回 true */
export function ipLimited(ip: string): boolean {
  const now = Date.now()
  sweep(now)
  const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < IP_WINDOW_MS)
  hits.push(now)
  ipHits.set(ip, hits)
  return hits.length > IP_LIMIT
}

/** 剩余失败次数（给前端提示「还有 N 次」用，可选） */
export function remainingAttempts(username: string): number {
  const rec = fails.get(username)
  if (!rec) return FAIL_LIMIT
  return Math.max(0, FAIL_LIMIT - rec.count)
}

export const LOGIN_POLICY = { FAIL_LIMIT, LOCK_MINUTES: LOCK_MS / 60000 }