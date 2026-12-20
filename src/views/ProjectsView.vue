<script setup lang="ts">
/** 项目管理：卡片 + 列表混合布局，桌面端右侧详情面板 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { projectService } from '@/services/projectService'
import { PROJECT_STATUS, type Option } from '@/constants'
import { fmtDate, money, moneyShort } from '@/utils'
import { isDemoId } from '@/utils/demoData'
import type { Project, ProjectStatus } from '@/models'
import { ArrowUpDown, Building2, FilePlus2, MapPin, Plus, Search, SlidersHorizontal, UserRound } from '@lucide/vue'
import { cmpText } from '@/utils/sort'

const app = useAppStore()
const { can } = usePermission()
const router = useRouter()
const { ok: toastOk } = useToast()
const { empName, empOf } = useLookups()

const keyword = ref('')
const status = ref<ProjectStatus | 'all'>('all')
const sortBy = ref<'progress' | 'amount' | 'endDate' | 'name'>('endDate')
const viewMode = ref<'card' | 'list'>('card')
const selectedId = ref<string>('')
// 三个范围要分清：活动项目 / 已归档（status=archived，数据在册）/ 回收站（已删除，可恢复）
const scope = ref<'active' | 'archived' | 'trash'>('active')
const trashed = ref<Project[]>([])
const archivedList = computed(() => app.projects.filter((p) => p.status === 'archived'))
/** 活动项目 = 未归档（不含回收站，回收站本来就不在 app.projects 里） */
const activeProjects = computed(() => app.projects.filter((p) => p.status !== 'archived'))

// 归档已由上方「活动项目 / 已归档 / 回收站」表达，状态筛选里再放一个「已归档」只会点出空列表
const STATUS_TABS = [
  { value: 'all', label: '全部' },
  ...PROJECT_STATUS.filter((s) => s.value !== 'archived').map((s) => ({ value: s.value, label: s.label })),
]

const matched = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  const base =
    scope.value === 'archived'
      ? archivedList.value
      : scope.value === 'trash'
        ? trashed.value
        : activeProjects.value
  let list = base.filter((p) => {
    const okStatus = status.value === 'all' || p.status === status.value
    const okKey =
      !k ||
      [p.name, p.customer, p.code, p.address, p.contractor].some((v) => (v ?? '').toLowerCase().includes(k))
    return okStatus && okKey
  })
  list = [...list].sort((a, b) => {
    if (sortBy.value === 'amount') return b.contractAmount - a.contractAmount
    if (sortBy.value === 'progress') return b.progress - a.progress
    if (sortBy.value === 'name') return cmpText(a.name, b.name)
    return cmpText(a.endDate, b.endDate)
  })
  return list
})

/* 演示项目默认收起：项目卡片是给甲方看的，混进 demo- 数据会把经营面貌看歪 */
const showDemo = ref(false)
const demoHidden = computed(() => matched.value.filter((p) => isDemoId(p.id)))
const filtered = computed(() => (showDemo.value ? matched.value : matched.value.filter((p) => !isDemoId(p.id))))

const onlyDemo = computed(() => !filtered.value.length && demoHidden.value.length > 0)

const selected = computed(
  () => matched.value.find((p) => p.id === selectedId.value) ?? filtered.value[0] ?? matched.value[0],
)
// 延期数只统计活动项目：切到已归档/回收站时不该跟着变
const delayed = computed(() => activeProjects.value.filter((p) => projectService.isDelayed(p)).length)

const statusOf = (p: Project) =>
  PROJECT_STATUS.find((s: Option<ProjectStatus>) => s.value === p.status) ?? PROJECT_STATUS[0]!

onMounted(() => {
  selectedId.value = app.settings.currentProjectId
  loadTrash()
})

async function loadTrash() {
  trashed.value = await projectService.listArchived()
}

async function restoreProject(p: Project) {
  await projectService.restoreProject(p.id)
  toastOk('已恢复项目', '已放回「活动项目」')
  await app.reloadProjects()
  await loadTrash()
  // 恢复后停在回收站只会看到空页，直接切回活动项目
  scope.value = 'active'
}

async function unarchive(p: Project) {
  await projectService.unarchiveProject(p.id)
  toastOk('已取消归档', '项目已回到「活动项目」')
  await app.reloadProjects()
  scope.value = 'active'
}

function openProject(p: Project) {
  selectedId.value = p.id
  if (window.innerWidth < 1024) router.push(`/projects/${p.id}`)
}

