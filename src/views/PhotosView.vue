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
import { photoService } from '@/services/photoService'
import { db } from '@/database'
import { resolveUrl, revokeUrl } from '@/database/blob'
import { PHOTO_CATEGORY, labelOf, colorOf } from '@/constants'
import { fmtDate } from '@/utils'
import type { Photo, PhotoCategory } from '@/models'
import { Camera, Plus, Search, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { projOptions } = useLookups()
const { ok, err } = useToast()
const route = useRoute()

const photos = ref<Photo[]>([])
const loading = ref(true)
const keyword = ref('')
const cat = ref<PhotoCategory | 'all'>('all')
const sel = ref<string>(app.settings.currentProjectId)
const urls = ref<Record<string, string>>({})
const viewId = ref<string>('')
const uploadOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)
const catOpts = computed(() => [{ value: 'all', label: '全部分类' }, ...PHOTO_CATEGORY])

watch(sel, (v) => void app.setCurrentProject(v))

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return photos.value.filter((p) => {
    const okCat = cat.value === 'all' || p.category === cat.value
    const okKey = !k || p.name.toLowerCase().includes(k) || p.date.includes(k)
    return okCat && okKey
  })
})

async function loadUrls(list: Photo[]) {
  Object.keys(urls.value).forEach((id) => {
    revokeUrl(urls.value[id]!)
    delete urls.value[id]
  })
  for (const p of list) {
    const u = await resolveUrl(p.fileId)
    if (u) urls.value[p.id] = u
  }
}

async function load() {
  loading.value = true
  const all = await db.photos.toArray()
  const list = pid.value ? all.filter((p) => p.projectId === pid.value) : all
  photos.value = list.sort((a, b) => b.date.localeCompare(a.date))
  await loadUrls(photos.value)
  loading.value = false
}

onMounted(() => {
  void load()
  if (route.query.new === '1') uploadOpen.value = true
})

onUnmounted(() => {
  Object.keys(urls.value).forEach((id) => revokeUrl(urls.value[id]!))
})

/* ----- 上传 ----- */
const fileInput = ref<HTMLInputElement | null>(null)
const upFile = ref<File | null>(null)
const upCat = ref<string>('during')
const upProj = ref<string>(pid.value || app.projects[0]?.id || '')
const upPreview = ref<string>('')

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
  await photoService.upload(upProj.value, upFile.value, upCat.value as Photo['category'], {})
  ok('照片已上传')
  uploadOpen.value = false
  upFile.value = null
  if (upPreview.value) URL.revokeObjectURL(upPreview.value)
  upPreview.value = ''
  await load()
}

async function removePhoto(p: Photo) {
  await photoService.removePhoto(p.id)
  if (urls.value[p.id]) {
    revokeUrl(urls.value[p.id]!)
    delete urls.value[p.id]
  }
  ok('已删除')
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="照片总览" :subtitle="`共 ${photos.length} 张照片`">
      <template #actions>
        <GlassButton variant="primary" size="sm" @click="uploadOpen = true">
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
        <div v-else class="grid h-full place-items-center text-ink-4"><Camera class="h-6 w-6" /></div>

        <span class="absolute left-1.5 top-1.5">
          <GlassBadge :label="labelOf(PHOTO_CATEGORY, p.category)" :color="colorOf(PHOTO_CATEGORY, p.category)" size="xs" />
        </span>
        <button
          type="button"
          class="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100"
          @click.stop="removePhoto(p)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 to-transparent px-2 pb-1.5 pt-4">
          <p class="truncate text-[11px] text-white/90">{{ fmtDate(p.date) }}</p>
        </div>
      </div>
    </div>

    <!-- 放大 -->
    <GlassModal :open="!!viewId" title="照片预览" width="520px" @close="viewId = ''">
      <img v-if="viewId && urls[viewId]" :src="urls[viewId]" class="max-h-[60vh] w-full rounded-[14px] object-contain" />
      <template #footer>
        <GlassButton variant="ghost" block @click="viewId = ''">关闭</GlassButton>
      </template>
    </GlassModal>

    <!-- 上传 -->
    <GlassSheet :open="uploadOpen" title="上传照片" subtitle="选择照片与归属项目" @close="uploadOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="upProj" label="归属项目" :options="projOptions()" />
        <GlassInput v-model="upCat" label="分类" :options="PHOTO_CATEGORY" />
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
