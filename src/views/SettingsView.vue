<script setup lang="ts">
/** 系统设置 + 服务器数据导入导出 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassSwitch from '@/components/glass/GlassSwitch.vue'
import { useAppStore } from '@/stores/app'
import { ORG_NAME_MAX, sanitizeOrgName, useSettingsStore } from '@/stores/settings'
import { LOGO_MAX_BYTES, LOGO_MAX_SIDE, dataUrlBytes, fitLogoSize, formatBytes } from '@/utils/logo'
import { SEAL_MAX_BYTES, fileToSealDataUrl } from '@/utils/seal'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { resolveTheme } from '@/composables/useTheme'
import { MODULE_LABEL, ROLE_OPTIONS, visibleModules, type Role } from '@/constants/permissions'
import {
  exportSnapshot,
  downloadSnapshot,
  importSnapshot,
  exportExcel,
  importExcel,
  exportCsv,
} from '@/services/backupService'
import { TABLE_NAMES, type TableName } from '@/database/db'
import { TABLE_LABELS } from '@/constants/fieldLabels'
import { accessService, type LoginAuditRow } from '@/services/accessService'
import { auditService } from '@/services/auditService'
import { getStoredServerSession, logoutFromServer, changeServerPassword } from '@/data/serverSession'

const app = useAppStore()
const router = useRouter()
/** 构建版本号：出问题时让用户报这个值，能直接定位线上是哪一次构建 */
const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'
const { projOptions } = useLookups()
const { ok, err } = useToast()

/* ---------- 公司信息（结算书抬头 / 页脚 / 用工对账单署名） ---------- */
const settingsStore = useSettingsStore()
const orgDraft = ref(app.settings.orgName)
const orgSaving = ref(false)
/** 输入不合法时给出即时提示；为空视为「正在编辑」，不提前报错 */
const orgError = computed(() => (orgDraft.value.trim() ? (sanitizeOrgName(orgDraft.value) ? '' : `需 2–${ORG_NAME_MAX} 个字符`) : ''))
const orgDirty = computed(() => sanitizeOrgName(orgDraft.value) !== app.settings.orgName)
/** 其他端改了公司名（同步下来）时，未在编辑中的输入框跟着更新 */
watch(
  () => app.settings.orgName,
  (v) => {
    if (!orgSaving.value && !orgDirty.value) orgDraft.value = v
  },
)
async function saveOrgName() {
  const next = sanitizeOrgName(orgDraft.value)
  if (!next) {
    err(`公司名称需为 2–${ORG_NAME_MAX} 个字符`)
    return
  }
  orgSaving.value = true
  try {
    await settingsStore.setOrgName(next)
    orgDraft.value = next
    ok('公司名称已保存，打印单据立即生效')
  } catch (e) {
    err((e as Error).message)
  } finally {
    orgSaving.value = false
  }
}

/* Logo：选图后在浏览器里等比压缩再存，避免把几 MB 原图塞进设置到处同步 */
const logoInput = ref<HTMLInputElement | null>(null)
const logoSaving = ref(false)

function pickLogo() {
  logoInput.value?.click()
}

/** 用 canvas 把图片等比缩到 maxSide 以内，输出 PNG（保留透明底，打印不糊） */
function compressImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('这不是有效的图片文件'))
      img.onload = () => {
        const { width, height } = fitLogoSize(img.naturalWidth, img.naturalHeight)
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('当前浏览器不支持图片处理'))
          return
        }
        ctx.drawImage(img, 0, 0, width, height)
        resolve({ dataUrl: canvas.toDataURL('image/png'), width, height })
      }
      img.src = String(reader.result ?? '')
    }
    reader.readAsDataURL(file)
  })
}

