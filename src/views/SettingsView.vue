<script setup lang="ts">
import MigrationCard from '@/components/MigrationCard.vue'
/** 系统设置 + 数据导入导出（完全离线，IndexedDB） */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { useAppStore } from '@/stores/app'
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
import { resetAll } from '@/services/backupService'
import { generateDemoData } from '@/database/seed'
import { db, LEGACY_DATABASE_NAME, WORKSPACE_DATABASE_KEY, WORKSPACE_LIST_KEY, DATABASE_INITIALIZED_KEY, createWorkspaceDatabase, createWorkspaceName, TABLE_NAMES, type TableName } from '@/database/db'
import { TABLE_LABELS } from '@/constants/fieldLabels'
import { switchLocalWorkspace } from '@/composables/useLocalWorkspaceSwitch'

const app = useAppStore()
const { projOptions } = useLookups()
const { ok, err } = useToast()

const cur = ref<string>(app.settings.currentProjectId)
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

const resetOpen = ref(false)
const busy = ref(false)
const jsonInput = ref<HTMLInputElement | null>(null)
const excelInput = ref<HTMLInputElement | null>(null)
const currentWorkspace = ref(db.name)
const workspaces = ref<string[]>(loadWorkspaces())

function loadWorkspaces(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKSPACE_LIST_KEY) ?? '[]')
    return [...new Set([LEGACY_DATABASE_NAME, ...(Array.isArray(saved) ? saved : []), db.name])]
  } catch {
    return [LEGACY_DATABASE_NAME, db.name].filter((v, i, a) => a.indexOf(v) === i)
  }
}

const projOpts = computed(() => [{ value: '', label: '未选择项目' }, ...projOptions()])

