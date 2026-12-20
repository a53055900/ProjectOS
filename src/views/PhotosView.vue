<script setup lang="ts">
/** 照片总览（全局版）：跨项目照片网格 + 筛选 + 上传 + 删除 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { getStoredServerSession } from '@/data/serverSession'
import { photoService } from '@/services/photoService'
import { db } from '@/database'
import { resolveUrl, revokeUrl } from '@/database/blob'
import { PHOTO_CATEGORY, labelOf, colorOf } from '@/constants'
import { download, fmtDate } from '@/utils'
import type { Photo, PhotoCategory } from '@/models'
import { Camera, MapPin, Plus, Search, Trash2 } from '@lucide/vue'
import { captureLocation, cachedLocation, copyText, formatAccuracy, formatCoord, mapUrl, type GeoPoint } from '@/utils/geo'
import { cmpText } from '@/utils/sort'

const app = useAppStore()
const { projOptions } = useLookups()
const { ok, err } = useToast()
const { canEdit } = usePermission()
const route = useRoute()
const session = getStoredServerSession()
const isWorker = session?.role === 'worker'
const employeeId = session?.employeeId ?? ''

const photos = ref<Photo[]>([])
const loading = ref(true)
const keyword = ref('')
const cat = ref<PhotoCategory | 'all'>('all')
const sel = ref<string>(app.settings.currentProjectId)
const urls = ref<Record<string, string>>({})
const failed = ref<Set<string>>(new Set())
const viewId = ref<string>('')
const uploadOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)
const catOpts = computed(() => [{ value: 'all', label: '全部分类' }, ...PHOTO_CATEGORY])

/* ----- 上传 ----- */
const fileInput = ref<HTMLInputElement | null>(null)
const upFile = ref<File | null>(null)
const upCat = ref<string>('during')
const upProj = ref<string>(pid.value || app.projects[0]?.id || '')
const upPreview = ref<string>('')

/* ----- 上传定位（水印 + 记录都要） ----- */
const upGeo = ref<GeoPoint | null>(null)
const geoBusy = ref(false)
async function refreshGeo() {
  if (geoBusy.value) return
  geoBusy.value = true
  const cached = cachedLocation()
  if (cached) upGeo.value = cached
  const got = await captureLocation()
  upGeo.value = got ?? upGeo.value
  geoBusy.value = false
}

watch(uploadOpen, (v) => {
  if (!v) return
  upGeo.value = cachedLocation()
  void refreshGeo()
})


watch(sel, (v) => {
  void app.setCurrentProject(v)
  if (!uploadOpen.value && v) upProj.value = v
  void load()
})

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return photos.value.filter((p) => {
    const okCat = cat.value === 'all' || p.category === cat.value
    const okKey = !k || p.name.toLowerCase().includes(k) || p.date.includes(k)
    return okCat && okKey
  })
})

/** 并发拉取缩略图地址：已缓存的不重复请求，最多 4 个并发 */
/* 大图单独取，列表只走缩略图，避免一屏几十张原图 */
const previewUrl = ref<string | undefined>()
watch(viewId, async (id) => {
  previewUrl.value = undefined
  if (!id) return
  const u = await resolveUrl(id, 'full')
  if (viewId.value === id) previewUrl.value = u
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
  photos.value = []
  const all = await db.photos.toArray()
  const list = pid.value ? all.filter((p) => p.projectId === pid.value) : all
  photos.value = list.sort((a, b) => cmpText(b.date, a.date))
  failed.value = new Set()
  await loadUrls(photos.value)
  failed.value = new Set(photos.value.filter((p) => !urls.value[p.id]).map((p) => p.id))
  loading.value = false
}

onMounted(() => {
  void load()
  if (route.query.new === '1') uploadOpen.value = true
})

onUnmounted(() => {
  Object.keys(urls.value).forEach((id) => revokeUrl(id))
})

function pickFile() {
  fileInput.value?.click()
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0] ?? null
  upFile.value = f
  if (upPreview.value) URL.revokeObjectURL(upPreview.value)
  upPreview.value = f ? URL.createObjectURL(f) : ''
}
async function submitUpload() {
  if (!upFile.value) return err('请先选择照片')
  if (!upProj.value) return err('请选择归属项目')
  if (upFile.value.size > 20 * 1024 * 1024) return err('照片超过 20MB，请压缩后再传')
  try {
    await photoService.upload(upProj.value, upFile.value, upCat.value as Photo['category'], {
      employeeId,
      lat: upGeo.value?.lat,
      lng: upGeo.value?.lng,
      accuracy: upGeo.value?.accuracy,
    })
    const heic = /heic|heif/i.test(upFile.value.name) || /heic|heif/i.test(upFile.value.type)
    ok(heic ? '照片已上传，服务器已自动转换为通用格式' : '照片已上传')
  } catch (e) {
    err('照片上传失败：' + (e instanceof Error ? e.message : String(e)))
    return
  }
  uploadOpen.value = false
  upFile.value = null
  if (upPreview.value) URL.revokeObjectURL(upPreview.value)
  upPreview.value = ''
  await load()
}

