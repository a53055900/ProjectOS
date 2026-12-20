<script setup lang="ts">
/**
 * 运维中心 · 密码库
 * 设备口令集中管理：AES-GCM 密文入库、列表默认掩码、按需解密复制、随机口令生成。
 * 明文只在点击「显示 / 复制」的瞬间解密到内存，不写日志、不进导出（导出需二次确认）。
 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { credentialService } from '@/services/opsService'
import { STRENGTH_LABEL, createVaultKey, decryptSecret, encryptSecret, generatePassword, localVaultKey, passwordStrength, syncVaultKey } from '@/utils/secretBox'
import { useSettingsStore } from '@/stores/settings'
import { TODAY } from '@/utils'
import type { OpsCredential } from '@/models'
import { Copy, Download, Eye, EyeOff, KeyRound, Pencil, Plus, RefreshCw, Search, Trash2 } from '@lucide/vue'
import { cmpText } from '@/utils/sort'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const settingsStore = useSettingsStore()
const { projOptions, projName } = useLookups()
const toast = useToast()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})
const PROJECT_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const CATEGORIES = ['网络设备', '服务器', '监控', '门禁', '平台 / 软件', '其他']

const rows = ref<OpsCredential[]>([])
const loading = ref(false)
const keyword = ref('')
const catFilter = ref('')

/** 已解密的 id → 明文，只在本次会话内存里 */
const revealed = ref<Record<string, string>>({})

async function load() {
  loading.value = true
  try {
    rows.value = await credentialService.listSorted()
  } finally {
    loading.value = false
  }
}
/**
 * 密钥引导：优先用服务端同步下来的 vaultKey（换设备 / 手机端也能解密）；
 * 服务端还没有时，若本机已有旧密钥就沿用（历史密文仍可读），否则新建一把并上报。
 */
async function ensureVaultKey(): Promise<void> {
  const remote = settingsStore.settings.vaultKey
  if (remote) {
    syncVaultKey(remote)
    return
  }
  const raw = localVaultKey() || createVaultKey()
  syncVaultKey(raw)
  settingsStore.settings.vaultKey = raw
  try {
    await settingsStore.persist()
  } catch (e) {
    console.warn('[vault] 密钥同步失败，本次会话仍可用', e)
  }
}

onMounted(async () => {
  await ensureVaultKey()
  await load()
})

const scoped = computed(() => (pid.value ? rows.value.filter((r) => !r.projectId || r.projectId === pid.value) : rows.value))

const catOptions = computed(() => {
  const set = [...new Set(rows.value.map((r) => r.category).filter(Boolean))].sort(cmpText) as string[]
  return [{ value: '', label: '全部类别' }, ...set.map((c) => ({ value: c, label: c }))]
})

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return scoped.value.filter((r) => {
    const okC = !catFilter.value || r.category === catFilter.value
    const okK = !k || [r.deviceName, r.address, r.username, r.note].some((v) => (v ?? '').toLowerCase().includes(k))
    return okC && okK
  })
})

const stats = computed(() => {
  const total = scoped.value.length
  const weak = scoped.value.filter((r) => !r.secret).length
  const stale = scoped.value.filter((r) => {
    if (!r.rotatedAt) return true
    const days = Math.floor((Date.now() - new Date(r.rotatedAt).getTime()) / 86400000)
    return days > 180
  }).length
  return { total, weak, stale, cats: new Set(scoped.value.map((r) => r.category)).size }
})

async function reveal(r: OpsCredential) {
  if (revealed.value[r.id]) {
    const next = { ...revealed.value }
    delete next[r.id]
    revealed.value = next
    return
  }
  const plain = await decryptSecret(r.secret)
  if (!plain) {
    toast.warn('解密失败', '这条是用另一把旧密钥加密的历史数据，请用「明文导出」核对后重新录入')
    return
  }
  revealed.value = { ...revealed.value, [r.id]: plain }
}

async function copySecret(r: OpsCredential, which: 'account' | 'password') {
  if (which === 'account') {
    if (!r.username) return toast.warn('该条没有账号')
    await navigator.clipboard.writeText(r.username)
    return toast.ok('账号已复制', r.username)
  }
  const plain = await decryptSecret(r.secret)
  if (!plain) return toast.warn('解密失败，无法复制')
  await navigator.clipboard.writeText(plain)
  toast.ok('密码已复制', '请在 30 秒内粘贴，避免留在剪贴板')
  setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30000)
}

/* ------------------------------ 新增 / 编辑 ------------------------------ */
const open = ref(false)
const editing = ref<Partial<OpsCredential> & { plain?: string }>({})
const showPlain = ref(false)