const themeOptions = [
  { value: 'system', label: '跟随系统' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
] as const
const effectiveTheme = computed(() => resolveTheme(app.settings.theme))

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
      const r = await importSnapshot(f, 'replace')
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

async function doReset() {
  busy.value = true
  try {
    await resetAll()
    await generateDemoData()
    localStorage.setItem(DATABASE_INITIALIZED_KEY, '1')
    await app.reloadProjects()
    cur.value = app.settings.currentProjectId
    ok('已重置并重建演示数据')
    resetOpen.value = false
  } catch (ex) {
    err('重置失败：' + (ex as Error).message)
  } finally {
    busy.value = false
  }
}

function workspaceLabel(name: string) {
  return name === LEGACY_DATABASE_NAME ? '原有数据（旧工作区）' : name
}

async function switchWorkspace(name: string) {
  if (name === db.name) return
  busy.value = true
  try {
    switchLocalWorkspace(name, db.name, WORKSPACE_DATABASE_KEY, (key, value) => localStorage.setItem(key, value), () => window.location.reload())
  } catch (ex) {
    err('切换工作区失败：' + (ex as Error).message)
  } finally {
    busy.value = false
  }
}

async function createBlankWorkspace() {
  try {
    const name = createWorkspaceName()
    const workspace = createWorkspaceDatabase(name)
    await workspace.open()
    await workspace.close()
    workspaces.value.push(name)
    localStorage.setItem(WORKSPACE_LIST_KEY, JSON.stringify(workspaces.value))
    currentWorkspace.value = name
    await switchWorkspace(name)
  } catch (ex) {
    err('创建空白工作区失败：' + (ex as Error).message)
  }
}

onMounted(() => {
  cur.value = app.settings.currentProjectId
})
</script>

<template>
  <!-- 见下：MigrationCard 于 script 引入 -->
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="系统设置" subtitle="组织 · 主题 · 数据备份恢复" />

    <!-- 基本信息 -->
    <GlassCard title="基本信息" class="mb-3">
      <dl class="grid gap-3 sm:grid-cols-2">
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <dt class="text-[11.5px] text-ink-3">当前组织</dt>
          <dd class="mt-1 text-[14px] font-medium text-ink-1">{{ app.settings.orgName }}</dd>
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <dt class="text-[11.5px] text-ink-3">界面主题</dt>
          <dd class="mt-1">
            <GlassBadge :label="effectiveTheme === 'dark' ? '深色 Dark' : '浅色 Light'" :tone="effectiveTheme === 'dark' ? 'idle' : 'accent'" />
          </dd>
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <dt class="text-[11.5px] text-ink-3">当前项目</dt>
          <dd class="mt-1 text-[14px] font-medium text-ink-1">{{ app.currentProject?.name ?? '未选择' }}</dd>
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <dt class="mb-1.5 text-[11.5px] text-ink-3">切换当前项目</dt>
          <GlassInput v-model="cur" :options="projOpts" />
        </div>
      </dl>
    </GlassCard>

    <MigrationCard />

    <GlassCard title="本地数据工作区" subtitle="仅管理此浏览器中的 IndexedDB 数据，不代表服务器工作区" class="mb-3">
      <p class="mb-2 text-[13px] text-ink-2">当前：{{ workspaceLabel(db.name) }}</p>
      <div class="flex flex-wrap items-end gap-2.5">
        <label class="min-w-0 flex-1 text-[12px] text-ink-3">
          切换本地工作区
          <select v-model="currentWorkspace" class="mt-1.5 w-full rounded-xl border border-glass-line bg-nv-1 px-3 py-2.5 text-[13px] text-ink-1">
            <option v-for="name in workspaces" :key="name" :value="name">{{ workspaceLabel(name) }}</option>
          </select>
        </label>
        <GlassButton variant="secondary" :loading="busy" :disabled="currentWorkspace === db.name" @click="switchWorkspace(currentWorkspace)">
          <span class="text-[13px]">切换本地数据</span>
        </GlassButton>
        <GlassButton variant="secondary" :loading="busy" @click="createBlankWorkspace">
          <span class="text-[13px]">新建本地数据区</span>
        </GlassButton>
      </div>
      <p class="mt-2 text-[12px] text-ink-4">切换只改变当前浏览器使用的本地数据库，不会上传、导出或删除数据。服务器工作区在连接后单独选择。</p>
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
          <p class="text-[11.5px] text-ink-3">操作人姓名</p>
          <div class="mt-1.5">
            <GlassInput v-model="operator" placeholder="导出备注 / 审计用" />
          </div>
        </div>
        <div class="rounded-[16px] bg-nv-1 p-3.5">
          <p class="text-[11.5px] text-ink-3">当前角色可访问模块</p>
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
    <GlassCard title="外观主题" subtitle="跟随系统配色 / 固定深色 / 固定浅色" class="mb-3">
      <div class="grid grid-cols-3 gap-2">
        <button
          v-for="o in themeOptions"
          :key="o.value"
          type="button"
          class="rounded-[14px] border px-3 py-2.5 text-[13px] transition-colors"
          :class="
            app.settings.theme === o.value
              ? 'border-accent/60 bg-accent/14 text-accent'
              : 'border-glass-line bg-nv-2 text-ink-2 hover:text-ink-1'
          "
          @click="app.setTheme(o.value)"
        >
          {{ o.label }}
        </button>
      </div>
      <p class="mt-3 text-[12px] text-ink-4">
        当前生效：<span class="text-ink-2">{{ effectiveTheme === 'dark' ? '深色' : '浅色' }}</span>
        <span class="text-ink-4">（{{ app.settings.theme === 'system' ? '跟随系统' : app.settings.theme === 'dark' ? '已固定深色' : '已固定浅色' }}）</span>
      </p>
    </GlassCard>

    <!-- 数据备份与恢复 -->
    <GlassCard title="数据备份与恢复" subtitle="全部数据保存在浏览器本机，可随时导出 / 导入" class="mb-3">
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

        <GlassButton variant="danger" block @click="resetOpen = true">
          <span class="text-[13px]">重置并重建演示数据</span>
        </GlassButton>
      </div>
    </GlassCard>

    <p class="px-1 text-center text-[12px] text-ink-4">本应用完全离线运行，所有数据保存在浏览器本地（IndexedDB）。</p>

    <!-- 重置二次确认 -->
    <GlassModal :open="resetOpen" title="确认重置？" subtitle="将清空全部数据并重新生成演示数据" @close="resetOpen = false">
      <p class="text-[13px] leading-relaxed text-ink-2">
        此操作会<strong class="text-risk">删除</strong>当前所有项目、人员、资料、照片等数据，并从演示种子重新生成。建议先导出 JSON 备份。
      </p>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="resetOpen = false">取消</GlassButton>
          <GlassButton variant="danger" block :loading="busy" @click="doReset">确认重置</GlassButton>
        </div>
      </template>
    </GlassModal>
  </div>
</template>
