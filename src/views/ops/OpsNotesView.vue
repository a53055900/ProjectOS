<script setup lang="ts">
/**
 * 运维中心 · 便签
 * 现场随手记：项目归口、置顶找得到、颜色区分类型。
 * 与日报/任务的区别：这里记的是「还不成任务的信息」（甲方口头要求、设备到货时间、待确认问题）。
 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { noteService } from '@/services/opsService'
import type { OpsNote } from '@/models'
import { Pencil, Pin, PinOff, Plus, Search, Trash2 } from '@lucide/vue'
import { cmpText } from '@/utils/sort'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const { projOptions, projName } = useLookups()
const toast = useToast()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})
const PROJECT_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const COLORS: Array<{ value: string; label: string; ring: string }> = [
  { value: 'default', label: '默认', ring: 'rgba(255,255,255,0.14)' },
  { value: 'amber', label: '待办', ring: 'rgba(255,159,10,0.55)' },
  { value: 'teal', label: '技术', ring: 'rgba(64,200,224,0.55)' },
  { value: 'violet', label: '甲方', ring: 'rgba(191,90,242,0.55)' },
  { value: 'rose', label: '风险', ring: 'rgba(255,69,58,0.55)' },
]
function ringOf(color: string) {
  return COLORS.find((c) => c.value === color)?.ring ?? COLORS[0]!.ring
}

const notes = ref<OpsNote[]>([])
const loading = ref(false)
const keyword = ref('')

async function load() {
  loading.value = true
  try {
    notes.value = await noteService.listSorted()
  } finally {
    loading.value = false
  }
}
onMounted(load)

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return notes.value
    .filter((n) => (!pid.value || n.projectId === pid.value))
    .filter((n) => !k || [n.title, n.content].some((v) => v.toLowerCase().includes(k)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || cmpText(b.updatedAt, a.updatedAt))
})

const open = ref(false)
const form = ref<Partial<OpsNote>>({})

function openNew() {
  form.value = { title: '', content: '', color: 'default', pinned: false, desktopPin: false, projectId: pid.value || undefined }
  open.value = true
}
function openEdit(n: OpsNote) {
  form.value = { ...n }
  open.value = true
}

const saving = ref(false)
async function save() {
  if (saving.value) return
  const f = form.value
  if (!f.title?.trim() && !f.content?.trim()) return toast.warn('标题和内容至少填一个')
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
  const f = form.value
  const payload = {
    projectId: f.projectId || undefined,
    title: f.title?.trim() || '未命名便签',
    content: f.content ?? '',
    color: f.color || 'default',
    pinned: !!f.pinned,
    desktopPin: !!f.desktopPin,
  }
  if (f.id) {
    await noteService.update(f.id, payload)
    toast.ok('已保存')
  } else {
    await noteService.create(payload as Omit<OpsNote, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('已记下')
  }
  open.value = false
  await load()
}

async function togglePin(n: OpsNote) {
  await noteService.update(n.id, { pinned: !n.pinned })
  await load()
}

async function remove(n: OpsNote) {
  if (!(await confirmAction({
    title: '删除便签',
    message: `便签「${n.title}」会被删除，不可撤销。`,
    tone: 'danger',
  }))) return
  await noteService.remove(n.id)
  toast.ok('已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="便签" subtitle="还没成任务的现场信息，先记下来别丢">
      <template #actions>
        <GlassButton size="sm" variant="primary" @click="openNew">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新建便签
        </GlassButton>
      </template>
    </PageHeader>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2">
        <GlassInput v-model="keyword" type="search" size="sm" placeholder="搜索标题 / 内容" class="w-full sm:max-w-[280px]">
          <template #icon><Search class="h-4 w-4" /></template>
        </GlassInput>
        <GlassInput v-model="pid" :options="PROJECT_OPTS" size="sm" class="w-full sm:w-[200px]" />
      </div>
    </GlassCard>

    <GlassEmpty v-if="!loading && !filtered.length" text="还没有便签" hint="点右上角「新建便签」，把甲方口头要求、到货时间先记下来" />

    <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="n in filtered"
        :key="n.id"
        class="glass glass-hover flex flex-col rounded-[20px] p-4"
        :style="{ borderColor: ringOf(n.color), boxShadow: n.pinned ? `0 0 0 1px ${ringOf(n.color)} inset` : undefined }"
      >
        <div class="flex items-start justify-between gap-2">
          <h3 class="min-w-0 flex-1 text-[14px] font-medium text-ink-1">{{ n.title }}</h3>
          <button type="button" class="focus-ring shrink-0 text-ink-4 hover:text-accent" :title="n.pinned ? '取消置顶' : '置顶'" @click="togglePin(n)">
            <component :is="n.pinned ? PinOff : Pin" class="h-3.5 w-3.5" />
          </button>
        </div>
        <p class="mt-2 flex-1 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{{ n.content }}</p>
        <div class="mt-3 flex items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <GlassBadge v-if="n.pinned" label="置顶" tone="accent" size="xs" />
            <span v-if="n.projectId" class="text-[12px] text-ink-4">{{ projName(n.projectId) }}</span>
            <span class="t-num text-[12px] text-ink-4">{{ n.updatedAt.slice(0, 10) }}</span>
          </div>
          <div class="flex items-center gap-1">
            <GlassButton size="xs" variant="ghost" icon-only @click="openEdit(n)">
              <template #icon><Pencil class="h-3.5 w-3.5" /></template>
            </GlassButton>
            <button type="button" class="focus-ring grid h-8 w-8 place-items-center rounded-full text-ink-4 hover:bg-risk/12 hover:text-risk" title="删除" @click="remove(n)">
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </article>
    </div>

    <GlassSheet :open="open" :title="form.id ? '编辑便签' : '新建便签'" subtitle="颜色区分用途，置顶的排在最前" @close="open = false">
      <div class="grid gap-3">
        <GlassInput v-model="form.title" label="标题" placeholder="甲方要求补充 3 个点位" />
        <GlassInput v-model="form.content" type="textarea" :rows="6" label="内容" placeholder="现场情况、对接人、约定时间…" />
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="form.projectId" label="关联项目" :options="[{ value: '', label: '不关联项目' }, ...projOptions()]" />
          <GlassInput v-model="form.color" label="颜色" :options="COLORS.map((c) => ({ value: c.value, label: c.label }))" />
        </div>
        <label class="flex items-center gap-2 text-[13px] text-ink-2">
          <input v-model="form.pinned" type="checkbox" class="h-4 w-4 accent-[var(--accent)]" />置顶
        </label>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>