async function onLogoChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许重复选同一个文件
  if (!file) return
  if (!file.type.startsWith('image/')) {
    err('请选择图片文件（建议 PNG，透明底效果最好）')
    return
  }
  logoSaving.value = true
  try {
    let out = await compressImage(file)
    // 压缩后仍超标（极复杂的图）：再缩一档
    if (dataUrlBytes(out.dataUrl) > LOGO_MAX_BYTES) {
      const smaller = await new Promise<{ dataUrl: string }>((resolve, reject) => {
        const img = new Image()
        img.onerror = () => reject(new Error('图片处理失败'))
        img.onload = () => {
          const { width, height } = fitLogoSize(img.naturalWidth, img.naturalHeight, Math.round(LOGO_MAX_SIDE * 0.7))
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          canvas.getContext('2d')?.drawImage(img, 0, 0, width, height)
          resolve({ dataUrl: canvas.toDataURL('image/png') })
        }
        img.src = out.dataUrl
      })
      out = { ...out, dataUrl: smaller.dataUrl }
    }
    await settingsStore.setOrgLogo(out.dataUrl)
    ok(`Logo 已更新（${out.width}×${out.height}，${formatBytes(dataUrlBytes(out.dataUrl))}）`)
  } catch (e2) {
    err((e2 as Error).message)
  } finally {
    logoSaving.value = false
  }
}

async function removeLogo() {
  logoSaving.value = true
  try {
    await settingsStore.setOrgLogo(undefined)
    ok('已移除 logo，单据回到纯文字抬头')
  } catch (e) {
    err((e as Error).message)
  } finally {
    logoSaving.value = false
  }
}

/* 电子签章：白底红章上传后自动去白底，打印单据贴章 / 多页骑缝 */
const sealInput = ref<HTMLInputElement | null>(null)
const sealSaving = ref(false)

function pickSeal() {
  sealInput.value?.click()
}

async function onSealChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许重复选同一个文件
  if (!file) return
  if (!file.type.startsWith('image/')) {
    err('请选择图片文件（白底红章最好，PNG / JPG 都行）')
    return
  }
  sealSaving.value = true
  try {
    const out = await fileToSealDataUrl(file)
    await settingsStore.setOrgSeal(out.dataUrl)
    ok(`电子签章已更新（${out.width}×${out.height}，${formatBytes(dataUrlBytes(out.dataUrl))}），单据会自动盖章`)
  } catch (e2) {
    err((e2 as Error).message)
  } finally {
    sealSaving.value = false
  }
}

async function removeSeal() {
  sealSaving.value = true
  try {
    await settingsStore.setOrgSeal(undefined)
    ok('已移除电子签章，单据回到「盖章位留白」')
  } catch (e) {
    err((e as Error).message)
  } finally {
    sealSaving.value = false
  }
}

async function toggleSealAuto(next: boolean) {
  try {
    await settingsStore.setSealAutoStamp(next)
    ok(next ? '已开启自动盖章' : '已暂停自动盖章（章仍保留，单据不盖）')
  } catch (e) {
    err((e as Error).message)
  }
}

/* ---------- 账号与登录 ---------- */
const serverAccount = getStoredServerSession()
const accountName = serverAccount?.username || '管理员'
const accountRole = serverAccount?.role === 'worker' ? '一线员工' : '管理员'
const logoutOpen = ref(false)
const loggingOut = ref(false)
async function doLogout() {
  loggingOut.value = true
  try {
    await logoutFromServer()
    ok('已退出登录')
    window.location.replace('/login.html')
  } catch {
    window.location.replace('/login.html')
  } finally {
    loggingOut.value = false
  }
}

/* ---------- 修改密码 ---------- */
const pwdOpen = ref(false)
const pwdCurrent = ref('')
const pwdNew = ref('')
const pwdConfirm = ref('')
const pwdBusy = ref(false)

/** 前端先做一遍强度校验，规则与后端 checkPasswordStrength 一致 */
function pwdHint(p: string): string {
  if (!p) return ''
  if (p.length < 10) return `还差 ${10 - p.length} 位（至少 10 位）`
  if (!/[a-zA-Z]/.test(p) || !/\d/.test(p)) return '需同时包含字母和数字'
  return ''
}

function openPwd() {
  pwdCurrent.value = ''
  pwdNew.value = ''
  pwdConfirm.value = ''
  pwdOpen.value = true
}

