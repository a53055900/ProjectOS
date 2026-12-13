import { ref } from 'vue'

/**
 * 「待办已处理」的共享状态。
 *
 * 之前待办中心把已处理记在页面自己的 localStorage 里，而顶部铃铛和角标各自重新算一遍，
 * 于是出现「铃铛说有 9 条、待办中心说没有」的矛盾。这里抽成一份状态，三处共用。
 */
const DONE_KEY = 'projectos.todo.done'

function read(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DONE_KEY) || '{}') as Record<string, string>
  } catch {
    return {}
  }
}

const doneMap = ref<Record<string, string>>(read())

function persist() {
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify(doneMap.value))
  } catch (e) {
    console.warn('[todo] 已处理状态保存失败，本轮仅保留内存态', e)
  }
}

// 多标签页 / 手机与桌面同时打开时保持一致
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === DONE_KEY) doneMap.value = read()
  })
}

export function useTodoDone() {
  const isDone = (id: string) => Boolean(doneMap.value[id])

  function markDone(id: string) {
    doneMap.value = { ...doneMap.value, [id]: new Date().toISOString() }
    persist()
  }

  function undoDone(id: string) {
    if (!doneMap.value[id]) return
    const next = { ...doneMap.value }
    delete next[id]
    doneMap.value = next
    persist()
  }

  /** 清掉已经不在待办列表里的历史记录，避免 key 越积越多 */
  function prune(aliveIds: Iterable<string>) {
    const alive = new Set(aliveIds)
    const next: Record<string, string> = {}
    let changed = false
    for (const [id, at] of Object.entries(doneMap.value)) {
      if (alive.has(id)) next[id] = at
      else changed = true
    }
    if (changed) {
      doneMap.value = next
      persist()
    }
  }

  return { doneMap, isDone, markDone, undoDone, prune }
}