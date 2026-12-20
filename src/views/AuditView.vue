<script setup lang="ts">
/**
 * 操作留痕
 * 「有据可查」落在这一页：谁、什么时候、从哪个 IP、对哪条数据、改了哪几个字段。
 * 数据由服务端钩子统一写入（写操作成功即追加一条），前端只读不改——
 * 这一页没有编辑和删除按钮，本身也不允许被改。
 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { db } from '@/database'
import { TABLE_LABELS } from '@/constants/fieldLabels'
import type { AuditLog } from '@/models'
import { cmpText } from '@/utils/sort'
import { apiGet } from '@/data/remote'
import { getStoredServerSession } from '@/data/serverSession'

const logs = ref<AuditLog[]>([])
const loading = ref(true)
const loadError = ref('')
const keyword = ref('')
/** 设置同步每次开页都会写一条，默认折叠；要看技术动作再打开 */
const showSync = ref(false)
const range = ref<'today' | 'week' | 'all'>('week')
const action = ref<'all' | 'create' | 'update' | 'delete'>('all')
const detail = ref<AuditLog | null>(null)

const ACTION_LABEL: Record<string, string> = {
  create: '新增',
  update: '修改',
  delete: '删除',
  batch: '批量',
  approve: '审批',
  recalc: '重算',
  grant: '授权',
  enable: '启用',
  disable: '停用',
  void: '作废',
  restore: '恢复',
  sync: '同步',
  'cost-diff': '成本差异',
  'repair-warehouse': '仓库补正',
  'rebuild-start': '重建开始',
  'rebuild-done': '重建完成',
  'create-failed': '新增失败',
  'update-failed': '修改失败',
  diff: '差异比对',
  import: '导入',
  export: '导出',
  login: '登录',
  logout: '登出',
}
/** 未知动作不再原样铺长串（repair-warehouse 曾把对象列挤没），截断到 8 字 */
const actionLabel = (a: string) => {
  const hit = ACTION_LABEL[a]
  if (hit) return hit
  const raw = String(a || '').replace(/[-_]+/g, ' ')
  return raw.length > 8 ? `${raw.slice(0, 8)}…` : raw || '—'
}
const ACTION_TONE: Record<string, 'ok' | 'accent' | 'warn' | 'risk' | 'idle'> = {
  create: 'ok',
  update: 'accent',
  delete: 'risk',
  batch: 'warn',
  'cost-diff': 'warn',
  'repair-warehouse': 'warn',
  'create-failed': 'risk',
  'update-failed': 'risk',
  'rebuild-start': 'idle',
  'rebuild-done': 'ok',
}

const rangeOptions = [
  { value: 'today', label: '今天' },
  { value: 'week', label: '近 7 天' },
  { value: 'all', label: '全部' },
]
const actionOptions = [
  { value: 'all', label: '全部动作' },
  { value: 'create', label: '新增' },
  { value: 'update', label: '修改' },
  { value: 'delete', label: '删除' },
]

