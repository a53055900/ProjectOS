<script setup lang="ts">
/**
 * 账号与权限（覆盖层 → Vue 组件）
 * 六类角色模板 + 逐人角色 + 项目范围，全部走服务端 /api/v1/access/*。
 * 只有 admin 能改；改角色会重新下发 view/edit 模块清单，改范围会写 access_scopes。
 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { useToast } from '@/composables/useToast'
import { accessService, type AccessAccount, type AccessProject, type IssuedCode, type RoleTemplate } from '@/services/accessService'
import { getStoredServerSession } from '@/data/serverSession'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { ok, err } = useToast()

const loading = ref(false)
const saving = ref('')
const employees = ref<AccessAccount[]>([])
const projects = ref<AccessProject[]>([])
const roles = ref<RoleTemplate[]>([])
const expanded = ref('')
const issued = ref<IssuedCode[]>([])
const issuing = ref('')

const pendingCount = computed(() => employees.value.filter((a) => !a.account?.hasPassword).length)

async function issue(employeeId?: string) {
  issuing.value = employeeId || 'all'
  try {
    const r = await accessService.issueActivation(employeeId)
    const list = r.accounts ?? []
    issued.value = list
    if (!list.length) ok(r.note || '没有需要发码的员工')
    else ok(`已生成 ${list.length} 个激活码，把码发给本人即可登录`)
    await load()
  } catch (e) {
    err('生成激活码失败：' + (e as Error).message)
  } finally {
    issuing.value = ''
  }
}

async function copyCodes() {
  const text = issued.value.map((c) => `${c.name}\t${c.username}\t${c.code}`).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    ok('激活码已复制，可直接粘贴到微信/群公告')
  } catch {
    err('浏览器不允许复制，请手动选中复制')
  }
}

function exportCodes() {
  const rows = [['姓名', '登录账号', '激活码', '有效期(小时)'], ...issued.value.map((c) => [c.name, c.username, c.code, String(c.validHours)])]
  const csv = '\ufeff' + rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `激活码清单-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  ok('清单已导出为 CSV（Excel 可直接打开）')
}

const roleOptions = computed(() => roles.value.map((r) => ({ value: r.key, label: r.label })))

/** 用 view/edit 清单反推当前角色；匹配不到就显示「自定义」 */
function roleOf(a: AccessAccount): string {
  if (!a.permissions) return ''
  const key = (arr: string[]) => [...arr].sort().join(',')
  const hit = roles.value.find((r) => key(r.view) === key(a.permissions!.view) && key(r.edit) === key(a.permissions!.edit))
  return hit?.key ?? 'custom'
}

function scopeText(a: AccessAccount): string {
  if (!a.scope || a.scope.mode === 'all' || !a.scope.projectIds.length) return '全部项目'
  return a.scope.projectIds.map((id) => projects.value.find((p) => p.id === id)?.name ?? id).join('、')
}

async function load() {
  loading.value = true
  try {
    const [r, acc] = await Promise.all([accessService.roles(), accessService.accounts()])
    roles.value = Array.isArray(r) ? r : []
    employees.value = acc.employees ?? []
    projects.value = acc.projects ?? []
  } catch (e) {
    err('权限数据加载失败：' + (e as Error).message)
  } finally {
    loading.value = false
  }
}
/* 只有管理员能看账号数据：员工端挂载时不请求 /access/*，避免一进来就弹「无权查看」 */
function canSeeAccess(): boolean {
  return getStoredServerSession()?.role !== 'worker'
}
onMounted(() => { if (canSeeAccess()) void load() })
watch(() => props.open, (v) => { if (v && canSeeAccess()) void load() })

async function changeRole(a: AccessAccount, role: string) {
  if (!role || role === 'custom') return
  saving.value = a.employeeId
  try {
    await accessService.applyRole(a.employeeId, role)
    ok(`${a.name} 已设为「${roles.value.find((r) => r.key === role)?.label ?? role}」`)
    await load()
  } catch (e) {
    err('设置失败：' + (e as Error).message)
  } finally {
    saving.value = ''
  }
}

async function saveScope(a: AccessAccount, mode: 'all' | 'projects', projectIds: string[]) {
  saving.value = a.employeeId
  try {
    await accessService.setScope(a.employeeId, mode, mode === 'projects' ? projectIds : [])
    ok(`${a.name} 的项目范围：${mode === 'projects' ? projectIds.length + ' 个项目' : '全部项目'}`)
    await load()
  } catch (e) {
    err('设置失败：' + (e as Error).message)
  } finally {
    saving.value = ''
  }
}

const draftScope = ref<Record<string, string[]>>({})

function toggleProject(employeeId: string, projectId: string) {
  const list = draftScope.value[employeeId] ?? []
  draftScope.value[employeeId] = list.includes(projectId) ? list.filter((x) => x !== projectId) : [...list, projectId]
}

function openScope(a: AccessAccount) {
  expanded.value = expanded.value === a.employeeId ? '' : a.employeeId
  draftScope.value[a.employeeId] = a.scope?.mode === 'projects' ? [...a.scope.projectIds] : []
}
</script>