async function submitPwd() {
  if (!pwdCurrent.value) return err('请输入当前密码')
  const hint = pwdHint(pwdNew.value)
  if (hint) return err(hint)
  if (pwdNew.value !== pwdConfirm.value) return err('两次输入的新密码不一致')
  pwdBusy.value = true
  try {
    await changeServerPassword(pwdCurrent.value, pwdNew.value)
    pwdOpen.value = false
    ok('密码已修改', '请用新密码重新登录')
    setTimeout(() => window.location.replace('/login.html'), 800)
  } catch (e) {
    err(e instanceof Error ? e.message : '修改密码失败')
  } finally {
    pwdBusy.value = false
  }
}

const cur = ref<string>(app.settings.currentProjectId)
/* 顶部项目可能在别处被切换（左栏下拉 / 项目页），这里跟着同步，避免出现「上面有值、下面未选择」 */
watch(
  () => app.settings.currentProjectId,
  (v) => {
    if (v && v !== cur.value) cur.value = v
  },
  { immediate: true },
)
watch(cur, (v) => void app.setCurrentProject(v))

/* RBAC：角色 + 操作人 */
const { role, setRole } = usePermission()
const operator = ref(app.settings.operatorName ?? '')
watch(operator, (v) => void app.setOperatorName(v))

function onRoleChange(v?: string | number) {
  void setRole(String(v ?? 'owner') as Role)
}

const totalModules = Object.keys(MODULE_LABEL).length
const visibleCount = computed(() => visibleModules(role.value).length)

const csvName = ref<TableName>('projects')
const csvOpts = TABLE_NAMES.map((n) => ({ value: n, label: TABLE_LABELS[n] ?? n }))

const jsonInput = ref<HTMLInputElement | null>(null)
const excelInput = ref<HTMLInputElement | null>(null)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const themeOptions = [
  { value: 'system', label: '跟随系统' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
] as const
const effectiveTheme = computed(() => resolveTheme(app.settings.theme))

/**
 * 主题切换：从被点的按钮位置扩散一圈，整屏平滑过渡到新主题。
 * 浏览器不支持 View Transition 时退回普通切换。
 */
function switchTheme(mode: (typeof themeOptions)[number]['value'], e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null
  const r = el?.getBoundingClientRect()
  const x = r ? r.left + r.width / 2 : window.innerWidth / 2
  const y = r ? r.top + r.height / 2 : window.innerHeight / 2
  const root = document.documentElement
  root.style.setProperty('--pulse-x', `${x}px`)
  root.style.setProperty('--pulse-y', `${y}px`)

  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }
  if (!doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    app.setTheme(mode)
    return
  }
  doc.startViewTransition(() => app.setTheme(mode))
  window.setTimeout(() => {
    root.animate?.(
      [{ opacity: 0.35 }, { opacity: 1 }],
      { duration: 420, easing: 'cubic-bezier(0.32,0.72,0,1)' },
    )
  }, 0)
}

async function doExportJson() {
  const snap = await exportSnapshot(true)
  downloadSnapshot(snap)
  ok('已导出 JSON 备份')
}
function onImportJson(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  ;(async () => {
    try {
      const r = await importSnapshot(f, 'merge')
      await app.reloadProjects()
      ok(`导入成功：${r.tables} 张表`)
    } catch (ex) {
      err('导入失败：' + (ex as Error).message)
    }
  })()
  ;(e.target as HTMLInputElement).value = ''
}

async function doExportExcel() {
  await exportExcel()
  ok('已导出 Excel')
}
function onImportExcel(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  ;(async () => {
    try {
      const done = await importExcel(f, 'merge')
      ok(`Excel 导入成功：${done.join(', ') || '无'}`)
    } catch (ex) {
      err('导入失败：' + (ex as Error).message)
    }
  })()
  ;(e.target as HTMLInputElement).value = ''
}

async function doExportCsv() {
  await exportCsv(csvName.value)
  ok(`已导出 ${TABLE_LABELS[csvName.value] ?? csvName.value}.csv`)
}


onMounted(() => {
  cur.value = app.settings.currentProjectId
  void loadAudit()
})

