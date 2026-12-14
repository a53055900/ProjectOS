<script setup lang="ts">
/**
 * 现场拍照（覆盖层 → Vue 组件）
 * 拍照 / 选图 → 压缩 → 上传；断网时进本地兜底队列，联网后自动补传。
 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSwitch from '@/components/glass/GlassSwitch.vue'
import { isWatermarkEnabled, setWatermarkEnabled } from '@/utils/watermark'
import { useToast } from '@/composables/useToast'
import { useLookups } from '@/composables/useLookups'
import { photoService } from '@/services/photoService'
import { connectionState } from '@/data/connection'
import {
  clearQueue,
  compressImage,
  enqueuePhoto,
  flushQueue,
  pendingItems,
  type OutboxItem,
} from '@/data/fieldQueue'
import { PHOTO_CATEGORY } from '@/constants'
import { captureLocation, formatAccuracy, formatCoord, type GeoPoint } from '@/utils/geo'
import { fmtDate } from '@/utils'
import type { PhotoCategory } from '@/models'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { ok, err } = useToast()
const { projOptions, projName, projects } = useLookups()

const tab = ref('shoot')
const projectId = ref('')
const category = ref<PhotoCategory>('during')
const remark = ref('')
const files = ref<{ file: File; url: string; size: number }[]>([])
const uploading = ref(false)
const queue = ref<OutboxItem[]>([])
const flushing = ref(false)
const stampOn = ref(isWatermarkEnabled())
const geo = ref<GeoPoint | null>(null)
const geoBusy = ref(false)

function toggleStamp(v: boolean) {
  stampOn.value = v
  setWatermarkEnabled(v)
}

/** 拍完照顺手记下坐标：隐蔽工程、点位整改这类照片，位置本身就是证据 */
async function captureGeo() {
  if (geoBusy.value) return
  geoBusy.value = true
  const got = await captureLocation(8000)
  if (got) geo.value = got
  geoBusy.value = false
}

const projectOptions = computed(() => projOptions())
const categoryOptions = PHOTO_CATEGORY.map((c) => ({ value: c.value, label: c.label }))
const online = computed(() => connectionState.value === 'online')

async function loadQueue() {
  queue.value = await pendingItems()
  if (!projectId.value) projectId.value = projects.value[0]?.id ?? ''
}
onMounted(() => void loadQueue())
watch(() => props.open, (v) => {
  if (!v) return
  void loadQueue()
  if (stampOn.value) captureGeo()
})

async function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const picked = Array.from(input.files ?? [])
  input.value = ''
  for (const f of picked) {
    if (f.size > 20 * 1024 * 1024) {
      err(`「${f.name}」超过 20MB，请压缩后再传`)
      continue
    }
    const compressed = await compressImage(f)
    files.value.push({ file: compressed, url: URL.createObjectURL(compressed), size: compressed.size })
  }
}

function removeAt(i: number) {
  const f = files.value[i]
  if (!f) return
  URL.revokeObjectURL(f.url)
  files.value.splice(i, 1)
}

const sizeText = computed(() => {
  if (!files.value.length) return '未选择照片'
  const total = files.value.reduce((a, f) => a + f.size, 0)
  return `${files.value.length} 张 · 共 ${(total / 1024).toFixed(0)}KB（已压缩）`
})

async function upload() {
  if (uploading.value) return
  if (!projectId.value) return err('请选择项目')
  if (!files.value.length) return err('请先拍照或选图')
  uploading.value = true
  let done = 0
  let queued = 0
  for (const f of files.value) {
    if (!online.value) {
      await enqueuePhoto(f.file, {
        projectId: projectId.value,
        category: category.value,
        date: new Date().toISOString().slice(0, 10),
        remark: remark.value.trim() || undefined,
        lat: geo.value?.lat,
        lng: geo.value?.lng,
        accuracy: geo.value?.accuracy,
      } as never)
      queued += 1
      continue
    }
    try {
      await photoService.upload(projectId.value, f.file, category.value, {
        date: new Date().toISOString().slice(0, 10),
        remark: remark.value.trim() || undefined,
        lat: geo.value?.lat,
        lng: geo.value?.lng,
        accuracy: geo.value?.accuracy,
      })
      done += 1
    } catch {
      await enqueuePhoto(f.file, {
        projectId: projectId.value,
        category: category.value,
        date: new Date().toISOString().slice(0, 10),
        remark: remark.value.trim() || undefined,
        lat: geo.value?.lat,
        lng: geo.value?.lng,
        accuracy: geo.value?.accuracy,
      } as never)
      queued += 1
    }
  }
  files.value.forEach((f) => URL.revokeObjectURL(f.url))
  files.value = []
  uploading.value = false
  await loadQueue()
  if (queued && !done) ok(`${queued} 张已存本机，联网后自动补传`)
  else if (queued) ok(`${done} 张已上传，${queued} 张待补传`)
  else ok(`${done} 张照片已上传（服务器会自动转成通用格式）`)
}

async function sync() {
  if (flushing.value) return
  flushing.value = true
  const r = await flushQueue()
  flushing.value = false
  await loadQueue()
  if (r.failed) err(`补传完成 ${r.done} 条，仍有 ${r.failed} 条失败：${r.errors[0] ?? ''}`)
  else ok(`补传完成 ${r.done} 条`)
}

async function clearAll() {
  await clearQueue()
  await loadQueue()
  ok('待同步队列已清空')
}

