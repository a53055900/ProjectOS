<script setup lang="ts">
/** 项目详情：以项目为中心的数据闭环总入口 */
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { projectService } from '@/services/projectService'
import { useToast } from '@/composables/useToast'
import { confirmAction } from '@/composables/useConfirm'
import { useShortcuts } from '@/composables/useShortcuts'
import { PROJECT_STATUS, type Option } from '@/constants'
import { clamp, fmtDate, money } from '@/utils'
import type { Project, ProjectStatus } from '@/models'
import { ArrowLeft, Building2, CalendarClock, MapPin, UserRound } from '@lucide/vue'

import DocBrand from '@/components/print/DocBrand.vue'
import TabOverview from './project/TabOverview.vue'
import TabProgress from './project/TabProgress.vue'
import TabTasks from './project/TabTasks.vue'
import TabMembers from './project/TabMembers.vue'
/* 报表页带 xlsx（约 500KB）：改成异步组件，只有切到「报表」页签时才下载 */
const TabReports = defineAsyncComponent(() => import('./project/TabReports.vue'))
import TabMaterials from './project/TabMaterials.vue'
import TabTools from './project/TabTools.vue'
import TabIssues from './project/TabIssues.vue'
import TabChanges from './project/TabChanges.vue'
import TabPhotos from './project/TabPhotos.vue'
import TabAcceptance from './project/TabAcceptance.vue'
import TabAfterSale from './project/TabAfterSale.vue'
/* v2 新增：合并页签 */
import TabCostMaterial from './project/TabCostMaterial.vue'
import TabProjectStock from './project/TabProjectStock.vue'
import TabAssetDocs from './project/TabAssetDocs.vue'
import TabDashboard from './project/TabDashboard.vue'
import TabContract from './project/TabContract.vue'
import TabPurchase from './project/TabPurchase.vue'
import TabWorkRecord from './project/TabWorkRecord.vue'
import TabWorkQty from './project/TabWorkQty.vue'
import TabRisk from './project/TabRisk.vue'
import TabSurvey from './project/TabSurvey.vue'
import TabDelay from './project/TabDelay.vue'
import ErrorBoundary from '@/components/common/ErrorBoundary.vue'
import { usePermission } from '@/composables/usePermission'

const route = useRoute()
const router = useRouter()
const { can } = usePermission()
const app = useAppStore()
const { empName, empOf } = useLookups()
const toast = useToast()

const projectId = computed(() => String(route.params.id ?? ''))
const project = ref<Project | undefined>()
const summary = ref<Awaited<ReturnType<typeof projectService.summarize>> | null>(null)
const loading = ref(true)

const TABS = [
  { value: 'dashboard', label: '驾驶舱', comp: TabDashboard },
  { value: 'overview', label: '概况', comp: TabOverview },
  { value: 'survey', label: '勘察', comp: TabSurvey },
  { value: 'delay', label: '延期', comp: TabDelay },
  { value: 'progress', label: '进度', comp: TabProgress },
  { value: 'task', label: '任务', comp: TabTasks },
  { value: 'member', label: '人员', comp: TabMembers },
  { value: 'report', label: '报表', comp: TabReports },
  { value: 'stock', label: '项目仓', comp: TabProjectStock },
  { value: 'material', label: '材料', comp: TabMaterials },
  { value: 'tool', label: '工具', comp: TabTools },
  { value: 'issue', label: '问题', comp: TabIssues },
  { value: 'change', label: '变更', comp: TabChanges },
  { value: 'photo', label: '照片', comp: TabPhotos },
  { value: 'acceptance', label: '验收', comp: TabAcceptance },
  { value: 'aftersale', label: '售后', comp: TabAfterSale },
  { value: 'cost-material', label: '成本与物料', comp: TabCostMaterial },
  { value: 'asset-docs', label: '资产与资料', comp: TabAssetDocs },
  { value: 'contract', label: '合同', comp: TabContract },
  { value: 'purchase', label: '采购', comp: TabPurchase },
  { value: 'workqty', label: '施工量', comp: TabWorkQty },
  { value: 'workrecord', label: '施工记录', comp: TabWorkRecord },
  { value: 'risk', label: '风险', comp: TabRisk },
]