/* ---------- 从模板新建 ---------- */
import { templateService } from '@/services/templateService'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import type { ProjectTemplate } from '@/models'
const tplSheetOpen = ref(false)
const templates = ref<ProjectTemplate[]>([])

async function loadTemplates() {
  await templateService.ensureBuiltins()
  templates.value = await templateService.list()
}
onMounted(loadTemplates)

function useTemplate(t: ProjectTemplate) {
  tplSheetOpen.value = false
  router.push({ path: '/projects/new', query: { template: t.id } })
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader
      title="项目管理"
      :subtitle="`共 ${activeProjects.length} 个活动项目 · ${delayed} 个延期${archivedList.length ? ` · ${archivedList.length} 个已归档` : ''}`"
    >
      <template #actions>
        <GlassButton size="sm" variant="secondary" @click="tplSheetOpen = true">
          <FilePlus2 class="h-4 w-4" :stroke-width="2.4" />从模板新建
        </GlassButton>
        <GlassButton variant="primary" size="sm" @click="router.push('/projects/new')">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新建项目
        </GlassButton>
      </template>
    </PageHeader>

    <div class="mb-3 flex items-center gap-2">
      <GlassSegmented
        v-model="scope"
        :options="[
          { value: 'active', label: '活动项目' },
          { value: 'archived', label: `已归档 (${archivedList.length})` },
          { value: 'trash', label: `回收站 (${trashed.length})` },
        ]"
        size="sm"
      />
    </div>

    <!-- 筛选工具条 -->
    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="w-full sm:min-w-[200px] sm:flex-1">
          <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索项目名称 / 客户 / 编号">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassInput v-model="status" :options="STATUS_TABS" size="sm" class="w-full sm:hidden" />
        <div class="hidden sm:block">
          <GlassSegmented v-model="status" :options="STATUS_TABS" size="sm" />
        </div>
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <div class="min-w-0 flex-1 sm:flex-none">
            <GlassInput
              v-model="sortBy"
              size="sm"
              :options="[
                { value: 'endDate', label: '按工期' },
                { value: 'amount', label: '按金额' },
                { value: 'progress', label: '按进度' },
                { value: 'name', label: '按名称' },
              ]"
            >
              <template #icon><ArrowUpDown class="h-4 w-4" /></template>
            </GlassInput>
          </div>
          <GlassSegmented
            v-model="viewMode"
            :options="[
              { value: 'card', label: '卡片' },
              { value: 'list', label: '列表' },
            ]"
            size="sm"
            :scrollable="false"
          />
        </div>
      </div>
    </GlassCard>

    <div
      v-if="scope === 'active' && demoHidden.length && filtered.length"
      class="mb-2.5 flex flex-wrap items-center gap-2 rounded-[14px] border border-warn/25 bg-warn/[0.07] px-3 py-2 text-[12px] text-ink-2"
    >
      <span>已收起 {{ demoHidden.length }} 个演示项目（demo- 前缀），不计入卡片与经营统计。</span>
      <button type="button" class="ml-auto -my-1.5 py-1.5 font-medium text-accent" @click="showDemo = !showDemo">
        {{ showDemo ? '收起演示数据' : '显示演示数据' }}
      </button>
    </div>

    <div class="grid gap-3 xl:grid-cols-[1fr_380px]">
      <!-- 列表 / 卡片区 -->
      <div>
        <GlassEmpty
          v-if="onlyDemo"
          text="这里只有演示项目，已默认收起"
          hint="演示数据不参与经营统计；需要核对时再临时显示。"
        >
          <GlassButton size="sm" variant="secondary" class="mt-1" @click="showDemo = true">显示演示数据</GlassButton>
        </GlassEmpty>
        <GlassEmpty v-else-if="!filtered.length" text="没有匹配的项目" hint="试试调整筛选条件或清空搜索" />

        <!-- 卡片视图 -->
        <div v-else-if="viewMode === 'card'" class="m-stagger grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          <GlassCard
            v-for="(p, pi) in filtered"
            :key="p.id"
            :style="{ '--i': Math.min(pi, 8) }"
            hover
            press
            padding="md"
            class="cursor-pointer"
            :class="selected?.id === p.id ? 'ring-1 ring-accent/60' : ''"
            @click="openProject(p)"
          >
            <div class="flex items-start justify-between gap-2">
              <GlassBadge :label="statusOf(p).label" :tone="statusOf(p).tone" />
              <span
                v-if="projectService.isDelayed(p)"
                class="rounded-full bg-risk/18 px-2 py-0.5 text-[12px] font-medium text-risk"
                >延期</span
              >
              <GlassButton
                v-if="scope === 'trash' && can('project.restore')"
                size="xs"
                tone="ok"
                @click.stop="restoreProject(p)"
                >恢复</GlassButton
              >
              <GlassButton
                v-else-if="scope === 'archived' && can('project.archive')"
                size="xs"
                tone="ok"
                @click.stop="unarchive(p)"
                >取消归档</GlassButton
              >
            </div>
            <h3 class="t-display mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug text-ink-1">
              {{ p.name }}
            </h3>
            <!-- 客户/地址允许缺席：没填就不占一行，不留图标+空白的空壳 -->
            <p v-if="p.customer" class="mt-1 flex items-center gap-1.5 truncate text-[12px] text-ink-3">
              <Building2 class="h-3.5 w-3.5 shrink-0" />{{ p.customer }}
            </p>
            <p v-if="p.address" class="mt-1 flex items-center gap-1.5 truncate text-[12px] text-ink-3">
              <MapPin class="h-3.5 w-3.5 shrink-0" />{{ p.address }}
            </p>

            <div class="mt-3.5">
              <GlassProgress :value="p.progress" show-value size="md" />
            </div>

            <div class="hairline-t mt-3.5 flex items-center justify-between pt-3">
              <div class="flex items-center gap-1.5">
                <GlassAvatar :name="empName(p.ownerId)" :hue="empOf(p.ownerId)?.avatarHue ?? 210" :size="22" :ring="false" />
                <span class="text-[12px] text-ink-2">{{ empName(p.ownerId) }}</span>
              </div>
              <span class="t-num text-[13px] font-medium text-ink-1">{{ money(p.contractAmount, true) }}</span>
            </div>
          </GlassCard>
        </div>

        <!-- 列表视图 -->
        <GlassCard v-else padding="none" radius="xl">
          <div class="scroll-thin overflow-x-auto">
            <table class="w-full min-w-[720px] border-collapse text-[13px]">
              <thead>
                <tr class="bg-nv-1">
                  <th class="px-4 py-3 text-left text-[12px] font-medium text-ink-3">项目</th>
                  <th class="px-4 py-3 text-left text-[12px] font-medium text-ink-3">客户单位</th>
                  <th class="px-4 py-3 text-left text-[12px] font-medium text-ink-3">负责人</th>
                  <th class="px-4 py-3 text-left text-[12px] font-medium text-ink-3">状态</th>
                  <th class="px-4 py-3 text-left text-[12px] font-medium text-ink-3">进度</th>
                  <th class="px-4 py-3 text-right text-[12px] font-medium text-ink-3">合同金额</th>
                  <th v-if="scope !== 'active'" class="px-4 py-3 text-right text-[12px] font-medium text-ink-3">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="p in filtered"
                  :key="p.id"
                  class="hairline-t cursor-pointer transition-colors"
                  :class="selected?.id === p.id ? 'bg-nv-4' : 'hover:bg-nv-2'"
                  @click="openProject(p)"
                >
                  <td class="px-4 py-3">
                    <p class="font-medium text-ink-1">{{ p.name }}</p>
                    <p class="t-num text-[12px] text-ink-4">{{ p.code }} · {{ fmtDate(p.startDate) }} 起</p>
                  </td>
                  <td class="px-4 py-3 text-ink-2">{{ p.customer }}</td>
                  <td class="px-4 py-3 text-ink-2">{{ empName(p.ownerId) }}</td>
                  <td class="px-4 py-3"><GlassBadge :label="statusOf(p).label" :tone="statusOf(p).tone" size="xs" /></td>
                  <td class="w-[130px] px-4 py-3"><GlassProgress :value="p.progress" size="thin" /></td>
                  <td class="t-num px-4 py-3 text-right font-medium text-ink-1">{{ moneyShort(p.contractAmount) }}</td>
                  <td v-if="scope !== 'active'" class="px-4 py-3 text-right">
                    <GlassButton
                      v-if="scope === 'trash' && can('project.restore')"
                      size="xs"
                      tone="ok"
                      @click.stop="restoreProject(p)"
                      >恢复</GlassButton
                    >
                    <GlassButton
                      v-else-if="scope === 'archived' && can('project.archive')"
                      size="xs"
                      tone="ok"
                      @click.stop="unarchive(p)"
                      >取消归档</GlassButton
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </GlassCard>
      </div>

      <!-- 右侧详情面板（桌面） -->
      <div class="hidden xl:block">
        <GlassCard v-if="selected" padding="lg" class="sticky top-1">
          <div class="flex items-start justify-between gap-3">
            <GlassBadge :label="statusOf(selected).label" :tone="statusOf(selected).tone" />
            <button
              type="button"
              class="focus-ring rounded-full bg-nv-4 px-3 py-1 text-[12px] text-ink-2 transition-colors hover:bg-nv-5"
              @click="router.push(`/projects/${selected.id}`)"
            >
              打开详情
            </button>
          </div>

          <h3 class="t-display mt-3 text-[18px] font-semibold leading-snug text-ink-1">{{ selected.name }}</h3>
          <p class="mt-1 text-[12px] text-ink-3">{{ selected.description }}</p>

          <div class="mt-4">
            <GlassProgress :value="selected.progress" size="lg" show-value :label="'总体进度'" />
          </div>

          <dl class="mt-4 space-y-2.5 text-[12px]">
            <div class="flex justify-between gap-3">
              <dt class="flex items-center gap-1.5 text-ink-3"><Building2 class="h-3.5 w-3.5" />建设单位</dt>
              <dd class="truncate text-ink-1">{{ selected.customer }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-ink-3">施工单位</dt>
              <dd class="truncate text-ink-1">{{ selected.contractor }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="flex items-center gap-1.5 text-ink-3"><UserRound class="h-3.5 w-3.5" />负责人</dt>
              <dd class="text-ink-1">{{ empName(selected.ownerId) }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="flex items-center gap-1.5 text-ink-3"><MapPin class="h-3.5 w-3.5" />项目地址</dt>
              <dd class="truncate text-ink-1">{{ selected.address }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-ink-3">项目周期</dt>
              <dd class="t-num text-ink-1">{{ fmtDate(selected.startDate) }} → {{ fmtDate(selected.endDate) }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-ink-3">合同金额</dt>
              <dd class="t-num font-medium text-ink-1">{{ money(selected.contractAmount) }}</dd>
            </div>
          </dl>

          <div class="hairline-t mt-4 pt-4">
            <p class="mb-2.5 flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
              <SlidersHorizontal class="h-3.5 w-3.5" />阶段进度
            </p>
            <div class="space-y-2.5">
              <GlassProgress v-for="ph in selected.phases" :key="ph.id" :value="ph.progress" :label="ph.name" show-value size="thin" />
            </div>
          </div>
        </GlassCard>
        <GlassCard v-else><GlassEmpty compact text="选择一个项目查看详情" /></GlassCard>
      </div>
    </div>

    <!-- 从模板新建 -->
    <GlassSheet :open="tplSheetOpen" title="选择项目模板" subtitle="按弱电行业预设阶段/任务/BOM，一键建项目" size="auto" @close="tplSheetOpen = false">
      <div v-if="templates.length === 0" class="py-6 text-center text-ink-3">暂无模板</div>
      <div v-else class="grid gap-2.5 sm:grid-cols-2">
        <button
          v-for="t in templates"
          :key="t.id"
          type="button"
          class="rounded-2xl border border-glass-line bg-nv-1/60 p-4 text-left transition hover:border-accent/40 hover:bg-nv-1"
          @click="useTemplate(t)"
        >
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-[14px] font-semibold text-ink-1">{{ t.name }}</h4>
            <span class="rounded-full bg-accent/10 px-2 py-0.5 text-[12px] text-accent">{{ t.builtin ? '内置' : '自定义' }}</span>
          </div>
          <p class="mt-1.5 line-clamp-2 text-[12px] text-ink-3">{{ t.description }}</p>
          <div class="mt-3 flex items-center gap-2 text-[12px] text-ink-3">
            <span>{{ t.phases.length }} 阶段</span>
            <span class="text-hairline">·</span>
            <span>{{ t.tasks.length }} 任务</span>
            <span class="text-hairline">·</span>
            <span>{{ t.bom.length }} 物料</span>
          </div>
          <div class="mt-2 flex flex-wrap gap-1">
            <span v-for="tag in t.tags" :key="tag" class="rounded-md bg-nv-2/60 px-1.5 py-0.5 text-[12px] text-ink-3">{{ tag }}</span>
          </div>
        </button>
      </div>
    </GlassSheet>
  </div>
</template>