const curIndex = computed(() => filtered.value.findIndex((p) => p.id === viewId.value))
const curPhoto = computed(() => filtered.value.find((p) => p.id === viewId.value) ?? null)
function coordOf(p: Photo): string {
  if (typeof p.latitude !== 'number' || typeof p.longitude !== 'number') return ''
  return formatCoord(p.latitude, p.longitude)
}
function accOf(p: Photo): string {
  return formatAccuracy(p.accuracy)
}
async function copyCoord(p: Photo) {
  const text = `${coordOf(p)}${accOf(p) ? ` (${accOf(p)})` : ''}`
  const done = await copyText(text)
  if (done) ok('坐标已复制')
  else err('复制失败，请长按选择坐标')
}

function projLabel(id: string) {
  return app.projects.find((x) => x.id === id)?.name ?? '未归属项目'
}
function stepPhoto(delta: number) {
  const list = filtered.value
  if (!list.length) return
  const i = curIndex.value
  const next = (i + delta + list.length) % list.length
  const target = list[next]
  if (target) viewId.value = target.id
}
function downloadPhoto() {
  const p = curPhoto.value
  const u = p ? urls.value[p.id] : ''
  if (!p || !u) return
  void fetch(u).then((r) => r.blob()).then((b) => download(p.name || 'photo.jpg', b, 'image/jpeg'))
}

