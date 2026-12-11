<script setup lang="ts">
/** 项目资料：按分类筛选 + 列表 + 上传 / 下载 / 删除 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassTable from '@/components/glass/GlassTable.vue'
import { Archive, Download, Eye, FileImage, FileSpreadsheet, FileText, Plus, Trash2 } from '@lucide/vue'
import { docService } from '@/services/docService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { DOC_CATEGORY, labelOf, type Option } from '@/constants'
import type { DocCategory, Project, ProjectDoc } from '@/models'
import { formatBytes, download } from '@/utils'
import { fetchBlob } from '@/database/blob'
import { extOf, metaOf, kindOf } from '@/utils/fileType'
import FilePreview from '@/components/common/FilePreview.vue'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOptions } = useLookups()
const toast = useToast()

const docs = ref<ProjectDoc[]>([])
const cat = ref<string>('')
const loading = ref(true)
const error = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const uploadCat = ref<DocCategory>('contract')
const uploader = ref<string>('')

const catOptions = computed(() => [{ value: '', label: '全部' }, ...DOC_CATEGORY.map((c) => ({ value: c.value, label: c.label }))])
const uploadOptions = DOC_CATEGORY as Option<DocCategory>[]

const filtered = computed(() =>
  cat.value ? docs.value.filter((d) => d.category === cat.value) : docs.value,
)

const columns = [
  { key: 'name', label: '名称' },
  { key: 'category', label: '分类' },
  { key: 'size', label: '大小' },
  { key: 'uploadedBy', label: '上传人' },
  { key: 'uploadedAt', label: '上传时间' },
  { key: 'version', label: '版本' },
  { key: 'action', label: '操作', width: '120px', align: 'right' as const },
]

async function load() {
  loading.value = true
  error.value = null
  try {
  docs.value = await docService.byProject(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)
watch(() => props.projectId, () => void load())

function pickFile() {
  fileInput.value?.click()
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  await docService.upload(props.projectId, file, uploadCat.value, uploader.value || undefined)
  input.value = ''
  await load()
  toast.ok('资料已上传')
}

const previewOpen = ref(false)
const previewDoc = ref<ProjectDoc | null>(null)

function openDoc(d: ProjectDoc) {
  previewDoc.value = d
  previewOpen.value = true
}
async function downloadDoc(d: ProjectDoc) {
  const rec = await fetchBlob(d.fileId)
  if (rec) download(d.name, rec.blob, rec.mime)
  else toast.err('文件读取失败，可能已被清理')
}

function iconFor(d: ProjectDoc) {
  const k = kindOf(d.name, d.mime)
  if (k === 'image') return FileImage
  if (k === 'excel') return FileSpreadsheet
  if (k === 'archive') return Archive
  return FileText
}
function colorFor(d: ProjectDoc) {
  return metaOf(d.name, d.mime).color
}
function extLabel(d: ProjectDoc) {
  return (extOf(d.name) || 'FILE').toUpperCase().slice(0, 4)
}

async function remove(d: ProjectDoc) {
  await docService.removeDoc(d.id)
  toast.ok('资料已删除')
  await load()
}
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">项目资料</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">{{ docs.length }} 份资料</p>
        </div>
        <div class="flex items-center gap-2">
          <GlassInput v-model="uploadCat" type="text" :options="uploadOptions" size="sm" />
          <GlassInput v-model="uploader" type="text" :options="empOptions()" size="sm" placeholder="上传人" />
          <GlassButton variant="primary" size="sm" @click="pickFile">
            <Plus class="h-4 w-4" :stroke-width="2.4" />上传
          </GlassButton>
          <input ref="fileInput" type="file" class="hidden" @change="onFile" />
        </div>
      </div>
    </template>

    <div class="mb-3">
      <GlassSegmented v-model="cat" :options="catOptions" size="sm" />
    </div>

    <GlassTable :columns="columns" :rows="filtered" :loading="loading" empty-text="暂无资料" row-key="id">
      <template #row="{ row }">
        <td class="px-4 py-3">
          <div class="flex items-center gap-2.5">
            <span
              class="relative grid h-9 w-9 shrink-0 place-items-center rounded-[11px]"
              :style="{ background: colorFor(row) + '1f', color: colorFor(row) }"
            >
              <component :is="iconFor(row)" class="h-4 w-4" />
              <span
                class="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full px-1 py-[1px] text-[8.5px] font-semibold leading-[13px] text-white"
                :style="{ background: colorFor(row) }"
                >{{ extLabel(row) }}</span
              >
            </span>
            <span class="truncate font-medium text-ink-1">{{ row.name }}</span>
          </div>
        </td>
        <td class="px-4 py-3"><GlassBadge :label="labelOf(DOC_CATEGORY, row.category)" tone="accent" size="xs" /></td>
        <td class="t-num px-4 py-3 text-ink-2">{{ formatBytes(row.size) }}</td>
        <td class="px-4 py-3 text-ink-2">{{ empName(row.uploadedBy) }}</td>
        <td class="t-num px-4 py-3 text-ink-3">{{ row.uploadedAt }}</td>
        <td class="t-num px-4 py-3 text-ink-3">{{ row.version ?? '—' }}</td>
        <td class="px-4 py-3 text-right">
          <div class="flex items-center justify-end gap-1.5">
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              title="在线预览"
              @click="openDoc(row)"
            >
              <Eye class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              title="下载"
              @click="downloadDoc(row)"
            >
              <Download class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
              title="删除"
              @click="remove(row)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </td>
      </template>
    </GlassTable>
  </GlassCard>

  <FilePreview
    :open="previewOpen"
    :name="previewDoc?.name ?? ''"
    :file-id="previewDoc?.fileId"
    :mime="previewDoc?.mime"
    :size="previewDoc?.size"
    @close="previewOpen = false"
  />
</template>
