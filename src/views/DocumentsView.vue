<script setup lang="ts">
import { cmpText } from '@/utils/sort'
/** 资料总览（全局版）：跨项目文档列表 + 在线预览 / 下载 / 删除 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import FilePreview from '@/components/common/FilePreview.vue'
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
import { fetchBlob } from '@/database/blob'
import { download } from '@/utils'
import { DOC_CATEGORY, labelOf, colorOf } from '@/constants'
import { fmtDate, formatBytes } from '@/utils'
import { extOf, metaOf, kindOf } from '@/utils/fileType'
import type { ProjectDoc, DocCategory } from '@/models'
import {
  Archive,
  Download,
  Eye,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Trash2,
  Upload,
} from '@lucide/vue'

const app = useAppStore()
const { projOptions, empName } = useLookups()
const { ok, err } = useToast()
const route = useRoute()

const docs = ref<ProjectDoc[]>([])
const loading = ref(true)
/** 加载失败要说清是失败，不能落成「没有资料」 */
const loadError = ref('')
const keyword = ref('')
const cat = ref<DocCategory | 'all'>('all')
const sel = ref<string>(app.settings.currentProjectId ?? '')
const uploadOpen = ref(false)
const previewOpen = ref(false)
const previewDoc = ref<ProjectDoc | null>(null)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)
const catOpts = computed(() => [{ value: 'all', label: '全部分类' }, ...DOC_CATEGORY])

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return docs.value.filter((d) => {
    const okCat = cat.value === 'all' || d.category === cat.value
    const okKey = !k || d.name.toLowerCase().includes(k)
    return okCat && okKey
  })
})

const ICONS = { FileImage, FileSpreadsheet, FileText, Archive, File }
function iconFor(d: ProjectDoc) {
  return ICONS[
    (kindOf(d.name, d.mime) === 'image'
      ? 'FileImage'
      : kindOf(d.name, d.mime) === 'excel'
        ? 'FileSpreadsheet'
        : kindOf(d.name, d.mime) === 'archive'
          ? 'Archive'
          : ['pdf', 'word', 'text', 'ppt'].includes(kindOf(d.name, d.mime))
            ? 'FileText'
            : 'File') as keyof typeof ICONS
  ]
}
function extLabel(d: ProjectDoc) {
  return (extOf(d.name) || 'FILE').toUpperCase().slice(0, 4)
}
function colorFor(d: ProjectDoc) {
  return metaOf(d.name, d.mime).color
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const all = await db.docs.toArray()
    const list = pid.value ? all.filter((d) => d.projectId === pid.value) : all
    docs.value = list.sort((a, b) => cmpText(b.uploadedAt, a.uploadedAt))
  } catch (e) {
    // 失败时清空列表：留着上一次的结果会被当成「当前项目真的没资料」
    docs.value = []
    loadError.value = e instanceof Error ? e.message : String(e)
    err('资料加载失败：' + loadError.value)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void load()
  if (route.query.new === '1') uploadOpen.value = true
})

/* 切换项目必须重新拉一遍，否则列表还是上一个项目的 */
watch(pid, (v) => {
  void app.setCurrentProject(v)
  void load()
})