async function removePhoto(p: Photo) {
  if (isWorker && p.employeeId !== employeeId) return err('只能删除自己上传的照片')
  await photoService.removePhoto(p.id)
  if (urls.value[p.id]) {
    revokeUrl(p.id)
    delete urls.value[p.id]
  }
  photos.value = photos.value.filter((photo) => photo.id !== p.id)
  if (viewId.value === p.id) viewId.value = ''
  ok('已删除')
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 sm:px-1 sm:pb-6">
    <PageHeader title="照片总览" :subtitle="`共 ${photos.length} 张照片`">
      <template #actions>
        <GlassButton v-if="canEdit('photo')" variant="primary" size="sm" @click="uploadOpen = true">
          <Plus class="h-4 w-4" :stroke-width="2.4" />上传照片
        </GlassButton>
      </template>
    </PageHeader>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[150px] flex-1">
          <GlassInput v-model="sel" size="sm" :options="projOpts">
            <template #icon><Camera class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassInput v-model="cat" size="sm" :options="catOpts" />
        <div class="min-w-[160px] flex-1">
          <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索照片名 / 日期">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
      </div>
    </GlassCard>

    <GlassEmpty v-if="!filtered.length && !loading" text="没有照片" hint="调整筛选项或上传照片" />

    <div v-else class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
      <div
        v-for="p in filtered"
        :key="p.id"
        class="group relative aspect-square cursor-pointer overflow-hidden rounded-[16px] bg-nv-2 ring-1 ring-nv-line transition-transform active:scale-[0.98]"
        @click="viewId = p.id"
      >
        <img v-if="urls[p.id]" :src="urls[p.id]" class="h-full w-full object-cover" />
        <div v-else-if="failed.has(p.id)" class="grid h-full place-items-center gap-1 text-ink-4">
          <Camera class="h-6 w-6" />
          <span class="text-[12px]">图片不可用</span>
        </div>
        <div v-else class="h-full w-full animate-pulse bg-nv-3" />

        <span class="absolute left-1.5 top-1.5">
          <GlassBadge :label="labelOf(PHOTO_CATEGORY, p.category)" :color="colorOf(PHOTO_CATEGORY, p.category)" size="xs" />
        </span>
        <button
          v-if="canEdit('photo') && (!isWorker || p.employeeId === employeeId)"
          type="button"
          class="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100"
          @click.stop="removePhoto(p)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-5">
          <p v-if="!sel" class="truncate text-[12px] font-medium text-white/95">{{ projLabel(p.projectId) }}</p>
          <span class="t-num inline-block rounded-full bg-black/45 px-1.5 py-px text-[12px] font-medium text-white/90">{{ fmtDate(p.date) }}</span>
        </div>
      </div>
    </div>

    <!-- 放大 -->
    <GlassModal :open="!!viewId" title="照片预览" :subtitle="curPhoto ? `${projLabel(curPhoto.projectId)} · ${fmtDate(curPhoto.date)}` : ''" width="720px" @close="viewId = ''">
      <div class="relative grid place-items-center rounded-[16px] bg-black/45 p-2">
        <img v-if="previewUrl" :src="previewUrl" class="max-h-[62vh] w-full rounded-[12px] object-contain" />
        <button
          v-if="filtered.length > 1"
          type="button"
          class="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white/90 hover:bg-black/65"
          @click="stepPhoto(-1)"
        >
          ‹
        </button>
        <button
          v-if="filtered.length > 1"
          type="button"
          class="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white/90 hover:bg-black/65"
          @click="stepPhoto(1)"
        >
          ›
        </button>
      </div>
      <p v-if="curPhoto" class="mt-2 truncate text-center text-[12px] text-ink-3">{{ curPhoto.name }}</p>
      <div v-if="curPhoto && coordOf(curPhoto)" class="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[12px] text-ink-2">
        <span class="inline-flex items-center gap-1 rounded-full bg-nv-2 px-2 py-0.5">
          <MapPin class="h-3.5 w-3.5" />
          {{ coordOf(curPhoto) }}<template v-if="accOf(curPhoto)">（{{ accOf(curPhoto) }}）</template>
        </span>
        <a
          v-if="curPhoto.latitude != null && curPhoto.longitude != null"
          :href="mapUrl(curPhoto.latitude, curPhoto.longitude, curPhoto.name || '照片位置')"
          target="_blank"
          rel="noopener"
          class="rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand hover:bg-brand/15"
        >在地图查看</a>
        <button
          v-if="coordOf(curPhoto)"
          type="button"
          class="rounded-full bg-nv-2 px-2 py-0.5 text-ink-2 hover:bg-nv-3"
          @click="copyCoord(curPhoto)"
        >复制坐标</button>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="viewId = ''">关闭</GlassButton>
          <GlassButton variant="primary" block @click="downloadPhoto">下载原图</GlassButton>
        </div>
      </template>
    </GlassModal>

    <!-- 上传 -->
    <GlassSheet :open="uploadOpen" title="上传照片" subtitle="选择照片与归属项目" @close="uploadOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="upProj" label="归属项目" :options="projOptions()" />
        <GlassInput v-model="upCat" label="分类" :options="PHOTO_CATEGORY" />
        <div class="flex items-center justify-between gap-2 rounded-[14px] border border-nv-line bg-nv-1 px-3 py-2.5">
          <div class="min-w-0">
            <p class="flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
              <MapPin class="h-3.5 w-3.5" />
              照片定位<template v-if="upGeo">（{{ formatAccuracy(upGeo.accuracy) || '已获取' }}）</template>
            </p>
            <p class="mt-0.5 truncate text-[12px] text-ink-3">
              <template v-if="geoBusy && !upGeo">正在获取当前位置…</template>
              <template v-else-if="upGeo">{{ formatCoord(upGeo.lat, upGeo.lng) }}</template>
              <template v-else>未取得定位，水印将只带时间（可点右侧重试）</template>
            </p>
          </div>
          <GlassButton variant="ghost" size="sm" :disabled="geoBusy" @click="refreshGeo">重新获取</GlassButton>
        </div>
        <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFile" />
        <button
          type="button"
          class="focus-ring flex w-full items-center justify-center gap-2 rounded-[16px] border border-dashed border-nv-line bg-nv-1 py-6 text-[13px] text-ink-2 transition-colors hover:bg-nv-3"
          @click="pickFile"
        >
          <Camera class="h-4 w-4" />{{ upFile ? upFile.name : '点击选择照片' }}
        </button>
        <img v-if="upPreview" :src="upPreview" class="mx-auto max-h-40 rounded-[12px] object-contain" />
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
