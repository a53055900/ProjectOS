<script setup lang="ts">
/**
 * 现场拍照：优先调摄像头，失败回退相册；
 * 拍完在 canvas 上烧录 时间 / 地点 / 经纬度 / 姓名 / 项目 水印。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { Camera, RefreshCw } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  title?: string
  subtitle?: string
  /** 水印行，按顺序画在照片左下 */
  lines: string[]
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'capture', file: File, preview: string): void }>()

const video = ref<HTMLVideoElement | null>(null)
const stream = ref<MediaStream | null>(null)
const cameraError = ref('')
const starting = ref(false)
const shotUrl = ref('')
const shotFile = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

function stopCamera() {
  stream.value?.getTracks().forEach((t) => t.stop())
  stream.value = null
  if (video.value) video.value.srcObject = null
}

async function startCamera() {
  if (stream.value) return
  starting.value = true
  cameraError.value = ''
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('浏览器不支持摄像头调用')
    const s = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1440 }, height: { ideal: 1920 } },
      audio: false,
    })
    stream.value = s
    await nextTick()
    if (video.value) {
      video.value.srcObject = s
      await video.value.play().catch(() => undefined)
    }
  } catch (e) {
    cameraError.value =
      e instanceof Error && e.name === 'NotAllowedError'
        ? '摄像头权限被拒绝，可点「从相册选择」拍照'
        : '摄像头不可用，可点「从相册选择」拍照'
  } finally {
    starting.value = false
  }
}

/** 把画面 + 水印合成一张 jpg */
async function compose(source: HTMLVideoElement | HTMLImageElement): Promise<File> {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
  const maxW = 1280
  const scale = Math.min(1, maxW / (sw || maxW))
  const w = Math.round((sw || 720) * scale)
  const h = Math.round((sh || 960) * scale)

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas 初始化失败')
  ctx.drawImage(source, 0, 0, w, h)

  const pad = Math.round(w * 0.035)
  const fs = Math.max(12, Math.round(w * 0.026))
  const lineH = Math.round(fs * 1.5)
  const lines = props.lines.filter(Boolean)
  const boxH = pad * 2 + lineH * lines.length

  const grad = ctx.createLinearGradient(0, h - boxH * 1.6, 0, h)
  grad.addColorStop(0, 'rgba(0,0,0,0)')
  grad.addColorStop(0.45, 'rgba(0,0,0,0.55)')
  grad.addColorStop(1, 'rgba(0,0,0,0.78)')
  ctx.fillStyle = grad
  ctx.fillRect(0, h - boxH * 1.6, w, boxH * 1.6)

  ctx.textBaseline = 'top'
  let y = h - boxH + pad
  lines.forEach((text, i) => {
    ctx.font = `${i === 0 ? '600 ' : ''}${i === 0 ? fs + 2 : fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.fillStyle = i === 0 ? '#ffffff' : 'rgba(255,255,255,0.92)'
    ctx.fillText(text, pad, y, w - pad * 2)
    y += lineH
  })

  // 右上角加一条品牌条，避免照片被挪用到别的用途
  ctx.fillStyle = 'rgba(0,0,0,0.45)'
  ctx.font = `600 ${Math.round(fs * 0.9)}px -apple-system, "PingFang SC", sans-serif`
  const tag = '弱电项目工作台 · 现场签到'
  const tw = ctx.measureText(tag).width + pad
  ctx.fillRect(w - tw - pad * 0.6, pad * 0.6, tw, fs * 2)
  ctx.fillStyle = '#fff'
  ctx.fillText(tag, w - tw + pad * 0.4, pad * 0.6 + fs * 0.45)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
  if (!blob) throw new Error('生成照片失败')
  const name = `签到-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.jpg`
  return new File([blob], name, { type: 'image/jpeg' })
}

async function takeShot() {
  if (!video.value || !video.value.videoWidth) return
  shotFile.value = await compose(video.value)
  shotUrl.value = URL.createObjectURL(shotFile.value)
  stopCamera()
}

function pickFile() {
  fileInput.value?.click()
}
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  const img = new Image()
  const url = URL.createObjectURL(f)
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('图片读取失败'))
    img.src = url
  })
  shotFile.value = await compose(img)
  URL.revokeObjectURL(url)
  shotUrl.value = URL.createObjectURL(shotFile.value)
  stopCamera()
}

function retake() {
  if (shotUrl.value) URL.revokeObjectURL(shotUrl.value)
  shotUrl.value = ''
  shotFile.value = null
  void startCamera()
}

function useShot() {
  if (!shotFile.value) return
  emit('capture', shotFile.value, shotUrl.value)
}

function close() {
  stopCamera()
  if (shotUrl.value) URL.revokeObjectURL(shotUrl.value)
  shotUrl.value = ''
  shotFile.value = null
  emit('close')
}

watch(
  () => props.open,
  (v) => {
    if (v) {
      shotUrl.value = ''
      shotFile.value = null
      void startCamera()
    } else stopCamera()
  },
)
onBeforeUnmount(stopCamera)

const canShoot = computed(() => Boolean(video.value) || Boolean(stream.value))
</script>

<template>
  <GlassModal :open="open" :title="title ?? '现场拍照'" :subtitle="subtitle" width="820px" @close="close">
    <div class="space-y-3">
      <div v-if="!shotUrl" class="relative overflow-hidden rounded-[16px] bg-black/85" style="aspect-ratio: 3 / 4">
        <video ref="video" playsinline muted class="h-full w-full object-cover" />
        <div v-if="cameraError" class="absolute inset-0 grid place-items-center px-6 text-center text-[13px] text-white/85">
          {{ cameraError }}
        </div>
        <div v-else-if="starting" class="absolute inset-0 grid place-items-center text-[13px] text-white/70">正在打开摄像头…</div>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-8">
          <p class="truncate text-[11px] text-white/85">{{ lines[0] }}</p>
          <p class="truncate text-[10.5px] text-white/70">{{ lines[1] }}</p>
        </div>
      </div>

      <div v-else class="overflow-hidden rounded-[16px] bg-black/85">
        <img :src="shotUrl" class="max-h-[62vh] w-full object-contain" alt="签到照片" />
      </div>

      <input ref="fileInput" type="file" accept="image/*" capture="environment" class="hidden" @change="onFile" />
    </div>

    <template #footer>
      <div class="flex gap-2.5">
        <GlassButton v-if="!shotUrl" variant="ghost" block @click="pickFile">从相册选择</GlassButton>
        <GlassButton v-if="!shotUrl" variant="primary" block :disabled="!canShoot" @click="takeShot">
          <template #icon><Camera class="h-4 w-4" /></template>拍照
        </GlassButton>
        <GlassButton v-if="shotUrl" variant="ghost" block @click="retake">
          <template #icon><RefreshCw class="h-4 w-4" /></template>重拍
        </GlassButton>
        <GlassButton v-if="shotUrl" variant="primary" block @click="useShot">用这张签到</GlassButton>
      </div>
    </template>
  </GlassModal>
</template>