function parse(json?: string | null): Record<string, unknown> | null {
  if (!json) return null
  try {
    const v = JSON.parse(json)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** after/before 里的技术字段：不是业务变更，列表里不展示 */
const TECH = new Set(['path', 'status', 'ip', 'ops', 'requestId', 'workspace', 'workspaceId', 'duration', 'ts', 'at', 'ua', 'role', 'userId', 'method', 'url'])
/** 只出现在包装形态里的字段（{path,status,ip,data}） */
const WRAP = new Set(['path', 'status', 'ip', 'ops', 'data', 'requestId', 'duration', 'ts', 'at', 'ua', 'method', 'url'])

/**
 * 取一条留痕的业务字段。
 * 服务端两种写法并存：
 *  1) 包装形态 {path,status,ip,data:{...}}（通用 CRUD 钩子）
 *  2) 扁平形态 {code:"RK-…",note:"…"} 或 {toWhere:"MAIN",fromWhere:"SUPPLIER"}（补单、补仓位这类定制写入）
 * 旧实现只认 data，于是扁平记录整列显示「—」，看着像没记下改了什么。
 */
function fieldsOf(log: AuditLog): Record<string, unknown> {
  const a = parse(log.after) || {}
  const wrapped = a.data && typeof a.data === 'object' && !Array.isArray(a.data)
  const src = (wrapped ? a.data : a) as Record<string, unknown>
  const skip: Set<string> = wrapped ? TECH : new Set([...TECH, ...WRAP])
  return Object.fromEntries(Object.entries(src).filter(([k, v]) => !skip.has(k) && v !== undefined))
}

/** before 也按同一口径取，避免「改前」永远是空 */
function beforeOf(log: AuditLog): Record<string, unknown> {
  const b = parse(log.before) || {}
  return Object.fromEntries(Object.entries(b).filter(([k]) => !WRAP.has(k)))
}

const EXTRA_LABELS: Record<string, string> = {
  blobs: '附件',
  settings: '系统设置',
  auditLogs: '操作日志',
  employeePermission: '员工权限',
  employeeAccount: '员工账号',
  laborEntries: '分包流水',
  material: '物料',
  stockDocs: '库存单据',
  stockTx: '库存流水',
  // 早期补单脚本把 entity 拼成了 stockDocks，审计只增不改，只能在这里认回来
  stockDocks: '库存单据（历史拼写）',
  quotes: '报价单',
  rateItems: '计件标准',
  tasks: '施工任务',
  project: '项目',
  photos: '现场照片',
  customers: '客户',
  surveys: '现场勘察',
  delays: '延期申请',
  opsCredentials: '运维凭据',
  opsIpRecords: '运维 IP 台账',
  bomItems: '材料清单',
}
const entityLabel = (e: string) => EXTRA_LABELS[e] || (TABLE_LABELS as Record<string, string>)[e] || e

/** 服务端存的是 UTC，列表按本地时间显示，免得「刚改的」看起来像上午 */
const timeText = (at: string) => {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return (at || '').replace('T', ' ').slice(0, 16)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const fullTime = (at: string) => {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return at
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
/** upload / batch / - 这类占位 id 不显示，免得一行全是噪音 */
const idText = (id: string) => (['-', '', 'upload', 'batch', 'transaction'].includes(id) ? '' : String(id))
const ipOf = (log: AuditLog) => String(parse(log.after)?.ip || '—')

/** 重算影子/hook 是系统内部动作，对用户无意义，列表里始终不展示 */
const INTERNAL_ENTITY = new Set(['recalc-shadow', 'recalc-hook', 'recalcShadow', 'recalcHook'])
const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const now = Date.now()
  const span = range.value === 'today' ? 86400000 : range.value === 'week' ? 7 * 86400000 : Infinity
  return logs.value.filter((l) => {
    if (INTERNAL_ENTITY.has(l.entity)) return false
    if (!showSync.value && l.action === 'sync') return false
    if (action.value !== 'all' && l.action !== action.value) return false
    if (span !== Infinity) {
      const t = Date.parse(l.at)
      if (!Number.isFinite(t) || now - t > span) return false
    }
    if (!kw) return true
    const hay = [l.operatorName, l.entity, entityLabel(l.entity), l.entityId, JSON.stringify(fieldsOf(l))]
      .join(' ')
      .toLowerCase()
    return hay.includes(kw)
  })
})

const stats = computed(() => {
  const day = Date.now() - 86400000
  const today = logs.value.filter((l) => Date.parse(l.at) >= day)
  const operator = new Set(logs.value.map((l) => l.operatorName || '—'))
  return {
    today: today.length,
    deletes: logs.value.filter((l) => l.action === 'delete').length,
    operators: operator.size,
    latest: logs.value[0]?.at,
  }
})

/** 服务端模式：审计留痕在服务端库里，本地 Dexie 是空的，必须直接拉列表 */
async function loadFromServer(): Promise<AuditLog[] | null> {
  if (!getStoredServerSession()) return null
  const res = await apiGet<{ data?: { items?: AuditLog[] } } | { items?: AuditLog[] }>(`/audit-logs?limit=400&sort=-at&_=${Date.now()}`)
  const body = res as { data?: { items?: AuditLog[] }; items?: AuditLog[] }
  return body.data?.items ?? body.items ?? []
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const remote = await loadFromServer().catch(() => null)
    if (remote) {
      logs.value = remote
        .filter((l) => l.at)
        .sort((a, b) => cmpText(b.at, a.at))
        .slice(0, 400)
      return
    }
    const all = await db.auditLogs.toArray()
    logs.value = all
      .filter((l) => l.at)
      .sort((a, b) => cmpText(b.at, a.at))
      .slice(0, 400)
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

onMounted(load)

function exportCsv() {
  const head = ['时间', '操作人', '动作', '对象', '对象ID', 'IP', '变更字段']
  const lines = filtered.value.map((l) => {
    const f = fieldsOf(l)
    const changes = Object.keys(f)
      .map((k) => `${fieldLabel(k)}：${String(f[k]).replace(/[",\n]/g, ' ').slice(0, 60)}`)
      .join('; ')
    return [timeText(l.at), l.operatorName || '', actionLabel(l.action), entityLabel(l.entity), l.entityId, ipOf(l), changes]
      .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
      .join(',')
  })
  const blob = new Blob([`\uFEFF${[head.join(','), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `操作留痕-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

/** 内部字段名 → 人话，避免用户看到 name=/size=/mime= 这种开发期词汇 */
const FIELD_LABELS: Record<string, string> = {
  name: '名称', title: '标题', code: '编号', status: '状态', amount: '金额', price: '单价',
  received: '已收', quantity: '数量', progress: '进度', ownerId: '负责人', projectId: '项目',
  employeeId: '员工', remark: '备注', description: '说明', date: '日期', startDate: '开始日期',
  dueDate: '截止日期', planDate: '计划日期', signDate: '签订日期', contractId: '合同',
  customerName: '客户', address: '地址', phone: '电话', content: '内容',
  size: '大小', mime: '类型', fileName: '文件名', fileId: '附件', attachmentIds: '附件',
  photoIds: '照片', memberIds: '成员', tags: '标签', category: '分类',
  toWhere: '入到仓位', fromWhere: '从哪出仓', voidedAt: '作废时间', voidReason: '作废原因',
  supplierName: '供应商', docCode: '单据号', docId: '单据', materialId: '物料', warehouse: '仓库',
  actualEndDate: '实际完成', baselineEndDate: '原计划结束', deletedAt: '删除时间', operator: '经办人',
}
const fieldLabel = (k: string) => FIELD_LABELS[k] || k

function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

const pretty = (k: string, v: unknown) => {
  if (v == null) return '—'
  if (/FileId$/.test(k)) return v ? '已上传' : '—'
  if (k === 'size' && typeof v === 'number') return bytes(v)
  if (Array.isArray(v)) return v.length ? `${v.length} 项` : '—'
  if (typeof v === 'object') return '已更新'
  const s = String(v)
  return s.length > 60 ? `${s.slice(0, 60)}…` : s
}

/** 列表里的一行摘要：字段名说人话，最多 n 项 */
const changeText = (log: AuditLog, n = 3) => {
  // 删除类没有 after，只能拿删除前快照说话，否则整列都是「—」
  const after = fieldsOf(log)
  const src = Object.keys(after).length ? after : beforeOf(log)
  const keys = Object.keys(src)
  const body = keys.slice(0, n).map((k) => `${fieldLabel(k)}：${pretty(k, src[k])}`).join(' · ')
  const text = body ? (log.action === 'delete' ? `删除时：${body}` : body) : '—'
  return { text, more: Math.max(0, keys.length - n) }
}

function diffOf(log: AuditLog): { key: string; from: string; to: string }[] {
  const before = beforeOf(log)
  const after = fieldsOf(log)
  return Object.keys(after).map((k) => ({
    key: k,
    from: pretty(k, before[k]),
    to: pretty(k, after[k]),
  }))
}
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-5">
    <PageHeader title="操作留痕" subtitle="谁在什么时候改了什么，一条不留，只增不改">
      <GlassButton variant="ghost" size="sm" @click="load">刷新</GlassButton>
      <GlassButton variant="primary" size="sm" @click="exportCsv">导出 CSV</GlassButton>
    </PageHeader>

    <div class="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="近 24 小时操作" :value="stats.today" hint="写操作条数" />
      <GlassStat label="累计留痕" :value="logs.length" hint="最近 400 条内" />
      <GlassStat label="删除类操作" :value="stats.deletes" hint="均可回溯原值" />
      <GlassStat label="操作人" :value="stats.operators" hint="按账号统计" />
    </div>

    <GlassCard class="mb-3" padding="sm">
      <div class="flex flex-wrap items-center gap-2">
        <GlassSegmented v-model="range" :options="rangeOptions" size="sm" />
        <GlassSegmented v-model="action" :options="actionOptions" size="sm" />
        <div class="min-w-[180px] flex-1 sm:max-w-[320px]">
          <GlassInput v-model="keyword" placeholder="搜对象 / 操作人 / 字段值" />
        </div>
        <GlassButton size="xs" :variant="showSync ? 'primary' : 'ghost'" @click="showSync = !showSync">
          {{ showSync ? '含系统同步' : '不含同步' }}
        </GlassButton>
        <span class="ml-auto text-[12px] text-ink-4">{{ filtered.length }} 条</span>
      </div>
    </GlassCard>

    <GlassCard padding="none">
      <div v-if="loading" class="space-y-2 p-4">
        <GlassSkeleton v-for="i in 6" :key="i" :height="40" />
      </div>
      <GlassEmpty v-else-if="loadError" :text="`留痕没读出来：${loadError}`">
        <GlassButton size="sm" variant="ghost" @click="load">重试</GlassButton>
      </GlassEmpty>
      <GlassEmpty v-else-if="!filtered.length" text="这个范围内没有操作记录，换个时间范围或清掉关键词看看" />
      <div v-else>
        <!-- 手机端：表格会横向溢出，改成卡片逐条读 -->
        <div class="divide-y divide-nv-4/60 sm:hidden">
          <div v-for="l in filtered" :key="l.id" class="px-3 py-2.5">
            <div class="flex items-center gap-2">
              <GlassBadge :label="actionLabel(l.action)" size="xs" :tone="ACTION_TONE[l.action] || 'idle'" />
              <span class="text-[12px] text-ink-1">{{ entityLabel(l.entity) }}</span>
              <span v-if="idText(l.entityId)" class="truncate text-[12px] text-ink-4">{{ idText(l.entityId).slice(0, 10) }}</span>
              <span class="ml-auto t-num text-[12px] text-ink-4">{{ timeText(l.at) }}</span>
            </div>
            <p class="mt-1 line-clamp-2 text-[12px] text-ink-3">
              {{ changeText(l, 2).text }}
            </p>
            <div class="mt-1 flex items-center gap-2 text-[12px] text-ink-4">
              <span>{{ l.operatorName || '—' }}</span>
              <span class="t-num">{{ ipOf(l) }}</span>
              <GlassButton size="xs" variant="ghost" class="ml-auto" @click="detail = l">详情</GlassButton>
            </div>
          </div>
        </div>

        <div class="hidden overflow-x-auto sm:block">
        <table class="w-full table-fixed text-left">
          <colgroup>
            <col style="width: 128px" />
            <col style="width: 96px" />
            <col style="width: 104px" />
            <col style="width: 210px" />
            <col />
            <col style="width: 118px" />
            <col style="width: 64px" />
          </colgroup>
          <thead class="bg-nv-2/80">
            <tr class="text-[12px] text-ink-3">
              <th class="border-b border-glass-line px-3 py-2.5 text-left font-medium">时间</th>
              <th class="whitespace-nowrap border-b border-glass-line px-3 py-2.5 text-left font-medium">操作人</th>
              <th class="whitespace-nowrap border-b border-glass-line px-3 py-2.5 text-left font-medium">动作</th>
              <th class="whitespace-nowrap border-b border-glass-line px-3 py-2.5 text-left font-medium">对象</th>
              <th class="border-b border-glass-line px-3 py-2.5 text-left font-medium">变更内容</th>
              <th class="whitespace-nowrap border-b border-glass-line px-3 py-2.5 text-left font-medium">来源 IP</th>
              <th class="border-b border-glass-line px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="l in filtered"
              :key="l.id"
              class="border-b border-nv-4/50 text-[12px] text-ink-2 transition-colors last:border-b-0 hover:bg-nv-2/60"
            >
              <td class="whitespace-nowrap px-3 py-3 t-num text-ink-3">{{ timeText(l.at) }}</td>
              <td class="whitespace-nowrap px-3 py-3">{{ l.operatorName || '—' }}</td>
              <td class="overflow-hidden px-3 py-3">
                <span class="inline-flex max-w-full overflow-hidden" :title="l.action">
                  <GlassBadge :label="actionLabel(l.action)" size="xs" :tone="ACTION_TONE[l.action] || 'idle'" />
                </span>
              </td>
              <td class="whitespace-nowrap px-3 py-3">
                {{ entityLabel(l.entity) }}
                <span v-if="idText(l.entityId)" class="text-[12px] text-ink-4">· {{ idText(l.entityId).slice(0, 14) }}</span>
              </td>
              <td class="max-w-[460px] overflow-hidden px-3 py-3">
                <span class="block line-clamp-2 break-words text-ink-2">{{ changeText(l).text }}</span>
                <span v-if="changeText(l).more" class="mt-0.5 block text-[12px] text-ink-4">另有 {{ changeText(l).more }} 项变更</span>
              </td>
              <td class="whitespace-nowrap px-3 py-3 t-num text-[12px] text-ink-4">{{ ipOf(l) }}</td>
              <td class="px-3 py-3 text-right">
                <GlassButton size="xs" variant="ghost" @click="detail = l">详情</GlassButton>
              </td>
            </tr>
          </tbody>
        </table>
        </div>
      </div>
    </GlassCard>

    <GlassModal :open="!!detail" title="操作详情" :subtitle="detail ? [entityLabel(detail.entity), idText(detail.entityId)].filter(Boolean).join(' · ') : ''" width="660px" @close="detail = null">
      <div v-if="detail" class="space-y-3 text-[12px]">
        <div class="grid grid-cols-2 gap-2 rounded-[12px] bg-nv-2/60 p-3">
          <div><span class="text-ink-4">操作人：</span>{{ detail.operatorName || '—' }}</div>
          <div><span class="text-ink-4">时间：</span><span class="t-num">{{ fullTime(detail.at) }}</span></div>
          <div><span class="text-ink-4">动作：</span>{{ actionLabel(detail.action) }}</div>
          <div><span class="text-ink-4">来源 IP：</span><span class="t-num">{{ ipOf(detail) }}</span></div>
        </div>
        <div v-if="diffOf(detail).length" class="overflow-hidden rounded-[12px] border border-nv-4">
          <table class="w-full text-left text-[12px]">
            <thead class="bg-nv-2/70 text-ink-4">
              <tr>
                <th class="px-3 py-1.5 font-medium">字段</th>
                <th class="px-3 py-1.5 font-medium">改动前</th>
                <th class="px-3 py-1.5 font-medium">改动后</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in diffOf(detail)" :key="d.key" class="border-t border-nv-4/60">
                <td class="px-3 py-1.5 text-ink-3">{{ d.key }}</td>
                <td class="max-w-[200px] truncate px-3 py-1.5 text-ink-3" :title="d.from">{{ d.from }}</td>
                <td class="max-w-[200px] truncate px-3 py-1.5 text-ink-1" :title="d.to">{{ d.to }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!diffOf(detail).length && !detail.before" class="text-[12px] text-ink-4">
          这条没有字段级改动，具体动作见上方「动作 / 来源 IP」。
        </p>
        <div v-if="detail.before" class="rounded-[12px] bg-nv-2/50 p-3">
          <p class="mb-1 text-[12px] text-ink-4">{{ detail.action === 'delete' ? '删除前快照' : '改动前快照' }}</p>
          <pre class="max-h-[220px] overflow-auto whitespace-pre-wrap break-all text-[12px] text-ink-3">{{ detail.before }}</pre>
        </div>
      </div>
      <template #footer>
        <GlassButton variant="primary" @click="detail = null">关闭</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>