<script setup lang="ts">
/**
 * 签到打卡：外出员工上下班签到，自动取定位，拍照带时间/地点水印。
 * 员工看到自己的打卡面板；管理员看到当天全员考勤与明细。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import CameraCapture from '@/components/common/CameraCapture.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useGeo } from '@/composables/useGeo'
import { useAppStore } from '@/stores/app'
import { getStoredServerSession } from '@/data/serverSession'
import { checkInService, checkinToday } from '@/services/checkinService'
import { enqueueCheckin } from '@/data/fieldQueue'
import { amapRouteUrl, formatDistance, trailDistance } from '@/utils/geo'
import { saveBlob, resolveUrl, revokeUrl } from '@/database/blob'
import { fmtDate } from '@/utils'
import { Camera, LogIn, LogOut, MapPin, RefreshCw } from '@lucide/vue'
import type { CheckIn, CheckInKind } from '@/models'
import { cmpText } from '@/utils/sort'

const { employees, empName, projName, projOptions } = useLookups()
const { ok, err } = useToast()
const app = useAppStore()
const geo = useGeo()
const session = getStoredServerSession()

const isWorker = session?.role === 'worker'
const myId = session?.employeeId ?? ''

const loading = ref(true)
const submitting = ref(false)
const state = ref<Awaited<ReturnType<typeof checkInService.todayState>> | null>(null)
const myRecent = ref<CheckIn[]>([])

/** 今日轨迹：当天所有打卡点按时间串起来，用来看「今天到底跑了哪几个地方」 */
const todayTrail = computed(() => {
  const today = checkinToday()
  const pts = myRecent.value
    .filter((r) => r.date === today && Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
    .slice()
    .sort((a, b) => a.at.localeCompare(b.at))
  const total = trailDistance(pts.map((p) => ({ lat: p.latitude, lng: p.longitude })))
  return {
    points: pts,
    total,
    mapUrl: amapRouteUrl(pts.map((p) => ({ lat: p.latitude, lng: p.longitude, name: p.address || timeOf(p.at) }))),
  }
})
const thumbs = ref<Record<string, string>>({})
const captureOpen = ref(false)
const pendingKind = ref<CheckInKind>('in')
const remark = ref('')
const projectId = ref(app.settings.currentProjectId || '')

/* 管理视角 */
const adminDate = ref(checkinToday())
const adminRows = ref<CheckIn[]>([])
const adminLoading = ref(false)

/* 记录详情 */
const detail = ref<CheckIn | null>(null)
const detailUrl = ref('')

/** 明细里的「这名员工当天跑了哪几个点」——管理视角也能核对路线，不必登录成他本人 */
const detailTrail = computed(() => {
  const cur = detail.value
  if (!cur) return { points: [] as CheckIn[], total: 0, mapUrl: '' }
  const pts = adminRows.value
    .filter((r) => r.employeeId === cur.employeeId && r.date === cur.date && Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
    .slice()
    .sort((a, b) => a.at.localeCompare(b.at))
  return {
    points: pts,
    total: trailDistance(pts.map((p) => ({ lat: p.latitude, lng: p.longitude }))),
    mapUrl: pts.length >= 2 ? amapRouteUrl(pts.map((p) => ({ lat: p.latitude, lng: p.longitude, name: p.address || timeOf(p.at) }))) : '',
  }
})

const now = ref(new Date())
let timer = 0

const nextKind = computed<CheckInKind>(() => state.value?.next ?? 'in')
const done = computed(() => state.value?.done ?? false)
const workMinutes = computed(() => {
  const i = state.value?.checkIn?.at
  const o = state.value?.checkOut?.at
  if (!i) return 0
  const end = o ? new Date(o) : now.value
  return Math.max(0, Math.round((end.getTime() - new Date(i).getTime()) / 60000))
})
const workText = computed(() => {
  const m = workMinutes.value
  return `${Math.floor(m / 60)} 小时 ${String(m % 60).padStart(2, '0')} 分`
})

const clock = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
)
const dayText = computed(() => {
  const d = now.value
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${week}`
})

function timeOf(iso?: string | null) {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const captureLines = computed(() => {
  const g = geo.data.value
  const kindText = pendingKind.value === 'in' ? '上班签到' : '下班签到'
  const named = empName(myId)
  const who = named !== '—' ? named : session?.username || '员工'
  const proj = projName(projectId.value) !== '—' ? projName(projectId.value) : ''
  const where = g?.address ?? '定位中'
  const coord = g ? `经纬度 ${g.lat}, ${g.lng}（精度 ${g.accuracy} 米）` : ''
  return [
    `${who} · ${kindText}${proj ? ' · ' + proj : ''}`,
    `${now.value.toLocaleString('zh-CN', { hour12: false })}`,
    where,
    coord,
  ]
})

async function loadThumb(id?: string) {
  if (!id || thumbs.value[id]) return
  const u = await resolveUrl(id)
  if (u) thumbs.value[id] = u
}

async function loadMine() {
  if (!myId) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    state.value = await checkInService.todayState(myId)
    myRecent.value = await checkInService.ofEmployee(myId, 40)
    for (const r of myRecent.value.slice(0, 20)) await loadThumb(r.photoId)
  } catch (e) {
    err('打卡记录加载失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    loading.value = false
  }
}

async function loadAdmin() {
  adminLoading.value = true
  try {
    adminRows.value = await checkInService.ofDate(adminDate.value)
    for (const r of adminRows.value) await loadThumb(r.photoId)
  } catch (e) {
    err('考勤加载失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    adminLoading.value = false
  }
}

onMounted(async () => {
  timer = window.setInterval(() => (now.value = new Date()), 1000)
  if (isWorker) await geo.locate()
  await loadMine()
  if (!isWorker) await loadAdmin()
})
onUnmounted(() => window.clearInterval(timer))

async function startCheckIn(kind: CheckInKind) {
  if (!myId) return err('当前账号没有绑定员工档案，无法签到')
  if (!geo.data.value) {
    const g = await geo.locate()
    if (!g) return err(geo.error.value || '还没有定位，请先开启定位')
  }
  pendingKind.value = kind
  remark.value = ''
  captureOpen.value = true
}

async function onCaptured(file: File) {
  captureOpen.value = false
  if (!geo.data.value) return err('定位丢失，请重新签到')
  submitting.value = true
  try {
    const photoId = await saveBlob(file)
    const at = new Date()
    const body = {
      employeeId: myId,
      kind: pendingKind.value,
      projectId: projectId.value || undefined,
      date: checkinToday(),
      at: at.toISOString(),
      latitude: geo.data.value.lat,
      longitude: geo.data.value.lng,
      accuracy: geo.data.value.accuracy,
      address: geo.data.value.address,
      photoId,
      remark: remark.value.trim() || undefined,
      device: navigator.userAgent.slice(0, 120),
    }
    try {
      await checkInService.create(body)
      ok(pendingKind.value === 'in' ? '上班签到成功' : '下班签到成功')
    } catch (submitError) {
      // 断网/服务端不可达：打卡时点与坐标已经固定，先入本地队列，联网后自动补传
      await enqueueCheckin(body as unknown as Record<string, unknown>)
      ok('已保存到待补传', '当前网络不通，打卡记录（含定位与时间）已存在本机，联网后自动上传')
      void submitError
    }
    await loadMine()
  } catch (e) {
    err('签到提交失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    submitting.value = false
  }
}

async function openDetail(r: CheckIn) {
  detail.value = r
  detailUrl.value = ''
  if (r.photoId) {
    const u = await resolveUrl(r.photoId)
    if (u) detailUrl.value = u
  }
}
function mapUrl(r: CheckIn) {
  return `https://uri.amap.com/marker?position=${r.longitude},${r.latitude}&name=${encodeURIComponent(
    `${empName(r.employeeId)} ${r.kind === 'in' ? '上班' : '下班'}签到`,
  )}&coordinate=gaode&callnative=1`
}

function workSpan(s: { in?: CheckIn; out?: CheckIn }) {
  if (!s.in || !s.out) return '—'
  const m = Math.max(0, Math.round((new Date(s.out.at).getTime() - new Date(s.in.at).getTime()) / 60000))
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

function kindText(k: CheckInKind) {
  return k === 'in' ? '上班' : k === 'out' ? '下班' : '补签'
}
function kindColor(k: CheckInKind) {
  return k === 'in' ? '#30A46C' : k === 'out' ? '#0A84FF' : '#9A6B15'
}

/* 管理视角：按员工聚合 */
const adminSummary = computed(() => {
  const map = new Map<string, { id: string; name: string; in?: CheckIn; out?: CheckIn; last?: CheckIn }>()
  for (const r of adminRows.value) {
    const cur = map.get(r.employeeId) ?? { id: r.employeeId, name: empName(r.employeeId) }
    if (r.kind === 'in' && !cur.in) cur.in = r
    if (r.kind === 'out') cur.out = r
    cur.last = r
    map.set(r.employeeId, cur)
  }
  return [...map.values()].sort((a, b) => cmpText(a.name, b.name))
})
const activeStaff = computed(() => employees.value.filter((e) => e.status !== 'off'))
const checkedIds = computed(() => new Set(adminRows.value.map((r) => r.employeeId)))
const absentStaff = computed(() => activeStaff.value.filter((e) => !checkedIds.value.has(e.id)))

const adminStats = computed(() => ({
  should: activeStaff.value.length,
  done: adminSummary.value.length,
  inOnly: adminSummary.value.filter((s) => s.in && !s.out).length,
  absent: absentStaff.value.length,
}))

onUnmounted(() => {
  Object.keys(thumbs.value).forEach((id) => revokeUrl(id))
  if (detailUrl.value) URL.revokeObjectURL(detailUrl.value)
})
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 sm:px-1 sm:pb-6">
    <PageHeader title="签到打卡" :subtitle="isWorker ? '外出施工上下班签到，自动记录定位与现场照片' : '全员考勤与现场签到明细'">
      <template #actions>
        <GlassButton variant="ghost" size="sm" @click="geo.locate()">
          <template #icon><RefreshCw class="h-4 w-4" /></template>重新定位
        </GlassButton>
      </template>
    </PageHeader>

    <!-- ================= 员工：打卡面板 ================= -->
    <template v-if="isWorker">
      <GlassCard padding="lg" class="mb-3">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p class="text-[12px] text-ink-3">{{ dayText }}</p>
            <p class="t-num mt-1 text-[34px] font-semibold leading-none text-ink-1">{{ clock }}</p>
            <p class="mt-2 flex items-start gap-1.5 text-[12px]" :class="geo.data.value ? 'text-ok' : 'text-warn'">
              <MapPin class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span class="min-w-0 flex-1 break-words leading-[1.45] sm:max-w-[460px]">
                {{ geo.loading.value ? '正在获取定位…' : geo.data.value ? geo.data.value.address : geo.error.value || '尚未定位' }}
              </span>
              <span v-if="geo.data.value" class="text-ink-3">· 精度 {{ geo.data.value.accuracy }} 米</span>
            </p>
          </div>
          <div class="flex items-center gap-6">
            <div class="text-center">
              <p class="text-[12px] text-ink-3">上班</p>
              <p class="t-num text-[18px] font-semibold text-ink-1">{{ timeOf(state?.checkIn?.at) }}</p>
            </div>
            <div class="text-center">
              <p class="text-[12px] text-ink-3">下班</p>
              <p class="t-num text-[18px] font-semibold text-ink-1">{{ timeOf(state?.checkOut?.at) }}</p>
            </div>
            <div class="text-center">
              <p class="text-[12px] text-ink-3">今日工时</p>
              <p class="t-num text-[18px] font-semibold text-accent">{{ state?.checkIn ? workText : '—' }}</p>
            </div>
          </div>
        </div>

        <div class="mt-5 flex flex-wrap items-end gap-3">
          <div class="w-[240px]">
            <GlassInput v-model="projectId" size="md" label="所在项目（可空）" :options="[{ value: '', label: '不关联项目' }, ...projOptions()]" />
          </div>
          <div class="min-w-[200px] flex-1">
            <GlassInput v-model="remark" size="md" placeholder="外出事由 / 备注（选填）" />
          </div>
          <GlassButton
            :variant="done ? 'secondary' : 'primary'"
            size="lg"
            :disabled="submitting || done"
            @click="startCheckIn(nextKind)"
          >
            <template #icon>
              <LogIn v-if="nextKind === 'in'" class="h-4 w-4" />
              <LogOut v-else class="h-4 w-4" />
            </template>
            {{ done ? '今日已完成打卡' : nextKind === 'in' ? '上班签到 · 拍照' : '下班签到 · 拍照' }}
          </GlassButton>
        </div>
        <p class="mt-2.5 text-[12px] text-ink-4">
          签到会自动读取手机定位并调起相机，照片左下角烧录「姓名 · 时间 · 地点 · 经纬度」，拍完即上传，不能从相册导入旧照片。
        </p>
      </GlassCard>

      <GlassCard v-if="todayTrail.points.length >= 2" padding="lg" class="mb-3">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="t-display text-[15px] font-semibold text-ink-1">今日现场轨迹</h3>
              <p class="mt-0.5 text-[12px] text-ink-3">{{ todayTrail.points.length }} 个打卡点 · 累计移动 {{ formatDistance(todayTrail.total) }}</p>
            </div>
            <a v-if="todayTrail.mapUrl" :href="todayTrail.mapUrl" target="_blank" rel="noopener" class="text-[12px] text-accent underline-offset-2 hover:underline">在高德地图查看</a>
          </div>
        </template>
        <ol class="relative ml-1.5 border-l border-glass-line pl-4">
          <li v-for="(p, i) in todayTrail.points" :key="p.id" class="relative pb-3 last:pb-0">
            <span class="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-nv-1" :class="i === 0 ? 'bg-ok' : i === todayTrail.points.length - 1 ? 'bg-accent' : 'bg-ink-4'"></span>
            <p class="text-[12.5px] font-medium text-ink-1">{{ timeOf(p.at) }} · {{ kindText(p.kind) }}<span class="ml-1.5 font-normal text-ink-4">{{ projName(p.projectId) }}</span></p>
            <p class="mt-0.5 truncate text-[12px] text-ink-3">{{ p.address || `${p.latitude}, ${p.longitude}` }}</p>
          </li>
        </ol>
        <p class="mt-1 text-[12px] text-ink-4">距离按打卡点直线累加，不含绕行；精度受定位质量影响，仅用于核对出勤范围</p>
      </GlassCard>

      <GlassCard padding="lg">
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="t-display text-[15px] font-semibold text-ink-1">我的打卡记录</h3>
            <span class="text-[12px] text-ink-3">近 40 条</span>
          </div>
        </template>
        <GlassEmpty v-if="!myRecent.length && !loading" text="还没有打卡记录" hint="点上面的「上班签到」开始" />
        <div v-else class="grid gap-2.5">
          <button
            v-for="r in myRecent"
            :key="r.id"
            type="button"
            class="flex items-center gap-3 rounded-[16px] bg-nv-1 p-3 text-left transition-colors hover:bg-nv-3"
            @click="openDetail(r)"
          >
            <img v-if="thumbs[r.photoId ?? '']" :src="thumbs[r.photoId ?? '']" class="h-14 w-14 shrink-0 rounded-[12px] object-cover" alt="" />
            <span v-else class="grid h-14 w-14 shrink-0 place-items-center rounded-[12px] bg-nv-2 text-ink-4"><Camera class="h-5 w-5" /></span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <GlassBadge :label="kindText(r.kind)" :color="kindColor(r.kind)" size="xs" />
                <span class="t-num text-[13px] font-medium text-ink-1">{{ r.date }} {{ timeOf(r.at) }}</span>
                <span v-if="r.accuracy" class="text-[12px] text-ink-4">精度 {{ Math.round(r.accuracy) }}m</span>
              </span>
              <span class="mt-1 block truncate text-[12px] text-ink-3">{{ r.address || `${r.latitude}, ${r.longitude}` }}</span>
              <span v-if="r.remark" class="mt-0.5 block truncate text-[12px] text-ink-4">备注：{{ r.remark }}</span>
            </span>
            <span class="hidden shrink-0 text-[12px] text-ink-3 sm:block">{{ projName(r.projectId) }}</span>
          </button>
        </div>
      </GlassCard>
    </template>

    <!-- ================= 管理员：全员考勤 ================= -->
    <template v-else>
      <div class="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <GlassCard padding="sm">
          <p class="text-[12px] text-ink-3">在册人员</p>
          <p class="t-num mt-1 text-[24px] font-semibold text-ink-1">{{ adminStats.should }}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p class="text-[12px] text-ink-3">已签到</p>
          <p class="t-num mt-1 text-[24px] font-semibold text-ok">{{ adminStats.done }}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p class="text-[12px] text-ink-3">只在岗未签退</p>
          <p class="t-num mt-1 text-[24px] font-semibold text-warn">{{ adminStats.inOnly }}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p class="text-[12px] text-ink-3">未签到</p>
          <p class="t-num mt-1 text-[24px] font-semibold text-ink-2">{{ adminStats.absent }}</p>
        </GlassCard>
      </div>

      <GlassCard padding="lg" class="mb-3">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="t-display text-[15px] font-semibold text-ink-1">当日考勤</h3>
              <p class="mt-0.5 text-[12px] text-ink-3">{{ fmtDate(adminDate) }} · {{ adminSummary.length }} 人有记录</p>
            </div>
            <div class="flex items-center gap-2">
              <div class="w-[150px]"><GlassInput v-model="adminDate" type="date" accessible-name="签到日期" size="sm" /></div>
              <GlassButton variant="ghost" size="sm" :disabled="adminLoading" @click="loadAdmin">刷新</GlassButton>
            </div>
          </div>
        </template>

        <GlassEmpty v-if="!adminSummary.length && !adminLoading" text="这天还没有签到记录" />

        <template v-else>
        <!-- 手机：一人一张卡，姓名和时间不再被压成竖排 -->
        <div class="space-y-2 sm:hidden">
          <button
            v-for="s in adminSummary"
            :key="'m-' + s.id"
            type="button"
            class="w-full rounded-[16px] bg-nv-1 p-3 text-left transition-colors active:bg-nv-3"
            @click="s.last && openDetail(s.last)"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="flex items-center gap-2">
                <img v-if="thumbs[s.last?.photoId ?? '']" :src="thumbs[s.last?.photoId ?? '']" class="h-8 w-8 rounded-full object-cover" alt="" />
                <span class="text-[14px] font-medium text-ink-1">{{ s.name }}</span>
              </span>
              <span
                class="t-num rounded-full px-2 py-0.5 text-[12px] font-medium"
                :class="s.out ? 'bg-ok/12 text-ok' : 'bg-warn/14 text-warn'"
              >
                {{ s.out ? workSpan(s) : '在岗' }}
              </span>
            </div>
            <div class="mt-2 flex items-center gap-4 text-[12px] text-ink-2">
              <span class="t-num">上班 {{ timeOf(s.in?.at) }}</span>
              <span class="t-num">下班 {{ timeOf(s.out?.at) }}</span>
            </div>
            <p class="mt-1 line-clamp-2 text-[12px] leading-snug text-ink-3">{{ s.last?.address || '—' }}</p>
          </button>
        </div>

        <div class="hidden overflow-x-auto sm:block">
          <table class="w-full min-w-[720px] border-collapse text-[13px] whitespace-nowrap">
            <thead>
              <tr class="text-left text-[12px] text-ink-3">
                <th class="border-b border-nv-line px-3 py-2 font-medium">员工</th>
                <th class="border-b border-nv-line px-3 py-2 font-medium">上班</th>
                <th class="border-b border-nv-line px-3 py-2 font-medium">下班</th>
                <th class="border-b border-nv-line px-3 py-2 font-medium">工时</th>
                <th class="border-b border-nv-line px-3 py-2 font-medium">签到地点</th>
                <th class="border-b border-nv-line px-3 py-2 font-medium">照片</th>
                <th class="border-b border-nv-line px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in adminSummary" :key="s.id" class="text-ink-2">
                <td class="border-b border-nv-line px-3 py-2.5 font-medium text-ink-1">{{ s.name }}</td>
                <td class="t-num border-b border-nv-line px-3 py-2.5">{{ timeOf(s.in?.at) }}</td>
                <td class="t-num border-b border-nv-line px-3 py-2.5">{{ timeOf(s.out?.at) }}</td>
                <td class="t-num border-b border-nv-line px-3 py-2.5">
                  <span v-if="s.in && s.out">{{ workSpan(s) }}</span>
                  <span v-else class="text-warn">在岗</span>
                </td>
                <td class="max-w-[260px] truncate border-b border-nv-line px-3 py-2.5 text-ink-3">{{ s.last?.address || '—' }}</td>
                <td class="border-b border-nv-line px-3 py-2.5">
                  <img
                    v-if="thumbs[s.last?.photoId ?? '']"
                    :src="thumbs[s.last?.photoId ?? '']"
                    class="h-9 w-9 rounded-[12px] object-cover"
                    alt=""
                    @click="s.last && openDetail(s.last)"
                  />
                  <span v-else class="text-[12px] text-ink-4">—</span>
                </td>
                <td class="border-b border-nv-line px-3 py-2.5 text-right">
                  <button type="button" class="text-[12px] text-accent hover:underline" @click="s.last && openDetail(s.last)">明细</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        </template>

        <div v-if="absentStaff.length" class="mt-3 rounded-[14px] bg-nv-1 p-3">
          <p class="mb-1.5 text-[12px] text-ink-3">未签到（{{ absentStaff.length }}）</p>
          <div class="flex flex-wrap gap-1.5">
            <span v-for="e in absentStaff" :key="e.id" class="rounded-full bg-nv-2 px-2.5 py-1 text-[12px] text-ink-2">{{ e.name }}</span>
          </div>
        </div>
      </GlassCard>

      <GlassCard padding="lg">
        <template #header>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">签到流水</h3>
        </template>
        <GlassEmpty v-if="!adminRows.length && !adminLoading" text="没有流水" />
        <div v-else class="grid gap-2">
          <button
            v-for="r in adminRows"
            :key="r.id"
            type="button"
            class="flex items-center gap-3 rounded-[14px] bg-nv-1 p-2.5 text-left transition-colors hover:bg-nv-3"
            @click="openDetail(r)"
          >
            <img v-if="thumbs[r.photoId ?? '']" :src="thumbs[r.photoId ?? '']" class="h-11 w-11 rounded-[12px] object-cover" alt="" />
            <span v-else class="grid h-11 w-11 place-items-center rounded-[12px] bg-nv-2 text-ink-4"><Camera class="h-4 w-4" /></span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-[13px] text-ink-1">
                <strong class="font-medium">{{ empName(r.employeeId) }}</strong>
                <GlassBadge :label="kindText(r.kind)" :color="kindColor(r.kind)" size="xs" />
                <span class="t-num text-ink-2">{{ timeOf(r.at) }}</span>
              </span>
              <span class="mt-0.5 block truncate text-[12px] text-ink-3">{{ r.address }}</span>
            </span>
            <span class="hidden shrink-0 text-[12px] text-ink-4 sm:block">{{ projName(r.projectId) }}</span>
          </button>
        </div>
      </GlassCard>
    </template>

    <CameraCapture
      :open="captureOpen"
      :title="pendingKind === 'in' ? '上班签到拍照' : '下班签到拍照'"
      subtitle="照片将自动打上时间与定位水印"
      :lines="captureLines"
      @close="captureOpen = false"
      @capture="onCaptured"
    />

    <GlassModal :open="!!detail" title="签到明细" width="760px" @close="detail = null">
      <div v-if="detail" class="space-y-3">
        <img v-if="detailUrl" :src="detailUrl" class="max-h-[58vh] w-full rounded-[14px] object-contain" alt="签到照片" />
        <div class="grid gap-1.5 text-[13px] text-ink-2">
          <p><span class="text-ink-3">员工：</span>{{ empName(detail.employeeId) }}</p>
          <p><span class="text-ink-3">类型：</span>{{ kindText(detail.kind) }}</p>
          <p><span class="text-ink-3">时间：</span>{{ new Date(detail.at).toLocaleString('zh-CN', { hour12: false }) }}</p>
          <p><span class="text-ink-3">地点：</span>{{ detail.address }}</p>
          <p><span class="text-ink-3">经纬度：</span>{{ detail.latitude }}, {{ detail.longitude }}（精度 {{ Math.round(detail.accuracy || 0) }} 米）</p>
          <p><span class="text-ink-3">项目：</span>{{ projName(detail.projectId) }}</p>
          <p v-if="detail.remark"><span class="text-ink-3">备注：</span>{{ detail.remark }}</p>
        </div>
        <div v-if="detailTrail.points.length >= 2" class="rounded-[14px] bg-nv-1 p-3">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <p class="text-[12.5px] font-medium text-ink-1">
              当日现场轨迹 · {{ detailTrail.points.length }} 个打卡点 · 累计 {{ formatDistance(detailTrail.total) }}
            </p>
            <a v-if="detailTrail.mapUrl" :href="detailTrail.mapUrl" target="_blank" rel="noopener" class="text-[12px] text-accent underline-offset-2 hover:underline">高德路线</a>
          </div>
          <ol class="relative ml-1.5 mt-2 border-l border-glass-line pl-4">
            <li v-for="(p, i) in detailTrail.points" :key="p.id" class="relative pb-2 last:pb-0">
              <span class="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-nv-1" :class="i === 0 ? 'bg-ok' : i === detailTrail.points.length - 1 ? 'bg-accent' : 'bg-ink-4'"></span>
              <p class="text-[12.5px] text-ink-1">{{ timeOf(p.at) }} · {{ kindText(p.kind) }}</p>
              <p class="mt-0.5 break-words text-[12px] text-ink-3">{{ p.address || `${p.latitude}, ${p.longitude}` }}</p>
            </li>
          </ol>
        </div>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="detail = null">关闭</GlassButton>
          <a v-if="detail" :href="mapUrl(detail)" target="_blank" rel="noopener" class="flex-1">
            <GlassButton variant="primary" block>在地图上查看</GlassButton>
          </a>
        </div>
      </template>
    </GlassModal>
  </div>
</template>