import type { CostSourceType } from '@/models'

const SOURCE_ROUTE_MAP: Record<CostSourceType, (id: string) => { path: string; query?: Record<string, string> }> = {
  report: (id) => ({ path: '/reports', query: { reportId: id } }),
  device: (id) => ({ path: '/devices', query: { deviceId: id } }),
  ticket: (id) => ({ path: '/aftersale', query: { ticketId: id } }),
  issue: (id) => ({ path: '/issues', query: { issueId: id } }),
  change: (id) => ({ path: '/changes', query: { changeId: id } }),
  stockTx: (id) => ({ path: '/materials', query: { txId: id } }),
  purchase: (id) => ({ path: '/inventory', query: { tab: 'purchases', orderId: id } }),
  tool: (id) => ({ path: '/tools', query: { toolId: id } }),
  laborEntry: (id) => ({ path: '/labor', query: { entryId: id } }),
  purchaseCharge: (id) => ({ path: '/inventory', query: { tab: 'purchases', orderId: id } }),
  manual: () => ({ path: '' }),
}

export function getSourceRoute(sourceType: CostSourceType | undefined, sourceId: string | undefined): { path: string; query?: Record<string, string> } {
  if (!sourceType || !sourceId) return { path: '' }
  return SOURCE_ROUTE_MAP[sourceType]?.(sourceId) ?? { path: '' }
}

export function hasSourceRoute(sourceType: CostSourceType | undefined): boolean {
  return !!sourceType && sourceType !== 'manual'
}
