<script setup lang="ts">
/** 资料总览（全局版）：跨项目文档列表 + 上传 / 下载 / 删除 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { docService } from '@/services/docService'
import { db } from '@/database'
import { getBlob } from '@/database/blob'
import { download } from '@/utils'
import { DOC_CATEGORY, labelOf, colorOf } from '@/constants'
import { fmtDate, formatBytes } from '@/utils'
import type { ProjectDoc, DocCategory } from '@/models'
import { FileText, Plus, Search, Trash2, Upload } from '@lucide/vue'

const app = useAppStore()
const { projOptions, empName } = useLookups()
const { ok, err } = useToast()
const route = useRoute()

const docs = ref<ProjectDoc[]>([])
const loading = ref(true)
const keyword = ref('')
const cat = ref<DocCategory | 'all'>('all')
const sel = ref<string>(app.settings.currentProjectId)
const uploadOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)
const catOpts = computed(() => [{ value: 'all', label: '全部分类' }, ...DOC_CATEGORY])

watch(sel, (v) => void app.setCurrentProject(v))

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return docs.value.filter((d) => {
    const okCat = cat.value === 'all' || d.category === cat.value
    const okKey = !k || d.name.toLowerCase().includes(k)
    return okCat && okKey
  })
})

async function load() {
  loading.value = true
  const all = await db.docs.toArray()
  const list = pid.value ? all.filter((d) => d.projectId === pid.value) : all
  docs.value = list.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
  loading.value = false
}

onMounted(() => {
  void load()
  if (route.query.new === '1') uploadOpen.value = true
})

async function openDoc(d: ProjectDoc) {
  if (!d.fileId) return err('该资料未关联文件')
  const rec = await getBlob(d.fileId)
  if (rec) download(d.name, rec.blob, rec.mime)
  else err('文件已丢失')
}
async function removeDoc(d: ProjectDoc) {
  await docService.removeDoc(d.id)
  ok('已删除')
  await load()
}

/* ----- 上传 ----- */
const fileInput = ref<HTMLInputElement | null>(null)
const upFile = ref<File | null>(null)
const upCat = ref<string>('contract')
const upProj = ref<string>(pid.value || app.projects[0]?.id || '')

function pickFile() {
  fileInput.value?.click()
}
function onFile(e: Event) {
  upFile.value = (e.target as HTMLInputElement).files?.[0] ?? null
}
async function submitUpload() {
  if (!upFile.value) return err('请先选择文件')
  if (!upProj.value) return err('请选择归属项目')
  await docService.upload(upProj.value, upFile.value, upCat.value as DocCategory, undefined)
  ok('资料已上传')
  uploadOpen.value = false
  upFile.value = null
  await load()
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="资料总览" :subtitle="`共 ${docs.length} 份资料`">
      <template #actions>
        <GlassButton variant="primary" size="sm" @click="uploadOpen = true">
          <Plus class="h-4 w-4" :stroke-width="2.4" />上传资料
        </GlassButton>
      </template>
    </PageHeader>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[150px] flex-1">
          <GlassInput v-model="sel" size="sm" :options="projOpts">
            <template #icon><FileText class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassInput v-model="cat" size="sm" :options="catOpts" />
        <div class="min-w-[160px] flex-1">
          <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索资料名">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
      </div>
    </GlassCard>

    <GlassEmpty v-if="!filtered.length && !loading" text="没有资料" hint="调整筛选项或上传资料" />

    <div v-else class="grid gap-2.5">
      <div
        v-for="d in filtered"
        :key="d.id"
        class="flex items-center gap-3 rounded-[18px] bg-nv-1 p-3.5 transition-colors hover:bg-nv-3"
      >
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-[12px]" :style="{ background: (colorOf(DOC_CATEGORY, d.category) || '#0A84FF') + '22' }">
          <FileText class="h-5 w-5" :style="{ color: colorOf(DOC_CATEGORY, d.category) || '#0A84FF' }" />
        </span>
        <button type="button" class="min-w-0 flex-1 text-left" @click="openDoc(d)">
          <p class="truncate text-[13.5px] font-medium text-ink-1">{{ d.name }}</p>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-3">
            <GlassBadge :label="labelOf(DOC_CATEGORY, d.category)" :color="colorOf(DOC_CATEGORY, d.category)" size="xs" />
            <span>{{ formatBytes(d.size) }}</span>
            <span>上传人：{{ empName(d.uploadedBy) }}</span>
            <span>{{ fmtDate(d.uploadedAt) }}</span>
          </p>
        </button>
        <GlassButton variant="ghost" size="sm" icon-only @click="openDoc(d)"><Upload class="h-4 w-4" /></GlassButton>
        <GlassButton variant="ghost" size="sm" icon-only @click="removeDoc(d)"><Trash2 class="h-4 w-4" /></GlassButton>
      </div>
    </div>

    <!-- 上传 -->
    <GlassSheet :open="uploadOpen" title="上传资料" subtitle="选择文件与归属项目" @close="uploadOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="upProj" label="归属项目" :options="projOptions()" />
        <GlassInput v-model="upCat" label="分类" :options="DOC_CATEGORY" />
        <input ref="fileInput" type="file" class="hidden" @change="onFile" />
        <button
          type="button"
          class="focus-ring flex w-full items-center justify-center gap-2 rounded-[16px] border border-dashed border-nv-line bg-nv-1 py-6 text-[13px] text-ink-2 transition-colors hover:bg-nv-3"
          @click="pickFile"
        >
          <Upload class="h-4 w-4" />{{ upFile ? upFile.name : '点击选择文件' }}
        </button>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="uploadOpen = false">取消</GlassButton>
          <GlassButton variant="primary" block @click="submitUpload">上传</GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>
