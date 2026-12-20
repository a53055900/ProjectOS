<script setup lang="ts">
/** 项目影像：按分类筛选 + 网格浏览 + 上传 / 删除 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { Camera, MapPin, Trash2, X } from '@lucide/vue'
import { copyText, formatAccuracy, formatCoord, mapUrl } from '@/utils/geo'
import { photoService } from '@/services/photoService'
import { useToast } from '@/composables/useToast'
import { PHOTO_CATEGORY, labelOf, colorOf, type Option } from '@/constants'
import type { Photo, PhotoCategory, Project } from '@/models'
import { resolveUrl, revokeUrl } from '@/database/blob'
import { TODAY } from '@/utils'
import { usePermission } from '@/composables/usePermission'
import { getStoredServerSession } from '@/data/serverSession'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()
const { canEdit } = usePermission()
const session = getStoredServerSession()
const isWorker = session?.role === 'worker'
const employeeId = session?.employeeId ?? ''

const photos = ref<Photo[]>([])
const cat = ref<string>('')
const loading = ref(true)
const error = ref<string | null>(null)
const urls = ref<Record<string, string>>({})
const viewerOpen = ref(false)
const viewerId = ref<string>('')
const fileInput = ref<HTMLInputElement | null>(null)
const uploadCat = ref<PhotoCategory>('during')

const catOptions = computed(() => [{ value: '', label: '全部' }, ...PHOTO_CATEGORY.map((c) => ({ value: c.value, label: c.label }))])
const uploadOptions = PHOTO_CATEGORY as Option<PhotoCategory>[]

const filtered = computed(() =>
  cat.value ? photos.value.filter((p) => p.category === cat.value) : photos.value,
)

const previewUrl = ref<string | undefined>()
watch(viewerId, async (id) => {
  previewUrl.value = undefined
  if (!id) return
  const u = await resolveUrl(id, 'full')
  if (viewerId.value === id) previewUrl.value = u
})

async function loadUrls(list: Photo[]) {
  const todo = list.filter((p) => !urls.value[p.id])
  let i = 0
  const worker = async () => {
    while (i < todo.length) {
      const p = todo[i++]
      if (!p) continue
      const u = await resolveUrl(p.fileId)
      if (u) urls.value[p.id] = u
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
}

async function load() {
  loading.value = true
  error.value = null
  try {
  photos.value = await photoService.byProject(props.projectId)
  await loadUrls(photos.value)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)
/* 顶部切换项目时组件不会重建，必须监听 projectId 重新拉取 */
watch(
  () => props.projectId,
  () => {
    Object.keys(urls.value).forEach((id) => {
      revokeUrl(id)
      delete urls.value[id]
    })
    viewerOpen.value = false
    void load()
  },
)
onUnmounted(() => {
  Object.keys(urls.value).forEach((id) => revokeUrl(id))
})

function pickFile() {
  fileInput.value?.click()
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  await photoService.upload(props.projectId, file, uploadCat.value, { date: TODAY(), employeeId })
  input.value = ''
  await load()
  toast.ok('照片已上传')
}

async function remove(p: Photo) {
  if (isWorker && p.employeeId !== employeeId) return toast.warn('只能删除自己上传的照片')
  await photoService.removePhoto(p.id)
  if (urls.value[p.id]) {
    revokeUrl(p.id)
    delete urls.value[p.id]
  }
  await load()
  toast.ok('照片已删除')
}

function openViewer(p: Photo) {
  viewerId.value = p.id
  viewerOpen.value = true
}

const viewerPhoto = computed(() => photos.value.find((p) => p.id === viewerId.value) ?? null)
function coordOf(p?: Photo | null): string {
  if (!p || typeof p.latitude !== 'number' || typeof p.longitude !== 'number') return ''
  return formatCoord(p.latitude, p.longitude)
}
function accOf(p?: Photo | null): string {
  return formatAccuracy(p?.accuracy)
}
async function copyCoord(p: Photo) {
  const done = await copyText(`${coordOf(p)}${accOf(p) ? ` (${accOf(p)})` : ''}`)
  if (done) toast.ok('坐标已复制')
  else toast.warn('复制失败，请长按选择坐标')
}
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">项目影像</h3>
          <p class="mt-0.5 text-[12px] text-ink-3">{{ photos.length }} 张照片</p>
        </div>
        <div class="flex items-center gap-2">
          <GlassInput v-model="uploadCat" type="text" :options="uploadOptions" size="sm" />
          <GlassButton v-if="canEdit('photo')" variant="primary" size="sm" @click="pickFile">
            <Camera class="h-4 w-4" :stroke-width="2.4" />上传
          </GlassButton>
          <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFile" />
        </div>
      </div>
    </template>

    <div class="mb-3">
      <GlassSegmented v-model="cat" :options="catOptions" size="sm" />
    </div>

    <GlassEmpty v-if="!loading && !filtered.length" text="暂无照片" hint="点击右上角上传现场照片" />

    <div v-else class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
      <div
        v-for="p in filtered"
        :key="p.id"
        class="group relative overflow-hidden rounded-[16px] bg-nv-1"
      >
        <button type="button" class="block w-full" @click="openViewer(p)">
          <img
            v-if="urls[p.id]"
            :src="urls[p.id]"
            class="h-32 w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
            :alt="p.name"
          />
          <div v-else class="grid h-32 w-full place-items-center text-[12px] text-ink-4">加载中…</div>
        </button>
        <span
          class="absolute left-2 top-2 rounded-full px-2 py-0.5 text-[12px] font-medium"
          :style="{ background: (colorOf(PHOTO_CATEGORY, p.category) ?? '#8E8E93') + 'CC', color: '#fff' }"
        >
          {{ labelOf(PHOTO_CATEGORY, p.category) }}
        </span>
        <span
          v-if="p.latitude != null && p.longitude != null"
          class="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[12px] text-white/90 backdrop-blur"
        >
          <MapPin class="h-3 w-3" />已定位
        </span>
        <button
          v-if="canEdit('photo') && (!isWorker || p.employeeId === employeeId)"
          type="button"
          class="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/45 text-white/90 backdrop-blur transition-colors hover:bg-risk/70"
          @click="remove(p)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  </GlassCard>

  <GlassModal :open="viewerOpen" title="照片预览" :subtitle="project.name" width="720px" @close="viewerOpen = false">
    <img v-if="previewUrl" :src="previewUrl" class="w-full rounded-[16px]" :alt="project.name" />
    <div v-if="coordOf(viewerPhoto)" class="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[12px] text-ink-2">
      <span class="inline-flex items-center gap-1 rounded-full bg-nv-2 px-2 py-0.5">
        <MapPin class="h-3.5 w-3.5" />
        {{ coordOf(viewerPhoto) }}<template v-if="accOf(viewerPhoto)">（{{ accOf(viewerPhoto) }}）</template>
      </span>
      <a
        v-if="viewerPhoto && viewerPhoto.latitude != null && viewerPhoto.longitude != null"
        :href="mapUrl(viewerPhoto.latitude, viewerPhoto.longitude, viewerPhoto.name || '照片位置')"
        target="_blank"
        rel="noopener"
        class="rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand hover:bg-brand/15"
      >在地图查看</a>
      <button
        v-if="viewerPhoto"
        type="button"
        class="rounded-full bg-nv-2 px-2 py-0.5 text-ink-2 hover:bg-nv-3"
        @click="copyCoord(viewerPhoto)"
      >复制坐标</button>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="viewerOpen = false">
        <X class="h-4 w-4" />关闭
      </GlassButton>
    </template>
  </GlassModal>
</template>
