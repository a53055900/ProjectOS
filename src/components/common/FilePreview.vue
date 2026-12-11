<script setup lang="ts">
/**
 * 通用文件预览：图片 / PDF / Word / Excel / PPT / 文本 / 音视频
 * 依赖按需动态加载，不进首屏包。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { fetchBlob } from '@/database/blob'
import { download, formatBytes } from '@/utils'
import { extOf, metaOf } from '@/utils/fileType'

const props = defineProps<{
  open: boolean
  name: string
  fileId?: string
  mime?: string
  size?: number
}>()
const emit = defineEmits<{ (e: 'close'): void }>()

const loading = ref(false)
const error = ref('')
const url = ref('')
const text = ref('')
const html = ref('')
const sheets = ref<{ name: string; rows: string[][] }[]>([])
const activeSheet = ref(0)
const slides = ref<{ no: number; lines: string[] }[]>([])
const zoomed = ref(false)
const note = ref('')

const meta = computed(() => metaOf(props.name, props.mime))
const ext = computed(() => (extOf(props.name) || 'file').toUpperCase())

const title = computed(() => `预览 · ${ext.value}`)

function cleanup() {
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = ''
  text.value = ''
  html.value = ''
  sheets.value = []
  slides.value = []
  note.value = ''
  error.value = ''
  zoomed.value = false
}

/** 去掉 script / 事件属性 / javascript: 伪协议 */
function sanitize(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '')
}

async function readText(blob: Blob) {
  const buf = await blob.arrayBuffer()
  const bytes = new Uint8Array(buf)
  if (bytes.length > 6 * 1024 * 1024) {
    text.value = await blob.slice(0, 200 * 1024).text()
    note.value = '文件较大，仅显示前 200KB'
    return
  }
  text.value = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

async function renderXlsx(blob: Blob) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array' })
  sheets.value = wb.SheetNames.slice(0, 8).map((n) => {
    const ws = wb.Sheets[n]
    if (!ws) return { name: n, rows: [] as string[][] }
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '' }) as string[][]
    const capped = rows.slice(0, 300).map((r) => r.slice(0, 30).map((c) => (c == null ? '' : String(c))))
    return { name: n, rows: capped }
  })
  activeSheet.value = 0
}

async function renderDocx(blob: Blob) {
  const mammoth = await import('mammoth')
  const result = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() })
  html.value = sanitize(result.value || '')
  if (!html.value.trim()) note.value = '该文档没有可提取的正文'
}

async function renderPptx(blob: Blob) {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const names = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
  const out: { no: number; lines: string[] }[] = []
  for (const n of names.slice(0, 60)) {
    const entry = zip.files[n]
    if (!entry) continue
    const xml = await entry.async('string')
    const lines: string[] = []
    const re = /<a:t>([\s\S]*?)<\/a:t>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(xml))) {
      const raw1 = m[1] ?? ''
      const t = raw1.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
      if (t) lines.push(t)
    }
    out.push({ no: Number(n.match(/\d+/)![0]), lines })
  }
  slides.value = out
  if (!out.length) note.value = '没有解析到幻灯片内容'
}

async function load() {
  cleanup()
  if (!props.fileId) {
    error.value = '该记录没有关联文件'
    return
  }
  loading.value = true
  try {
    const rec = await fetchBlob(props.fileId)
    if (!rec) {
      error.value = '文件读取失败，可能已被清理，请联系管理员'
      return
    }
    const type = props.mime || rec.mime
    const m = metaOf(props.name, type)
    if (m.render === 'image' || m.render === 'pdf' || m.render === 'video' || m.render === 'audio') {
      url.value = URL.createObjectURL(rec.blob.slice(0, rec.blob.size, type || rec.blob.type))
      return
    }
    if (m.render === 'text') return await readText(rec.blob)
    if (m.render === 'sheet') return await renderXlsx(rec.blob)
    if (m.render === 'richdoc') return await renderDocx(rec.blob)
    if (m.render === 'slides') return await renderPptx(rec.blob)
    error.value = '该格式暂不支持在线预览，请下载后用本地软件打开'
  } catch (e) {
    error.value = '预览失败：' + (e instanceof Error ? e.message : String(e))
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.open, props.fileId],
  () => {
    if (props.open) void load()
    else cleanup()
  },
)
onBeforeUnmount(cleanup)

function close() {
  cleanup()
  emit('close')
}

function doDownload() {
  if (!props.fileId) return
  void fetchBlob(props.fileId).then((rec) => {
    if (rec) download(props.name || 'file', rec.blob, rec.mime)
  })
}

const maxRows = computed(() => Math.max(0, ...sheets.value.map((s) => s.rows.length)))
const colCount = computed(() => Math.max(0, ...(sheets.value[activeSheet.value]?.rows ?? []).map((r) => r.length)))
</script>

