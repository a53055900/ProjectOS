/**
 * 当前登录账号的头像（全局共享）
 *
 * 侧边栏、顶栏这类「哪一页都要显示」的地方不走组件 props，统一从这里取：
 * 首次自动拉一次 /auth/profile，个人资料页保存头像后调 refreshMyAvatar() 让各处立刻更新。
 */
import { ref } from 'vue'
import { profileService } from '@/services/profileService'
import { resolveUrl } from '@/database/blob'

const fileId = ref('')
const hue = ref(210)
const name = ref('')
const loading = ref(false)

let inflight: Promise<void> | null = null
let loaded = false

async function fetchOnce(): Promise<void> {
  loading.value = true
  try {
    const p = await profileService.get()
    fileId.value = p.avatarFileId || p.employee?.avatarFileId || ''
    hue.value = p.employee?.avatarHue ?? 210
    name.value = p.displayName || p.username
    if (fileId.value) await resolveUrl(fileId.value)
  } catch {
    /* 头像失败不影响主界面，保持首字母兜底 */
  } finally {
    loading.value = false
  }
}

/** 组件挂载时调用；重复调用只发一次请求 */
export function ensureMyAvatar(): Promise<void> {
  if (loaded) return Promise.resolve()
  if (!inflight) {
    inflight = fetchOnce().finally(() => {
      loaded = true
      inflight = null
    })
  }
  return inflight
}

/** 头像变更后强制重取（上传 / 移除头像、切换账号时用） */
export async function refreshMyAvatar(): Promise<void> {
  loaded = false
  inflight = null
  await fetchOnce()
  loaded = true
}

export function useMyAvatar() {
  return { fileId, hue, name, loading, ensureMyAvatar, refreshMyAvatar }
}