/** 主操作 Tab（顶部分段控件展示），其余进「更多」下拉 */
const PRIMARY_TABS = TABS.filter((t) => ['dashboard', 'overview', 'survey', 'task', 'report', 'cost-material', 'stock', 'progress'].includes(t.value))
const MORE_TABS = TABS.filter((t) => !PRIMARY_TABS.includes(t))
const moreOpen = ref(false)

const tab = computed({
  get: () => (route.query.tab as string) ?? 'dashboard',
  set: (v: string) => router.replace({ query: { ...route.query, tab: v } }),
})

const currentComp = computed(() => TABS.find((t) => t.value === tab.value)?.comp ?? TabOverview)
function isTab(value: string): boolean { return TABS.some((t) => t.value === value) }
watch(() => route.query.tab, (value) => {
  const next = typeof value === 'string' ? value : ''
  if (next && !isTab(next)) tab.value = 'dashboard'
}, { immediate: true })

useShortcuts({
  onSelectTab: (index) => {
    if (index < 0 || index >= TABS.length) return
    tab.value = TABS[index]!.value
  },
})

const statusOpt = computed(
  () => PROJECT_STATUS.find((s: Option<ProjectStatus>) => s.value === project.value?.status) ?? PROJECT_STATUS[0]!,
)
const remain = computed(() => (project.value ? projectService.remainDays(project.value) : null))

async function load() {
  loading.value = true
  const [p, s] = await Promise.all([projectService.get(projectId.value), projectService.summarize(projectId.value)])
  project.value = p
  summary.value = s
  if (p) void app.setCurrentProject(p.id)
  loading.value = false
}

async function recalcNow() {
  await projectService.recalc(projectId.value)
  await load()
  toast.ok('进度已重算')
}

async function archiveProject() {
  if (!project.value) return
  const go = await confirmAction({
    title: `归档「${project.value.name}」`,
    message: '归档后数据保留可查，但不再计入活动项目与经营统计；之后可随时取消归档。',
    items: ['项目仓必须清零（余料先退回大库）才能归档', '归档后项目内的写操作会被拒绝'],
    confirmText: '归档',
  })
  if (!go) return
  try {
    await projectService.archiveProject(project.value.id)
    toast.ok('项目已归档', '可在「项目管理 › 已归档」里取消归档')
    await app.reloadProjects()
    await load()
  } catch (e) {
    // 项目仓还有余料时不允许归档：把原因和去处理的地方直接告诉用户
    toast.warn(e instanceof Error ? e.message : '归档失败')
  }
}

async function unarchiveProject() {
  if (!project.value) return
  try {
    await projectService.unarchiveProject(project.value.id)
    toast.ok('已取消归档', '项目回到「在建」，状态可在编辑里调整')
    await app.reloadProjects()
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '取消失败')
  }
}

/** 彻底从列表移走（软删，可在回收站恢复）：和归档分开，避免「归档=删除」的混淆 */
async function moveToTrash() {
  if (!project.value) return
  const go = await confirmAction({
    title: `移到回收站：${project.value.name}`,
    message: '项目会从列表里消失，可在「项目管理 › 回收站」恢复。',
    items: ['关联任务、合同、成本、单据会一起隐去，恢复时一并回来', '回收站里的项目不计入任何统计'],
    tone: 'danger',
    confirmText: '移到回收站',
  })
  if (!go) return
  try {
    await projectService.removeProject(project.value.id)
    toast.ok('已移到回收站')
    await app.reloadProjects()
    router.push('/projects')
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '删除失败')
  }
}

onMounted(load)
watch(projectId, load)
</script>