<template>
  <GlassModal :open="open" title="账号与权限" subtitle="角色决定能看/能改哪些模块，项目范围决定能看哪些项目" width="660px" @close="emit('close')">
    <div v-if="loading" class="py-8 text-center text-[12.5px] text-ink-4">读取中…</div>

    <template v-else>
      <div class="mb-3 flex flex-wrap gap-1.5">
        <GlassBadge v-for="r in roles" :key="r.key" :label="r.label" size="xs" :dot="false" />
      </div>

      <div class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-glass-line-2/60 bg-nv-2/50 px-3 py-2">
        <div class="text-[12px] text-ink-3">
          待开通账号 <span class="font-semibold text-ink-1">{{ pendingCount }}</span> 人
          <span class="ml-1 text-ink-4">· 激活码 72 小时有效，首次登录会被要求设置自己的密码</span>
        </div>
        <GlassButton variant="primary" size="sm" :loading="issuing === 'all'" :disabled="!pendingCount" @click="issue()">
          一键生成激活码
        </GlassButton>
      </div>

      <div v-if="issued.length" class="mb-3 rounded-[14px] border border-accent/30 bg-accent/5 px-3 py-2.5">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <div class="text-[12.5px] font-medium text-ink-1">激活码清单（{{ issued.length }} 条，离开本页即不再显示）</div>
          <div class="flex gap-1.5">
            <GlassButton variant="ghost" size="sm" @click="copyCodes">复制</GlassButton>
            <GlassButton variant="ghost" size="sm" @click="exportCodes">导出 CSV</GlassButton>
            <GlassButton variant="ghost" size="sm" @click="issued = []">收起</GlassButton>
          </div>
        </div>
        <div class="space-y-1">
          <div v-for="c in issued" :key="c.employeeId" class="flex items-center justify-between gap-2 rounded-[10px] bg-nv-3/70 px-2 py-1 text-[12px]">
            <span class="text-ink-2">{{ c.name }}<span class="ml-1 text-ink-4">{{ c.username }}</span></span>
            <code class="rounded bg-nv-2 px-1.5 py-0.5 text-[12.5px] font-semibold tracking-wide text-accent">{{ c.code }}</code>
          </div>
        </div>
      </div>

      <div class="space-y-2">
        <div v-for="a in employees" :key="a.employeeId" class="rounded-[14px] bg-nv-2/60 px-3 py-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-[13px] font-medium text-ink-1">
                {{ a.name }}
                <span
                  v-if="a.account?.username && a.account.username !== a.name"
                  class="ml-1 text-[11.5px] text-ink-4"
                >{{ a.account.username }}</span>
                <span v-else-if="!a.account" class="ml-1 text-[11.5px] text-ink-4">未开通账号</span>
                <GlassBadge v-if="a.account && !a.account.hasPassword" label="待激活" size="xs" tone="warn" class="ml-1" />
              </div>
              <div class="mt-0.5 text-[11.5px] text-ink-4">
                {{ a.department || '未分组' }} · 项目范围：{{ scopeText(a) }}
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <select
                class="rounded-[10px] border border-glass-line-2 bg-nv-3 px-2 py-1.5 text-[12.5px] text-ink-1"
                :value="roleOf(a)"
                :disabled="!a.account || saving === a.employeeId"
                @change="changeRole(a, ($event.target as HTMLSelectElement).value)"
              >
                <option v-if="!a.account" value="">未开通账号</option>
                <option v-else-if="roleOf(a) === 'custom'" value="custom">自定义权限</option>
                <option v-for="r in roleOptions" :key="r.value" :value="r.value">{{ r.label }}</option>
              </select>
              <GlassButton variant="ghost" size="sm" @click="openScope(a)">范围</GlassButton>
              <GlassButton
                variant="ghost"
                size="sm"
                :loading="issuing === a.employeeId"
                @click="issue(a.employeeId)"
              >
                {{ a.account?.hasPassword ? '重置激活码' : '发激活码' }}
              </GlassButton>
            </div>
          </div>

          <div v-if="expanded === a.employeeId" class="mt-2 rounded-[12px] border border-glass-line-2/60 p-2.5">
            <div class="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
              <span>限定项目：</span>
              <button
                v-for="p in projects"
                :key="p.id"
                class="rounded-[10px] px-2 py-1 text-[11.5px]"
                :class="(draftScope[a.employeeId] ?? []).includes(p.id) ? 'bg-accent/15 text-accent' : 'bg-nv-3 text-ink-3'"
                @click="toggleProject(a.employeeId, p.id)"
              >
                {{ p.name }}
              </button>
            </div>
            <div class="flex gap-1.5">
              <GlassButton variant="ghost" size="sm" :loading="saving === a.employeeId" @click="saveScope(a, 'all', [])">放开全部项目</GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                :loading="saving === a.employeeId"
                :disabled="!(draftScope[a.employeeId] ?? []).length"
                @click="saveScope(a, 'projects', draftScope[a.employeeId] ?? [])"
              >
                只给选中的项目
              </GlassButton>
            </div>
          </div>
        </div>
      </div>

      <p class="mt-3 text-[11.5px] text-ink-4">
        改角色立即生效（对方下次刷新页面即可）；「待激活」表示该账号还没设密码，需把激活码发给本人。
      </p>
    </template>

    <template #footer>
      <GlassButton variant="ghost" @click="emit('close')">关闭</GlassButton>
    </template>
  </GlassModal>
</template>