const catLabel = (c?: string) => PHOTO_CATEGORY.find((x) => x.value === c)?.label ?? '-'
</script>

<template>
  <GlassModal :open="open" title="现场拍照" :subtitle="online ? '网络正常，可直接上传' : '当前离线 · 照片会先存本机，联网后自动补传'" width="600px" @close="emit('close')">
    <GlassSegmented
      v-model="tab"
      :options="[
        { value: 'shoot', label: '拍照上传' },
        { value: 'queue', label: '待同步', badge: queue.length },
      ]"
      size="sm"
      class="mb-3"
    />

    <template v-if="tab === 'shoot'">
      <div class="grid gap-3">
        <GlassField label="项目" required>
          <GlassInput v-model="projectId" :options="projectOptions" placeholder="选择归属项目" />
        </GlassField>
        <GlassField label="照片类别">
          <GlassInput v-model="category" :options="categoryOptions" />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="remark" placeholder="例如 3 号楼弱电井桥架完成" />
        </GlassField>

        <div class="grid grid-cols-2 gap-2">
          <label class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[16px] border border-dashed border-glass-line-2 py-6 text-ink-2 hover:border-accent/60 hover:text-accent">
            <span class="text-[22px]">📷</span>
            <span class="text-[12.5px]">拍照</span>
            <span class="text-[12px] text-ink-4">调用后置摄像头</span>
            <input type="file" accept="image/*" capture="environment" class="hidden" @change="onPick" />
          </label>
          <label class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[16px] border border-dashed border-glass-line-2 py-6 text-ink-2 hover:border-accent/60 hover:text-accent">
            <span class="text-[22px]">🖼</span>
            <span class="text-[12.5px]">相册</span>
            <span class="text-[12px] text-ink-4">选已有照片，可多选</span>
            <input type="file" accept="image/*" multiple class="hidden" @change="onPick" />
          </label>
        </div>

        <div v-if="files.length" class="grid grid-cols-3 gap-2">
          <div v-for="(f, i) in files" :key="f.url" class="relative overflow-hidden rounded-[12px] border border-glass-line-2">
            <img :src="f.url" alt="" class="h-20 w-full object-cover" />
            <button class="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-[12px] text-white" @click="removeAt(i)">✕</button>
          </div>
        </div>

        <div class="flex items-start justify-between gap-3 rounded-[14px] bg-nv-2/50 px-3 py-2.5">
          <div class="min-w-0">
            <p class="text-[12.5px] font-medium text-ink-2">加时间地点水印</p>
            <p class="mt-0.5 text-[12px] leading-snug text-ink-4">项目名、日期时间、上传人、坐标会烙进图片，转发到微信也不丢</p>
          </div>
          <GlassSwitch :model-value="stampOn" @update:model-value="toggleStamp" />
        </div>
        <div class="flex items-center justify-between gap-3 rounded-[14px] border border-glass-line-2 px-3 py-2.5">
          <div class="min-w-0">
            <p class="text-[12.5px] font-medium text-ink-2">
              当前定位<template v-if="geo">（{{ formatAccuracy(geo.accuracy) || '已获取' }}）</template>
            </p>
            <p class="mt-0.5 truncate text-[12px] text-ink-4">
              <template v-if="geo">{{ formatCoord(geo.lat, geo.lng) }}</template>
              <template v-else-if="geoBusy">正在定位…</template>
              <template v-else>未取得定位，水印只带时间</template>
            </p>
          </div>
          <GlassButton variant="ghost" size="sm" :disabled="geoBusy" @click="captureGeo">重新定位</GlassButton>
        </div>
        <p class="text-[12px] text-ink-4">{{ sizeText }} · 单张上限 20MB，长边超过 1920 自动压缩</p>
      </div>

    </template>

    <template v-else>
      <div v-if="!queue.length" class="py-8 text-center text-[12.5px] text-ink-4">没有待同步的照片，网络正常时拍完即传</div>
      <div v-else class="space-y-2">
        <div v-for="q in queue" :key="q.id" class="flex items-center gap-2 rounded-[12px] bg-nv-2/60 px-3 py-2">
          <div class="min-w-0 flex-1">
            <div class="truncate text-[12.5px] text-ink-1">
              照片 · {{ q.fileName ?? 'photo.jpg' }}
              <span class="text-ink-4">· {{ projName(String(q.payload.projectId)) }} · {{ catLabel(String(q.payload.category)) }}</span>
            </div>
            <div class="mt-0.5 text-[12px] text-ink-4">
              等待同步 · {{ fmtDate(q.createdAt, 'MM-DD HH:mm') }}
              <span v-if="q.tries" class="text-risk">· 失败 {{ q.tries }} 次</span>
            </div>
          </div>
          <GlassBadge :label="q.tries ? '重试中' : '待上传'" size="xs" :tone="q.tries ? 'risk' : 'warn'" />
        </div>
      </div>
    </template>

    <template #footer>
      <GlassButton variant="ghost" @click="emit('close')">关闭</GlassButton>
      <GlassButton v-if="tab === 'shoot'" variant="primary" :loading="uploading" @click="upload">上传</GlassButton>
      <template v-else-if="queue.length">
        <span class="mr-auto text-[12px] text-ink-4">共 {{ queue.length }} 条待同步</span>
        <GlassButton variant="ghost" @click="clearAll">清空</GlassButton>
        <GlassButton variant="primary" :loading="flushing" :disabled="!online" @click="sync">立即同步</GlassButton>
      </template>
    </template>
  </GlassModal>
</template>