<template>
  <div class="page-surface anim-in">
    <div v-if="loading" class="space-y-3">
      <GlassCard padding="lg"><GlassSkeleton :lines="4" /></GlassCard>
      <GlassCard><GlassSkeleton :lines="6" /></GlassCard>
    </div>

    <template v-else-if="project">
      <!-- 归档项目要一眼看出来：能查、能改，但不计入活动统计 -->
      <GlassCard v-if="project.status === 'archived'" padding="sm" class="mb-3">
        <div class="flex flex-wrap items-center gap-2">
          <GlassBadge label="已归档" tone="indigo" />
          <p class="min-w-0 flex-1 text-[12px] text-ink-2">
            此项目已归档，不计入活动项目与经营统计；数据、单据、照片都保留，可随时取消归档恢复使用。
          </p>
          <GlassButton size="sm" tone="ok" @click="unarchiveProject">取消归档</GlassButton>
        </div>
      </GlassCard>

      <!-- 打印/PDF 纸面抬头：屏幕上隐形，只出现在纸面上，保证任何单据都以公司 logo 开头 -->
      <div class="print-only mb-2">
        <DocBrand :subtitle="`${project.code} · ${project.name}`" />
      </div>

      <!-- 返回 -->
      <button
        type="button"
        class="focus-ring print-hidden mb-3 inline-flex items-center gap-1.5 text-[12px] text-ink-3 transition-colors hover:text-ink-1"
        @click="router.push('/projects')"
      >
        <ArrowLeft class="h-4 w-4" />项目管理
      </button>

      <!-- 项目头图卡 -->
      <GlassCard padding="lg" glow="accent" class="mb-3">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <GlassBadge :label="statusOpt.label" :tone="statusOpt.tone" />
              <span class="t-num text-[12px] text-ink-3">{{ project.code }}</span>
              <span
                v-if="projectService.isDelayed(project)"
                class="rounded-full bg-risk/18 px-2 py-0.5 text-[12px] font-medium text-risk"
                >已延期</span
              >
            </div>
            <h1 class="t-display mt-2 text-[22px] font-semibold leading-tight text-ink-1 sm:text-[24px]">
              {{ project.name }}
            </h1>
            <!-- 缺字段不渲染空图标行：老数据/导入数据未必带客户、地址、工期 -->
            <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-3">
              <span v-if="project.customer" class="inline-flex items-center gap-1.5"><Building2 class="h-3.5 w-3.5" />{{ project.customer }}</span>
              <span v-if="project.address" class="inline-flex items-center gap-1.5"><MapPin class="h-3.5 w-3.5" />{{ project.address }}</span>
              <span v-if="project.startDate || project.endDate" class="inline-flex items-center gap-1.5">
                <CalendarClock class="h-3.5 w-3.5" />{{ fmtDate(project.startDate) }}<template v-if="project.endDate"> → {{ fmtDate(project.endDate) }}</template>
              </span>
              <span v-if="empName(project.ownerId)" class="inline-flex items-center gap-1.5">
                <UserRound class="h-3.5 w-3.5" />{{ empName(project.ownerId) }}
              </span>
            </div>
          </div>

          <div class="w-full sm:w-[240px]">
            <div class="mb-2 flex items-end justify-between">
              <span class="text-[12px] text-ink-3">总体进度</span>
              <span class="t-num t-display text-[24px] font-semibold leading-none text-ink-1">
                {{ Math.round(clamp(project.progress ?? 0)) }}%
              </span>
            </div>
            <GlassProgress :value="project.progress" size="lg" />
            <div class="mt-2 flex items-center justify-between text-[12px]">
              <span :class="(remain ?? 0) < 0 ? 'text-risk' : 'text-ink-3'">
                {{ remain === null ? '' : remain < 0 ? `超期 ${Math.abs(remain)} 天` : `剩余 ${remain} 天` }}
              </span>
              <span class="t-num text-ink-3">合同 {{ money(project.contractAmount, true) }}</span>
            </div>
          </div>
        </div>

        <!-- 关键指标条 -->
        <div class="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div v-for="k in [
            { label: '任务', value: `${summary?.taskDone ?? 0}/${summary?.taskCount ?? 0}` },
            { label: '人员', value: summary?.memberCount ?? 0 },
            { label: '设备', value: summary?.deviceCount ?? 0 },
            { label: '材料', value: summary?.materialCount ?? 0 },
            { label: '累计工时', value: `${Math.round(summary?.hours ?? 0)}h` },
            { label: '待处理问题', value: summary?.issueOpen ?? 0 },
          ]" :key="k.label" class="rounded-[16px] bg-nv-1 px-3 py-2.5">
            <p class="text-[12px] text-ink-3">{{ k.label }}</p>
            <p class="t-num mt-0.5 text-[16px] font-semibold text-ink-1">{{ k.value }}</p>
          </div>
        </div>

        <div class="mt-4 space-y-2.5">
          <div class="flex items-start gap-2.5">
            <GlassAvatar
              :name="empName(project.ownerId)"
              :hue="empOf(project.ownerId)?.avatarHue ?? 210"
              :size="28"
              class="mt-0.5 shrink-0"
            />
            <!-- 负责人与锁定说明：允许整段换行，不再被右侧按钮挤成一字一列 -->
            <p class="min-w-0 flex-1 text-[12px] leading-5 text-ink-2">
              {{ empName(project.ownerId) }} · 项目负责人
              <span v-if="project.progressMode === 'manual'" class="text-[12px] text-warn">
                进度已人工锁定（自动值 {{ project.autoProgress ?? 0 }}%）
              </span>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 sm:justify-end">
            <GlassButton size="sm" variant="ghost" @click="recalcNow">重算进度</GlassButton>
            <GlassButton size="sm" variant="secondary" @click="router.push(`/projects/${project.id}/edit`)">
              编辑项目
            </GlassButton>
            <GlassButton
              v-if="project.status === 'archived' && can('project.archive')"
              size="sm"
              tone="ok"
              @click="unarchiveProject"
            >
              取消归档
            </GlassButton>
            <template v-else-if="project.status !== 'archived'">
              <GlassButton v-if="can('project.archive')" size="sm" variant="ghost" @click="archiveProject">归档</GlassButton>
              <GlassButton v-if="can('project.delete')" size="sm" tone="risk" @click="moveToTrash">删除</GlassButton>
            </template>
          </div>
        </div>
      </GlassCard>

      <!-- Tab 导航：吸顶，滚动时浮在内容之上 -->
      <div class="ph-sticky print-hidden -mx-1 mb-3 overflow-x-auto rounded-[14px] px-1 py-1.5 scroll-thin no-scrollbar" style="top: -1px">
        <div class="flex flex-wrap items-center gap-2">
          <GlassSegmented v-model="tab" :options="PRIMARY_TABS.map((t) => ({ value: t.value, label: t.label }))" />
          <GlassButton size="sm" variant="ghost" @click="moreOpen = true">更多 ({{ MORE_TABS.length }})</GlassButton>
        </div>
      </div>

      <!-- 更多模块 -->
      <GlassModal :open="moreOpen" title="更多模块" width="520px" @close="moreOpen = false">
        <div class="grid grid-cols-3 gap-2">
          <button
            v-for="t in MORE_TABS"
            :key="t.value"
            type="button"
            class="focus-ring rounded-[14px] bg-nv-1 px-3 py-3 text-left text-[13px] text-ink-1 transition-colors hover:bg-nv-3 active:scale-[0.97]"
            @click="tab = t.value; moreOpen = false"
          >
            {{ t.label }}
          </button>
        </div>
        <template #footer>
          <GlassButton variant="ghost" @click="moreOpen = false">关闭</GlassButton>
        </template>
      </GlassModal>

      <Transition name="v-fade" mode="out-in">
        <ErrorBoundary :key="tab + projectId" message="该功能页暂时无法加载">
          <component :is="currentComp" :project-id="projectId" :project="project" />
        </ErrorBoundary>
      </Transition>
    </template>

    <GlassCard v-else>
      <p class="py-10 text-center text-[13px] text-ink-3">项目不存在或已被删除</p>
    </GlassCard>
  </div>
</template>