<template>
  <GlassModal :open="open" :title="title" width="1080px" @close="close">
    <div class="min-h-[120px]">
      <div class="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
        <span class="rounded-full px-2 py-0.5 text-[11px] font-medium" :style="{ background: meta.color + '1f', color: meta.color }">
          {{ meta.label }}
        </span>
        <span class="truncate text-[13px] font-medium text-ink-1">{{ name }}</span>
        <span v-if="size">{{ formatBytes(size) }}</span>
        <span v-if="note" class="text-warn">{{ note }}</span>
      </div>

      <div v-if="loading" class="grid h-[240px] place-items-center text-[13px] text-ink-3">正在打开文件…</div>

      <div v-else-if="error" class="grid h-[240px] place-items-center rounded-[16px] bg-nv-1 px-6 text-center text-[13px] text-ink-3">
        {{ error }}
      </div>

      <!-- 图片 -->
      <div v-else-if="meta.render === 'image'" class="grid place-items-center rounded-[16px] bg-black/40 p-2">
        <img
          :src="url"
          :class="zoomed ? 'max-h-[74vh] cursor-zoom-out object-contain' : 'max-h-[70vh] cursor-zoom-in object-contain'"
          class="w-full rounded-[12px] transition-transform duration-300"
          @click="zoomed = !zoomed"
        />
      </div>

      <!-- PDF -->
      <iframe v-else-if="meta.render === 'pdf'" :src="url" class="h-[72vh] w-full rounded-[14px] border border-nv-line bg-white" />

      <!-- 视频 / 音频 -->
      <div v-else-if="meta.render === 'video'" class="grid place-items-center rounded-[16px] bg-black p-2">
        <video :src="url" controls class="max-h-[70vh] w-full rounded-[12px]" />
      </div>
      <div v-else-if="meta.render === 'audio'" class="rounded-[16px] bg-nv-1 p-6">
        <audio :src="url" controls class="w-full" />
      </div>

      <!-- 纯文本 -->
      <pre
        v-else-if="meta.render === 'text'"
        class="max-h-[70vh] overflow-auto rounded-[14px] bg-nv-1 p-4 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words text-ink-2"
        >{{ text }}</pre
      >

      <!-- Word -->
      <div
        v-else-if="meta.render === 'richdoc'"
        class="doc-preview max-h-[70vh] overflow-auto rounded-[14px] bg-white px-8 py-6 text-[14px] leading-7 text-[#1f2328]"
        v-html="html"
      />

      <!-- Excel -->
      <div v-else-if="meta.render === 'sheet'" class="rounded-[14px] ring-1 ring-nv-line">
        <div v-if="sheets.length > 1" class="flex flex-wrap gap-1 border-b border-nv-line bg-nv-1 px-2 py-2">
          <button
            v-for="(s, i) in sheets"
            :key="s.name"
            type="button"
            class="rounded-[9px] px-2.5 py-1 text-[12px] transition-colors"
            :class="i === activeSheet ? 'bg-white text-ink-1 shadow-sm' : 'text-ink-3 hover:text-ink-1'"
            @click="activeSheet = i"
          >
            {{ s.name }}
          </button>
        </div>
        <div class="max-h-[66vh] overflow-auto">
          <table class="w-full border-collapse text-[12.5px]">
            <tbody>
              <tr v-for="(row, ri) in sheets[activeSheet]?.rows ?? []" :key="ri" :class="ri === 0 ? 'bg-nv-1 font-medium' : ''">
                <td class="sticky left-0 z-10 w-10 border-b border-r border-nv-line bg-inherit px-2 py-1 text-center text-[11px] text-ink-4">
                  {{ ri + 1 }}
                </td>
                <td
                  v-for="(cell, ci) in row"
                  :key="ci"
                  class="max-w-[320px] truncate border-b border-r border-nv-line px-2.5 py-1.5 text-ink-2"
                  :title="cell"
                >
                  {{ cell }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="maxRows >= 300 || colCount >= 30" class="border-t border-nv-line px-3 py-2 text-[11.5px] text-ink-4">
          表格较大，仅显示前 {{ Math.min(maxRows, 300) }} 行 / 前 {{ Math.min(colCount, 30) }} 列，完整内容请下载查看
        </p>
      </div>

      <!-- PPT：按页抽取文字，近似排版 -->
      <div v-else-if="meta.render === 'slides'" class="max-h-[70vh] overflow-auto rounded-[14px] bg-nv-1 p-3">
        <div class="grid gap-3 sm:grid-cols-2">
          <div v-for="s in slides" :key="s.no" class="rounded-[12px] bg-white p-4 shadow-sm ring-1 ring-nv-line">
            <div class="mb-2 flex items-center justify-between text-[11px] text-ink-4">
              <span>第 {{ s.no }} 页</span>
            </div>
            <p v-if="s.lines[0]" class="mb-1.5 text-[14px] font-semibold text-[#1f2328]">{{ s.lines[0] }}</p>
            <p v-for="(l, i) in s.lines.slice(1)" :key="i" class="text-[12.5px] leading-6 text-[#3b3f46]">· {{ l }}</p>
            <p v-if="!s.lines.length" class="text-[12px] text-ink-4">（本页为图形或表格）</p>
          </div>
        </div>
        <p class="px-1 pt-2 text-[11.5px] text-ink-4">PPT 在线预览为文字版，版式与动画请下载后用 PowerPoint / WPS 打开</p>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2.5">
        <GlassButton variant="ghost" block @click="close">关闭</GlassButton>
        <GlassButton variant="primary" block @click="doDownload">下载原件</GlassButton>
      </div>
    </template>
  </GlassModal>
</template>

<style scoped>
.doc-preview :deep(h1) {
  font-size: 22px;
  font-weight: 600;
  margin: 0 0 12px;
}
.doc-preview :deep(h2) {
  font-size: 18px;
  font-weight: 600;
  margin: 18px 0 10px;
}
.doc-preview :deep(h3) {
  font-size: 16px;
  font-weight: 600;
  margin: 16px 0 8px;
}
.doc-preview :deep(p) {
  margin: 0 0 10px;
}
.doc-preview :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 8px 0 14px;
}
.doc-preview :deep(td),
.doc-preview :deep(th) {
  border: 1px solid #d6dae0;
  padding: 6px 8px;
  font-size: 13px;
}
.doc-preview :deep(ul),
.doc-preview :deep(ol) {
  margin: 0 0 10px 20px;
  list-style: disc;
}
.doc-preview :deep(img) {
  max-width: 100%;
  height: auto;
}
</style>