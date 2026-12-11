/**
 * 证书有效期判定（个人资料、员工列表、员工详情共用一套口径）
 * 30 天内到期算「临期」，过期算「已过期」，其余算正常。
 */

export type CertTone = 'ok' | 'warn' | 'risk'

export interface CertState {
  tone: CertTone
  /** 给人看的一句话，如「证书 15 天后到期」 */
  text: string
  /** 距离到期天数，负数表示已过期 */
  days: number
}

const DAY = 86_400_000

export function certState(expiry?: string): CertState | null {
  if (!expiry) return null
  const end = new Date(`${expiry}T23:59:59`)
  if (Number.isNaN(end.getTime())) return null
  const days = Math.ceil((end.getTime() - Date.now()) / DAY)
  if (days < 0) return { tone: 'risk', text: `证书已过期 ${Math.abs(days)} 天`, days }
  if (days <= 30) return { tone: 'warn', text: `证书 ${days} 天后到期`, days }
  return { tone: 'ok', text: `有效期至 ${expiry}`, days }
}

/** 需要提醒（临期 / 已过期）才返回，列表里用 */
export function certAlert(expiry?: string): CertState | null {
  const state = certState(expiry)
  return state && state.tone !== 'ok' ? state : null
}