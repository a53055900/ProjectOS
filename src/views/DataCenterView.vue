<script setup lang="ts">
/**
 * 数据中心：把原来的「报表中心」和「图表分析」收进同一个页面。
 *
 * 这两个入口做的事是同一件——看数。分开摆的结果是：想知道「这个月赚了多少」
 * 要先在导航里判断该点哪个，点进去发现进错了再退回来。合并成两个页签后，
 * 菜单少一项，页内切换一次点击即可。
 *
 * 保留各自的权限：没有 reportsCenter 权限就看不到「报表导出」页签，
 * 没有 analytics 权限就看不到「图表分析」页签；两个都没有时整页不可进（路由守卫拦）。
 */
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { usePermission } from '@/composables/usePermission'
import { BarChart3, FileSpreadsheet } from '@lucide/vue'

const ReportsCenter = defineAsyncComponent(() => import('@/views/ReportsCenterView.vue'))
const Analytics = defineAsyncComponent(() => import('@/views/AnalyticsView.vue'))

const route = useRoute()
const router = useRouter()
const { canView } = usePermission()

type Tab = 'reports' | 'charts'

const tabs = computed(() =>
  [
    { value: 'reports', label: '报表导出', show: canView('reportsCenter') },
    { value: 'charts', label: '图表分析', show: canView('analytics') },
  ].filter((t) => t.show),
)

const current = ref<Tab>('reports')

/** 深链友好：/data-center?tab=charts；也吃旧的 /analytics 跳转 */
function readTab(): Tab {
  const q = String(route.query.tab ?? '')
  if (q === 'charts' && canView('analytics')) return 'charts'
  if (q === 'reports' && canView('reportsCenter')) return 'reports'
  return tabs.value[0]?.value === 'charts' ? 'charts' : 'reports'
}

watch(
  () => route.query.tab,
  () => {
    current.value = readTab()
  },
  { immediate: true },
)

function pick(v: string) {
  current.value = v as Tab
  void router.replace({ path: '/data-center', query: { tab: v } })
}

const sub = computed(() =>
  current.value === 'reports' ? '按模块导出当前筛选结果，含筛选条件 / 明细 / 汇总' : '项目 · 工时 · 成本 · 物资多维分析',
)
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="数据中心" :subtitle="sub" :icon="BarChart3">
      <template #actions>
        <GlassSegmented
          v-if="tabs.length > 1"
          :model-value="current"
          :options="tabs.map((t) => ({ value: t.value, label: t.label }))"
          size="sm"
          @update:model-value="pick"
        />
      </template>
    </PageHeader>

    <!-- 页签头部图标提示：让「我在看哪种视图」不靠记忆 -->
    <div class="mb-3 flex items-center gap-2 text-[12px] text-ink-3">
      <component :is="current === 'reports' ? FileSpreadsheet : BarChart3" class="h-3.5 w-3.5" />
      <span v-if="current === 'reports'">报表导出：先筛条件，再一键导出 xlsx</span>
      <span v-else>图表分析：先选维度与筛选，图下方会自动给一句结论</span>
    </div>

    <KeepAlive>
      <ReportsCenter v-if="current === 'reports'" embedded />
      <Analytics v-else-if="current === 'charts'" embedded />
      <GlassEmpty v-else compact text="当前账号没有数据中心的查看权限" />
    </KeepAlive>
  </div>
</template>