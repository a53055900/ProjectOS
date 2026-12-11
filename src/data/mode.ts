import { ref } from 'vue'

/**
 * dataMode —— 架构设计 §5.7 的「急停开关」
 * local    仅本地 IndexedDB
 * remote   仅服务端接口（默认值）
 * readonly 只读浏览模式（迁移校验 / 演示 / 出问题时止损）
 *
 * 刻意不用 Pinia：service 在模块顶层（import 阶段）就会调
 * createRepository → getDataSource，此时 Pinia 尚未安装；
 * 数据层作为基础设施必须零框架依赖、可在任何测试环境直接 import。
 * 持久化到 settings 表（id: 'data-mode'），跨终端可见。
 */
export type DataModeSetting = 'local' | 'remote' | 'readonly'

export const dataMode = ref<DataModeSetting>(import.meta.env.MODE === 'test' ? 'local' : 'remote')
let loaded = false

export function isDataModeLoaded(): boolean {
  return loaded
}

export async function loadDataMode(): Promise<DataModeSetting> {
  if (typeof window !== 'undefined') {
    dataMode.value = 'remote'
    loaded = true
    return dataMode.value
  }
  if (loaded) return dataMode.value
  try {
    const { db } = await import('@/database')
    const row = (await db.settings.get('data-mode')) as { value?: DataModeSetting } | undefined
    if (row?.value === 'local' || row?.value === 'remote' || row?.value === 'readonly') {
      dataMode.value = row.value
    }
  } catch {
    /* settings 未初始化或不可读时保持默认 remote */
  }
  loaded = true
  return dataMode.value
}

export async function setDataMode(next: DataModeSetting, persist = true): Promise<void> {
  // Local/readonly modes are retained only for isolated migration tests.
  // The authenticated application is always server-authoritative.
  if (typeof window !== 'undefined' && next !== 'remote') next = 'remote'
  dataMode.value = next
  loaded = true
  if (!persist) return
  try {
    const { db } = await import('@/database')
    await db.settings.put({ id: 'data-mode', value: next } as never)
  } catch {
    /* 落库失败不阻断内存态切换 */
  }
}