/* 登录安全：最近登录记录（仅管理员可读，失败静默） */
const audit = ref<LoginAuditRow[]>([])
const auditNote = ref('读取中…')
/* 登录记录分页：10 条一页，避免整页被日志拉长 */
const AUDIT_PAGE_SIZE = 10
const auditPage = ref(1)
const auditPages = computed(() => Math.max(1, Math.ceil(audit.value.length / AUDIT_PAGE_SIZE)))
const pagedAudit = computed(() =>
  audit.value.slice((auditPage.value - 1) * AUDIT_PAGE_SIZE, auditPage.value * AUDIT_PAGE_SIZE),
)
function goAuditPage(n: number) {
  auditPage.value = Math.min(Math.max(1, n), auditPages.value)
}
/* 页码窗口：当前页两侧各一个，最多 5 个 */
const auditPageList = computed(() => {
  const total = auditPages.value
  const cur = auditPage.value
  const start = Math.max(1, Math.min(cur - 2, total - 4))
  const end = Math.min(total, start + 4)
  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
})

async function loadAudit() {
  try {
    audit.value = await accessService.loginAudit()
    auditNote.value = audit.value.length ? '' : '暂无登录记录'
    auditPage.value = 1
  } catch {
    audit.value = []
    auditNote.value = '仅管理员可查看登录记录'
    auditPage.value = 1
  }
}