function openNew() {
  editing.value = { projectId: pid.value || undefined, category: '网络设备', deviceName: '', address: '', username: '', plain: '', rotatedAt: TODAY() }
  showPlain.value = false
  open.value = true
}

async function openEdit(r: OpsCredential) {
  editing.value = { ...r }
  const plain = await decryptSecret(r.secret)
  editing.value.plain = plain
  showPlain.value = false
  open.value = true
}

function fillRandom() {
  editing.value.plain = generatePassword(16)
  showPlain.value = true
}

const strength = computed(() => passwordStrength(editing.value.plain ?? ''))

const saving = ref(false)
async function save() {
  if (saving.value) return
  const f = editing.value
  if (!f.deviceName?.trim()) return toast.warn('请填写设备 / 系统名称')
  if (!f.plain) return toast.warn('请填写密码（可点「随机生成」）')
  saving.value = true
  try {
    await persist()
  } catch (e) {
    toast.warn('保存失败', e instanceof Error ? e.message : '请稍后重试')
  } finally {
    saving.value = false
  }
}

async function persist() {
  const f = editing.value
  const secret = await encryptSecret(f.plain ?? '')
  const payload = {
    projectId: f.projectId || undefined,
    deviceName: (f.deviceName ?? '').trim(),
    category: f.category || '其他',
    address: f.address ?? '',
    username: f.username ?? '',
    secret,
    note: f.note ?? '',
    rotatedAt: f.rotatedAt || TODAY(),
  }
  if (f.id) {
    await credentialService.update(f.id, payload)
    toast.ok('已保存', payload.deviceName)
  } else {
    await credentialService.create(payload as Omit<OpsCredential, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('已入库', payload.deviceName)
  }
  open.value = false
  await load()
}

async function remove(r: OpsCredential) {
  if (!(await confirmAction({
    title: '删除口令记录',
    message: `「${r.deviceName}」的口令会从保险库移除，不可撤销。`,
    tone: 'danger',
  }))) return
  await credentialService.remove(r.id)
  toast.ok('已删除', r.deviceName)
  await load()
}

/** 明文导出：明确二次确认，避免随手把全公司口令落成文件 */
async function exportPlain() {
  if (!filtered.value.length) return toast.warn('没有可导出的记录')
  if (!(await confirmAction({
    title: '导出明文口令',
    message: '导出的 CSV 是明文口令，一旦落盘就不再受本系统保护。请确认接收人可信、用完删掉。',
    items: ['文件格式：CSV（明文）', '落盘后无法回收，也无法远程擦除'],
    confirmText: '仍要导出',
    tone: 'danger',
  }))) return
  const lines: string[] = ['设备/系统,类别,地址,账号,密码,备注']
  for (const r of filtered.value) {
    const plain = await decryptSecret(r.secret)
    lines.push([r.deviceName, r.category, r.address, r.username, plain, r.note].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `密码库-明文备份-${TODAY()}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
  toast.ok('已导出，请妥善保管', '建议导出后立即移动到加密盘')
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="密码库" subtitle="设备口令集中托管：密文入库、掩码展示、按需解密；密钥随账号同步，手机端也能解">
      <template #actions>
        <GlassButton size="sm" variant="secondary" @click="exportPlain">
          <Download class="h-4 w-4" />明文导出
        </GlassButton>
        <GlassButton size="sm" variant="primary" @click="openNew">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新增口令
        </GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="口令条数" :value="stats.total" unit="条" tone="accent" hint="当前项目范围" />
      <GlassStat label="覆盖类别" :value="stats.cats" unit="类" tone="violet" hint="网络 / 服务器 / 监控…" />
      <GlassStat label="缺密码" :value="stats.weak" unit="条" tone="warn" hint="建议补齐，避免现场找不到" />
      <GlassStat label="超 180 天未改" :value="stats.stale" unit="条" tone="risk" hint="按制度定期轮换" />
    </div>

    <GlassCard padding="sm" class="mb-3 mt-3">
      <GlassInput v-model="keyword" type="search" size="sm" placeholder="搜索设备 / 地址 / 账号 / 备注" class="w-full sm:max-w-[320px]">
        <template #icon><Search class="h-4 w-4" /></template>
      </GlassInput>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <GlassInput v-model="pid" :options="PROJECT_OPTS" size="sm" class="w-full sm:w-[200px]" />
        <GlassInput v-model="catFilter" :options="catOptions" size="sm" />
      </div>
    </GlassCard>

    <GlassEmpty v-if="!loading && !filtered.length" text="密码库还是空的" hint="点右上角「新增口令」，把设备账号密码集中管起来" />

    <div v-else class="space-y-2">
      <div v-for="r in filtered" :key="r.id" class="glass glass-hover rounded-[16px] px-3.5 py-3">
        <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <KeyRound class="h-3.5 w-3.5 text-accent" />
              <span class="text-[14px] font-medium text-ink-1">{{ r.deviceName }}</span>
              <GlassBadge :label="r.category || '其他'" tone="violet" size="xs" />
              <span v-if="r.projectId" class="text-[12px] text-ink-4">{{ projName(r.projectId) }}</span>
            </div>
            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
              <span v-if="r.address" class="t-num">{{ r.address }}</span>
              <span v-if="r.username">账号 <span class="t-num text-ink-2">{{ r.username }}</span></span>
              <span class="t-num">密码
                <span v-if="revealed[r.id]" class="text-ok">{{ revealed[r.id] }}</span>
                <span v-else class="text-ink-4">••••••••</span>
              </span>
              <span v-if="r.rotatedAt" class="t-num">改密 {{ r.rotatedAt }}</span>
            </div>
            <p v-if="r.note" class="mt-1 line-clamp-1 text-[12px] text-ink-4">{{ r.note }}</p>
          </div>
          <div class="flex shrink-0 flex-wrap items-center justify-end gap-1 border-t border-glass-line pt-2 sm:border-0 sm:pt-0">
            <GlassButton size="xs" variant="ghost" @click="copySecret(r, 'account')">账号</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="copySecret(r, 'password')"><Copy class="h-3.5 w-3.5" />密码</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="reveal(r)">
              <component :is="revealed[r.id] ? EyeOff : Eye" class="h-3.5 w-3.5" />{{ revealed[r.id] ? '隐藏' : '显示' }}
            </GlassButton>
            <GlassButton size="xs" variant="ghost" icon-only @click="openEdit(r)">
              <template #icon><Pencil class="h-3.5 w-3.5" /></template>
            </GlassButton>
            <button type="button" class="focus-ring grid h-8 w-8 place-items-center rounded-full text-ink-3 hover:bg-risk/12 hover:text-risk" title="删除" @click="remove(r)">
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <GlassSheet :open="open" :title="editing.id ? '编辑口令' : '新增口令'" subtitle="密文入库，列表默认掩码" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassInput v-model="editing.deviceName" label="设备 / 系统" class="sm:col-span-2" placeholder="核心交换机 H3C S5130" />
        <GlassInput v-model="editing.category" label="类别" :options="CATEGORIES.map((c) => ({ value: c, label: c }))" />
        <GlassInput v-model="editing.projectId" label="所属项目" :options="[{ value: '', label: '不限项目' }, ...projOptions()]" />
        <GlassInput v-model="editing.address" label="地址" placeholder="192.168.1.2 或 https://console…" class="sm:col-span-2" />
        <GlassInput v-model="editing.username" label="账号" placeholder="admin" />
        <GlassInput v-model="editing.rotatedAt" type="date" label="最近改密" />
        <div class="sm:col-span-2">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="text-[12px] font-medium text-ink-3">密码 <span class="text-risk">*</span></span>
            <div class="flex items-center gap-1.5">
              <GlassButton size="xs" variant="ghost" @click="fillRandom"><RefreshCw class="h-3.5 w-3.5" />随机生成</GlassButton>
              <GlassButton size="xs" variant="ghost" @click="showPlain = !showPlain">
                <component :is="showPlain ? EyeOff : Eye" class="h-3.5 w-3.5" />{{ showPlain ? '隐藏' : '显示' }}
              </GlassButton>
            </div>
          </div>
          <GlassInput v-model="editing.plain" :type="showPlain ? 'text' : 'password'" placeholder="设备登录口令" autocomplete="new-password" />
          <div class="mt-1.5 flex items-center gap-2">
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
              <div
                class="h-full rounded-full transition-[width] duration-300"
                :class="strength >= 4 ? 'bg-ok' : strength === 3 ? 'bg-accent' : strength === 2 ? 'bg-warn' : 'bg-risk'"
                :style="{ width: `${(strength / 4) * 100}%` }"
              />
            </div>
            <span class="text-[12px] text-ink-4">{{ STRENGTH_LABEL[strength] }}</span>
          </div>
        </div>
        <GlassInput v-model="editing.note" label="备注" type="textarea" :rows="2" class="sm:col-span-2" placeholder="用途 / 端口 / 注意事项" />
      </div>
      <p class="mt-2 text-[12px] leading-relaxed text-ink-4">
        说明：口令用本机密钥做 AES-GCM 加密后入库，服务端与备份里只有密文；换设备或清浏览器数据后旧密文无法解开，请定期用「明文导出」做离线备份。
      </p>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>