function openPreview(d: ProjectDoc) {
  previewDoc.value = d
  previewOpen.value = true
}
async function downloadDoc(d: ProjectDoc) {
  const rec = await fetchBlob(d.fileId)
  if (rec) download(d.name, rec.blob, rec.mime)
  else err('文件读取失败，可能已被清理')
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
const uploading = ref(false)

function pickFile() {
  fileInput.value?.click()
}
function onFile(e: Event) {
  upFile.value = (e.target as HTMLInputElement).files?.[0] ?? null
}
async function submitUpload() {
  if (!upFile.value) return err('请先选择文件')
  if (!upProj.value) return err('请选择归属项目')
  if (upFile.value.size > 50 * 1024 * 1024) return err('单个文件不能超过 50MB')
  uploading.value = true
  try {
    await docService.upload(upProj.value, upFile.value, upCat.value as DocCategory, undefined)
  } catch (e) {
    err('资料上传失败：' + (e instanceof Error ? e.message : String(e)))
    uploading.value = false
    return
  }
  uploading.value = false
  ok('资料已上传')
  uploadOpen.value = false
  upFile.value = null
  // 上传后把筛选切到目标项目，保证刚传的文件立刻可见
  if (pid.value !== upProj.value) sel.value = upProj.value
  else await load()
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 sm:px-1 sm:pb-6">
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

    <GlassEmpty v-if="loading && !docs.length" text="正在读资料…" hint="稍等一下，别急着刷新" />
    <GlassEmpty v-else-if="loadError" :text="`资料没读出来：${loadError}`">
      <GlassButton size="sm" variant="ghost" @click="load">重试</GlassButton>
    </GlassEmpty>
    <GlassEmpty
      v-else-if="!filtered.length && !loading && docs.length"
      text="这几个条件没筛到资料"
      hint="清掉关键词或换成「全部分类」再看看"
    >
      <GlassButton size="sm" variant="ghost" @click="keyword = ''; cat = 'all'">清除筛选</GlassButton>
    </GlassEmpty>
    <GlassEmpty
      v-else-if="!filtered.length && !loading"
      text="这个项目还没有资料"
      hint="上传图纸、合同、验收单都在这里归档"
    />

    <div v-else class="grid gap-2.5">
      <div
        v-for="d in filtered"
        :key="d.id"
        class="group flex items-center gap-2.5 rounded-[16px] bg-nv-1 p-3 transition-colors hover:bg-nv-3 sm:gap-3 sm:p-3.5"
      >
        <span
          class="relative grid h-10 w-10 shrink-0 place-items-center rounded-[12px] sm:h-11 sm:w-11 sm:rounded-[14px]"
          :style="{ background: colorFor(d) + '1f', color: colorFor(d) }"
        >
          <component :is="iconFor(d)" class="h-5 w-5" />
          <span
            class="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full px-1.5 py-[1px] text-[10px] font-semibold leading-[14px] text-white"
            :style="{ background: colorFor(d) }"
            >{{ extLabel(d) }}</span
          >
        </span>
        <button type="button" class="min-w-0 flex-1 text-left" @click="openPreview(d)">
          <p class="truncate text-[13px] font-medium text-ink-1">{{ d.name }}</p>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-3">
            <GlassBadge :label="labelOf(DOC_CATEGORY, d.category)" :color="colorOf(DOC_CATEGORY, d.category)" size="xs" />
            <span>{{ formatBytes(d.size) }}</span>
            <span>{{ empName(d.uploadedBy) }}</span>
            <span>{{ fmtDate(d.uploadedAt) }}</span>
          </p>
        </button>
        <div class="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <GlassButton variant="ghost" size="sm" icon-only title="在线预览" class="max-sm:!h-8 max-sm:!w-8" @click="openPreview(d)">
            <template #icon><Eye class="h-4 w-4" /></template>
          </GlassButton>
          <GlassButton variant="ghost" size="sm" icon-only title="下载" class="max-sm:!h-8 max-sm:!w-8" @click="downloadDoc(d)">
            <template #icon><Download class="h-4 w-4" /></template>
          </GlassButton>
          <GlassButton variant="ghost" size="sm" icon-only title="删除" class="max-sm:!h-8 max-sm:!w-8" @click="removeDoc(d)">
            <template #icon><Trash2 class="h-4 w-4" /></template>
          </GlassButton>
        </div>
      </div>
    </div>

    <FilePreview
      :open="previewOpen"
      :name="previewDoc?.name ?? ''"
      :file-id="previewDoc?.fileId"
      :mime="previewDoc?.mime"
      :size="previewDoc?.size"
      @close="previewOpen = false"
    />

    <!-- 上传 -->
    <GlassSheet :open="uploadOpen" title="上传资料" subtitle="支持图片、PDF、Word、Excel、PPT、压缩包等，单文件 ≤ 50MB" @close="uploadOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="upProj" label="归属项目" :options="projOptions()" />
        <GlassInput v-model="upCat" label="分类" :options="DOC_CATEGORY" />
        <input
          ref="fileInput"
          type="file"
          class="hidden"
          accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.md,.zip,.rar,.7z,image/*,video/*,audio/*"
          @change="onFile"
        />
        <button
          type="button"
          class="focus-ring flex w-full flex-col items-center justify-center gap-1.5 rounded-[16px] border border-dashed border-nv-line bg-nv-1 py-7 text-[13px] text-ink-2 transition-colors hover:bg-nv-3"
          @click="pickFile"
        >
          <Upload class="h-5 w-5" />
          <span>{{ upFile ? upFile.name : '点击选择文件' }}</span>
          <span v-if="upFile" class="text-[12px] text-ink-4">{{ formatBytes(upFile.size) }} · {{ metaOf(upFile.name, upFile.type).label }}</span>
          <span v-else class="text-[12px] text-ink-4">图片 / PDF / Word / Excel / PPT / 压缩包</span>
        </button>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="uploadOpen = false">取消</GlassButton>
          <GlassButton variant="primary" block :disabled="uploading" @click="submitUpload">
            {{ uploading ? '上传中…' : '上传' }}
          </GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>