/* 登录审计与业务操作日志导出（P0-E2 / E3） */
function toCsv(rows: (string | number)[][], name: string) {
  const csv = '\ufeff' + rows.map((r) => r.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

function exportLoginAudit() {
  if (!audit.value.length) return err('没有可导出的登录记录')
  toCsv(
    [['出具单位', app.settings.orgName], ['时间', '账号', 'IP', '结果'], ...audit.value.map((r) => [new Date(r.at).toLocaleString('zh-CN'), r.username, r.ip, r.ok ? '成功' : '失败'])],
    `登录审计-${new Date().toISOString().slice(0, 10)}.csv`,
  )
  ok('登录审计已导出')
}

async function exportOpsLog() {
  try {
    const rows = await auditService.recent(5000)
    if (!rows.length) return err('还没有操作日志')
    toCsv(
      [
        ['出具单位', app.settings.orgName],
        ['时间', '对象', '对象ID', '动作', '操作人', '变更前', '变更后'],
        ...rows.map((r) => [
          new Date(r.at).toLocaleString('zh-CN'),
          r.entity,
          r.entityId,
          r.action,
          r.operatorName ?? r.operatorId ?? '',
          r.before ?? '',
          r.after ?? '',
        ]),
      ],
      `操作日志-${new Date().toISOString().slice(0, 10)}.csv`,
    )
    ok(`已导出 ${rows.length} 条操作日志`)
  } catch (e) {
    err('导出失败：' + (e as Error).message)
  }
}

function fmtAt(ms: number) {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="系统设置" subtitle="组织 · 主题 · 服务器数据" />

    <!-- 账号与登录 -->
    <GlassCard title="账号与登录" subtitle="当前登录身份；换人或退出都从这里走" class="mb-3">
      <div class="flex flex-wrap items-center gap-3">
        <span class="grid h-10 w-10 place-items-center rounded-full bg-accent/15 text-[14px] font-semibold text-accent">
          {{ accountName.slice(0, 1).toUpperCase() }}
        </span>
        <div class="min-w-0 flex-1 leading-tight">
          <p class="text-[14px] font-medium text-ink-1">{{ accountName }}</p>
          <p class="mt-0.5 text-[12px] text-ink-3">{{ accountRole }} · 登录状态有效 8 小时</p>
        </div>
        <div class="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-3">
          <GlassButton variant="secondary" size="sm" block @click="openPwd">修改密码</GlassButton>
          <GlassButton variant="secondary" size="sm" block @click="router.push('/profile')">个人信息</GlassButton>
          <GlassButton variant="ghost" size="sm" block @click="logoutOpen = true">退出登录</GlassButton>
        </div>
      </div>
    </GlassCard>

    <!-- 公司信息 -->
    <GlassCard
      title="公司信息"
      subtitle="用于工程结算书抬头与页脚、用工对账单署名；改完立刻生效，不用重发版本"
      class="mb-3"
    >
      <div class="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <GlassInput
          v-model="orgDraft"
          label="公司名称"
          placeholder="例如：天讯未来科技开发有限公司"
          :error="orgError"
        />
        <div class="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <GlassButton variant="ghost" size="sm" block :disabled="!orgDirty || orgSaving" @click="orgDraft = app.settings.orgName">
            还原
          </GlassButton>
          <GlassButton variant="primary" size="sm" block :loading="orgSaving" :disabled="!orgDirty || !!orgError" @click="saveOrgName">
            保存
          </GlassButton>
        </div>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-nv-1 p-3">
        <div class="grid h-14 w-28 shrink-0 place-items-center overflow-hidden rounded-[12px] border border-glass-line bg-white">
          <img v-if="app.settings.orgLogo" :src="app.settings.orgLogo" alt="公司 Logo" class="max-h-12 max-w-24 object-contain" />
          <span v-else class="text-[12px] text-ink-3">未上传 Logo</span>
        </div>
        <div class="min-w-0 grow basis-[150px]">
          <p class="text-[13px] font-medium text-ink-1">单据表头 Logo</p>
          <p class="mt-0.5 text-[12px] leading-relaxed text-ink-3">
            建议 PNG 透明底，宽高比 3:1 以内；自动压缩到长边 {{ LOGO_MAX_SIDE }}px、{{ formatBytes(LOGO_MAX_BYTES) }} 以内
          </p>
        </div>
        <div class="flex shrink-0 gap-2">
          <input ref="logoInput" type="file" accept="image/*" class="hidden" @change="onLogoChange" />
          <GlassButton variant="secondary" size="sm" :loading="logoSaving" @click="pickLogo">
            {{ app.settings.orgLogo ? '更换' : '上传' }}
          </GlassButton>
          <GlassButton v-if="app.settings.orgLogo" variant="ghost" size="sm" :disabled="logoSaving" @click="removeLogo">
            移除
          </GlassButton>
        </div>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-nv-1 p-3">
        <div class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-[12px] border border-glass-line bg-white">
          <img v-if="app.settings.orgSeal" :src="app.settings.orgSeal" alt="电子签章" class="max-h-14 max-w-14 object-contain" />
          <span v-else class="px-1 text-center text-[12px] leading-tight text-ink-3">未上传<br />签章</span>
        </div>
        <div class="min-w-0 grow basis-[150px]">
          <p class="text-[13px] font-medium text-ink-1">电子签章（公章）</p>
          <p class="mt-0.5 text-[12px] leading-relaxed text-ink-3">
            白底红章直接上传，自动去白底；打印单据时盖在「单位（盖章）」位，多页单据自动加右边缘骑缝章。上限 {{ formatBytes(SEAL_MAX_BYTES) }}
          </p>
        </div>
        <div class="flex shrink-0 gap-2">
          <input ref="sealInput" type="file" accept="image/*" class="hidden" @change="onSealChange" />
          <GlassButton variant="secondary" size="sm" :loading="sealSaving" @click="pickSeal">
            {{ app.settings.orgSeal ? '更换' : '上传' }}
          </GlassButton>
          <GlassButton v-if="app.settings.orgSeal" variant="ghost" size="sm" :disabled="sealSaving" @click="removeSeal">
            移除
          </GlassButton>
        </div>
      </div>
      <div v-if="app.settings.orgSeal" class="mt-2 flex items-center justify-between gap-3 rounded-[14px] bg-nv-1 px-3 py-2.5">
        <div class="min-w-0">
          <p class="text-[13px] font-medium text-ink-1">单据自动盖章</p>
          <p class="mt-0.5 text-[12px] text-ink-3">关掉后章还留着，但对账单 / 结算书不再自动盖</p>
        </div>
        <GlassSwitch :model-value="app.settings.sealAutoStamp !== false" @update:model-value="toggleSealAuto" />
      </div>

      <p class="mt-2.5 rounded-[12px] bg-nv-1 px-3 py-2 text-[12px] leading-relaxed text-ink-3">
        打印效果预览：<span class="font-medium text-ink-1">{{ sanitizeOrgName(orgDraft) || app.settings.orgName }}</span>
        <span class="text-ink-3"> · 工程结算书</span>
      </p>
    </GlassCard>

    <!-- 基本信息 -->
    <GlassCard title="基本信息" class="mb-3">
      <dl class="divide-y divide-glass-line rounded-[16px] bg-nv-1 px-3.5">
        <div class="flex items-center justify-between gap-4 py-3">
          <dt class="shrink-0 text-[12px] text-ink-3">当前组织</dt>
          <dd class="truncate text-right text-[13px] font-medium text-ink-1">{{ app.settings.orgName }}</dd>
        </div>
        <div class="flex items-center justify-between gap-4 py-3">
          <dt class="shrink-0 text-[12px] text-ink-3">界面主题</dt>
          <dd>
            <GlassBadge :label="effectiveTheme === 'dark' ? '深色 Dark' : '浅色 Light'" :tone="effectiveTheme === 'dark' ? 'idle' : 'accent'" />
          </dd>
        </div>
        <div class="flex items-center justify-between gap-4 py-3">
          <dt class="shrink-0 text-[12px] text-ink-3">当前项目</dt>
          <dd class="truncate text-right text-[13px] font-medium text-ink-1">{{ app.currentProject?.name ?? '全部项目' }}</dd>
        </div>
        <div class="py-3">
          <dt class="mb-2 text-[12px] text-ink-3">切换当前项目</dt>
          <dd><GlassInput v-model="cur" :options="projOpts" size="sm" /></dd>
        </div>
      </dl>
    </GlassCard>

    <!-- 身份与权限 -->
    <GlassCard
      title="身份与权限"
      subtitle="客户端角色权限（RBAC）：切换角色即可预览不同岗位看到的菜单与操作"
      class="mb-3"
    >
      <div class="grid gap-3 sm:grid-cols-3">
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <GlassInput :model-value="role" label="当前角色" :options="ROLE_OPTIONS" @update:model-value="onRoleChange" />
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <p class="text-[12px] text-ink-3">操作人姓名</p>
          <div class="mt-1.5">
            <GlassInput v-model="operator" placeholder="导出备注 / 审计用" />
          </div>
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <p class="text-[12px] text-ink-3">当前角色可访问模块</p>
          <p class="mt-1.5 text-[14px] font-medium text-ink-1">
            {{ visibleCount }} <span class="text-[12px] font-normal text-ink-4">/ {{ totalModules }} 个</span>
          </p>
        </div>
      </div>
      <p class="mt-3 text-[12px] leading-relaxed text-ink-4">
        权限矩阵单源定义于 <code class="rounded bg-nv-2 px-1 py-0.5 text-ink-3">constants/permissions.ts</code>：
        侧边栏菜单、路由守卫、快捷新增、页面操作按钮全部派生自它。缺省角色为「老板」，不影响原有使用习惯。
      </p>
    </GlassCard>

    <!-- 外观主题 -->
    <!-- 登录安全 -->
    <GlassCard title="登录安全" subtitle="最近的登录记录（成功与失败都会留痕，保留 30 天）" class="mb-3">
      <div class="rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
        管理员口令请勿长期使用初始值；如需更换，在服务器执行
        <code class="mx-1 rounded bg-black/10 px-1">/opt/projectos/ops/set-admin-password.sh</code>
        即可（脚本会提示输入新口令并自动重启服务）。
      </div>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <GlassButton variant="ghost" size="sm" @click="exportLoginAudit">导出登录审计</GlassButton>
        <GlassButton variant="ghost" size="sm" @click="exportOpsLog">导出操作日志</GlassButton>
        <GlassButton variant="ghost" size="sm" @click="loadAudit">刷新</GlassButton>
      </div>
      <div v-if="auditNote" class="mt-2 text-[12px] text-ink-4">{{ auditNote }}</div>
      <!-- 手机：登录记录改为卡片，避免 4 列表格在 390 宽里挤成一条线 -->
      <div v-if="!auditNote" class="mt-2 space-y-1.5 sm:hidden">
        <div v-for="(r, i) in pagedAudit" :key="`m-${auditPage}-${i}`" class="rounded-[12px] border border-glass-line-2/60 bg-nv-1 px-3 py-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] font-medium text-ink-1">{{ r.username || '—' }}</span>
            <GlassBadge :label="r.ok ? '成功' : '失败'" size="xs" :tone="r.ok ? 'ok' : 'risk'" />
          </div>
          <p class="t-num mt-0.5 text-[11.5px] text-ink-4">{{ fmtAt(r.at) }} · {{ r.ip || '—' }}</p>
        </div>
      </div>
      <div v-if="!auditNote" class="mt-2 hidden overflow-hidden rounded-[14px] border border-glass-line-2/60 sm:block">
        <table class="w-full text-[12px]">
          <thead class="bg-nv-2/70 text-ink-3">
            <tr>
              <th class="px-2.5 py-1.5 text-left font-medium">时间</th>
              <th class="px-2.5 py-1.5 text-left font-medium">账号</th>
              <th class="px-2.5 py-1.5 text-left font-medium">来源 IP</th>
              <th class="px-2.5 py-1.5 text-left font-medium">结果</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in pagedAudit" :key="`${auditPage}-${i}`" class="border-t border-glass-line-2/50">
              <td class="px-2.5 py-1.5 text-ink-3">{{ fmtAt(r.at) }}</td>
              <td class="px-2.5 py-1.5 text-ink-1">{{ r.username || '—' }}</td>
              <td class="px-2.5 py-1.5 text-ink-4">{{ r.ip || '—' }}</td>
              <td class="px-2.5 py-1.5">
                <GlassBadge :label="r.ok ? '成功' : '失败'" size="xs" :tone="r.ok ? 'ok' : 'risk'" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-if="!auditNote && audit.length > AUDIT_PAGE_SIZE"
        class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-4"
      >
        <span>共 {{ audit.length }} 条 · 第 {{ auditPage }} / {{ auditPages }} 页</span>
        <div class="flex items-center gap-1">
          <GlassButton variant="ghost" size="sm" :disabled="auditPage <= 1" @click="goAuditPage(auditPage - 1)">
            上一页
          </GlassButton>
          <button
            v-for="n in auditPageList"
            :key="n"
            type="button"
            class="h-7 min-w-7 rounded-full px-2 text-[12px] transition-colors"
            :class="n === auditPage ? 'bg-accent text-white font-medium' : 'text-ink-3 hover:bg-nv-2'"
            :aria-current="n === auditPage ? 'page' : undefined"
            @click="goAuditPage(n)"
          >
            {{ n }}
          </button>
          <GlassButton variant="ghost" size="sm" :disabled="auditPage >= auditPages" @click="goAuditPage(auditPage + 1)">
            下一页
          </GlassButton>
        </div>
      </div>
    </GlassCard>

    <!-- 外观主题 -->
    <GlassCard title="外观主题" subtitle="跟随系统配色 / 固定深色 / 固定浅色" class="mb-3">
      <div class="grid grid-cols-3 gap-2">
        <button
          v-for="o in themeOptions"
          :key="o.value"
          type="button"
          class="overflow-hidden rounded-[14px] border px-3 text-left text-[13px] transition-all duration-[380ms] ease-[cubic-bezier(0.22,1.06,0.36,1)]"
          :class="
            app.settings.theme === o.value
              ? 'border-accent/60 bg-accent/14 py-2.5 text-accent'
              : 'border-glass-line bg-nv-2 py-2.5 text-ink-2 hover:text-ink-1'
          "
          @click="switchTheme(o.value, $event)"
        >
          <span class="flex items-center justify-between gap-2">
            <span>{{ o.label }}</span>
            <span
              class="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent/20 transition-all duration-300"
              :style="{
                opacity: app.settings.theme === o.value ? 1 : 0,
                transform: app.settings.theme === o.value ? 'scale(1)' : 'scale(0.4)',
              }"
            >
              <svg class="h-2.5 w-2.5 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
                <path d="m5 13 4 4L19 7" />
              </svg>
            </span>
          </span>
          <span
            class="block text-[12px] leading-snug text-ink-4 transition-all duration-300"
            :style="{
              maxHeight: app.settings.theme === o.value ? '34px' : '0px',
              opacity: app.settings.theme === o.value ? 1 : 0,
              marginTop: app.settings.theme === o.value ? '4px' : '0px',
            }"
          >
            {{ o.value === 'system' ? '跟随设备深色/浅色自动切换' : o.value === 'dark' ? '固定深色，夜间更省眼' : '固定浅色，白天更清晰' }}
          </span>
        </button>
      </div>
      <p class="mt-3 text-[12px] text-ink-4">
        当前生效：<span class="text-ink-2">{{ effectiveTheme === 'dark' ? '深色' : '浅色' }}</span>
        <span class="text-ink-4">（{{ app.settings.theme === 'system' ? '跟随系统' : app.settings.theme === 'dark' ? '已固定深色' : '已固定浅色' }}）</span>
      </p>
    </GlassCard>

    <!-- 服务器数据导入与导出 -->
    <GlassCard title="服务器数据导入与导出" subtitle="所有记录和附件均通过当前服务器工作区读写" class="mb-3">
      <div class="grid gap-2.5 sm:grid-cols-2">
        <GlassButton variant="secondary" block @click="doExportJson">
          <span class="text-[13px]">导出 JSON 备份</span>
        </GlassButton>
        <GlassButton variant="secondary" block @click="jsonInput?.click()">
          <span class="text-[13px]">导入 JSON 备份</span>
        </GlassButton>

        <GlassButton variant="secondary" block @click="doExportExcel">
          <span class="text-[13px]">导出 Excel</span>
        </GlassButton>
        <GlassButton variant="secondary" block @click="excelInput?.click()">
          <span class="text-[13px]">导入 Excel</span>
        </GlassButton>

        <input ref="jsonInput" type="file" accept="application/json,.json" class="hidden" @change="onImportJson" />
        <input ref="excelInput" type="file" accept=".xlsx,.xls" class="hidden" @change="onImportExcel" />

        <div class="flex items-end gap-2 rounded-[16px] bg-nv-1 p-2.5">
          <GlassInput v-model="csvName" label="导出表" :options="csvOpts" class="flex-1" />
          <GlassButton variant="secondary" size="sm" @click="doExportCsv">CSV</GlassButton>
        </div>

      </div>
    </GlassCard>

    <p class="px-1 text-center text-[12px] text-ink-4">
      服务器是业务数据唯一来源；浏览器不保存业务数据。
      <span class="ml-1 select-all text-ink-4/70">构建 {{ buildId }}</span>
    </p>
    <GlassModal
      :open="pwdOpen"
      title="修改密码"
      subtitle="修改成功后需要重新登录；建议使用 10 位以上、字母加数字的组合"
      width="420px"
      @close="pwdOpen = false"
    >
      <div class="space-y-3">
        <div>
          <p class="mb-1.5 text-[12px] text-ink-3">当前密码</p>
          <GlassInput v-model="pwdCurrent" type="password" placeholder="请输入当前密码" autocomplete="current-password" />
        </div>
        <div>
          <p class="mb-1.5 text-[12px] text-ink-3">新密码</p>
          <GlassInput v-model="pwdNew" type="password" placeholder="至少 10 位，含字母和数字" autocomplete="new-password" />
          <p v-if="pwdHint(pwdNew)" class="mt-1 text-[12px] text-warn">{{ pwdHint(pwdNew) }}</p>
        </div>
        <div>
          <p class="mb-1.5 text-[12px] text-ink-3">确认新密码</p>
          <GlassInput v-model="pwdConfirm" type="password" placeholder="再输入一次新密码" autocomplete="new-password" />
          <p v-if="pwdConfirm && pwdConfirm !== pwdNew" class="mt-1 text-[12px] text-risk">两次输入不一致</p>
        </div>
      </div>
      <template #footer>
        <GlassButton variant="ghost" :disabled="pwdBusy" @click="pwdOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="pwdBusy" @click="submitPwd">
          {{ pwdBusy ? '正在提交…' : '确认修改' }}
        </GlassButton>
      </template>
    </GlassModal>

    <GlassModal
      :open="logoutOpen"
      title="退出登录"
      subtitle="退出后需要重新输入账号和密码；换人使用也走这里。"
      width="420px"
      @close="logoutOpen = false"
    >
      <p class="text-[13px] text-ink-2">
        当前账号：<b class="text-ink-1">{{ accountName }}</b>（{{ accountRole }}）
      </p>
      <template #footer>
        <GlassButton variant="ghost" :disabled="loggingOut" @click="logoutOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="loggingOut" @click="doLogout">
          {{ loggingOut ? '正在退出…' : '退出登录' }}
        </GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
