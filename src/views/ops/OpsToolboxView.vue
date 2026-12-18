<script setup lang="ts">
/**
 * 运维中心 · 工具箱
 * 把「运维杂记」里散落的计算器收进一页：子网 / IP 规划 / 带宽存储 / PoE / 线缆 / 光纤 / RAID / RTSP / 速查。
 * 纯前端计算，不落库，算完可直接复制结论给甲方或施工队。
 */
import { computed, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { useToast } from '@/composables/useToast'
import { addressCount, listHosts, splitSubnet, subnetInfo } from '@/utils/subnet'

const toast = useToast()

const TABS = [
  { value: 'subnet', label: '子网计算' },
  { value: 'plan', label: 'IP 规划' },
  { value: 'bw', label: '带宽存储' },
  { value: 'poe', label: 'PoE' },
  { value: 'cable', label: '线缆' },
  { value: 'fiber', label: '光纤' },
  { value: 'raid', label: 'RAID' },
  { value: 'rtsp', label: 'RTSP' },
  { value: 'ref', label: '速查' },
] as const
const tab = ref<string>('subnet')

async function copy(text: string, label = '结果') {
  try {
    await navigator.clipboard.writeText(text)
    toast.ok(`已复制${label}`, text.slice(0, 80))
  } catch {
    toast.warn('复制失败，请手动选中')
  }
}

/* ------------------------------ 子网计算 ------------------------------ */
const ip = ref('192.168.10.0')
const prefix = ref(24)
const info = computed(() => subnetInfo(`${ip.value}/${prefix.value}`))
const splitTo = ref(26)
const splits = computed(() => splitSubnet(`${ip.value}/${prefix.value}`, splitTo.value))
const hostPreview = computed(() => listHosts(`${ip.value}/${prefix.value}`, 16))

/* ------------------------------ IP 规划 ------------------------------ */
interface PlanRow { dept: string; hosts: number }
const planBase = ref('192.168.10.0')
const planRows = ref<PlanRow[]>([
  { dept: '视频监控', hosts: 200 },
  { dept: '门禁', hosts: 60 },
  { dept: '办公网络', hosts: 120 },
  { dept: '无线', hosts: 80 },
])
const planResult = computed(() => {
  let cursor = planBase.value.trim()
  const out: Array<{ dept: string; hosts: number; prefix: number; cidr: string; capacity: number; mask: string; first: string; last: string }> = []
  for (const row of planRows.value) {
    const need = Math.max(2, Number(row.hosts) || 0)
    let p = 32
    while (p > 0 && addressCount(p) - 2 < need) p -= 1
    const block = addressCount(p)
    const base = subnetInfo(`${cursor}/${p}`)
    if (!base) break
    out.push({ dept: row.dept, hosts: need, prefix: p, cidr: base.cidr, capacity: Math.max(0, block - 2), mask: base.mask, first: base.firstHost, last: base.lastHost })
    // 下一个块从当前块末尾 +1 开始
    const lastOctets = base.broadcast.split('.').map(Number)
    const nextInt = ((lastOctets[0]! << 24) >>> 0) + (lastOctets[1]! << 16) + (lastOctets[2]! << 8) + lastOctets[3]! + 1
    cursor = [(nextInt >>> 24) & 255, (nextInt >>> 16) & 255, (nextInt >>> 8) & 255, nextInt & 255].join('.')
  }
  return out
})
function addPlanRow() {
  planRows.value = [...planRows.value, { dept: '', hosts: 24 }]
}
function removePlanRow(i: number) {
  planRows.value = planRows.value.filter((_, idx) => idx !== i)
}

/* ------------------------------ 带宽 / 存储 ------------------------------ */
const bwCams = ref(48)
const bwBitrate = ref(4)
const bwHours = ref(24)
const bwDays = ref(30)
const bwCodec = ref('h265')
const bwResult = computed(() => {
  const factor = bwCodec.value === 'h265' ? 1 : bwCodec.value === 'h264' ? 1 : 1
  const cams = Math.max(0, Number(bwCams.value) || 0)
  const rate = Math.max(0, Number(bwBitrate.value) || 0) * factor
  const hours = Math.min(24, Math.max(0, Number(bwHours.value) || 0))
  const days = Math.max(1, Number(bwDays.value) || 1)
  const liveMbps = cams * rate
  const gbPerDayPerCam = (rate * 3600 * hours) / 8 / 1000
  const gbPerDay = gbPerDayPerCam * cams
  return {
    liveMbps,
    liveMBs: liveMbps / 8,
    /** 建议上行带宽留 30% 余量 */
    recommendMbps: Math.ceil((liveMbps * 1.3) / 10) * 10,
    gbPerDay,
    tbPerDay: gbPerDay / 1000,
    tbTotal: (gbPerDay * days) / 1000,
  }
})

/* ------------------------------ PoE ------------------------------ */
const poeRows = ref([
  { name: '球机', count: 16, watts: 18 },
  { name: '枪机', count: 24, watts: 8 },
  { name: '无线 AP', count: 12, watts: 12 },
])
const poeResult = computed(() => {
  const total = poeRows.value.reduce((a, r) => a + (Number(r.count) || 0) * (Number(r.watts) || 0), 0)
  const withReserve = total * 1.2
  const ports = poeRows.value.reduce((a, r) => a + (Number(r.count) || 0), 0)
  const switches = Math.ceil(ports / 24)
  return { total, withReserve, ports, switches, perSwitch: switches ? withReserve / switches : 0 }
})

/* ------------------------------ 线缆 ------------------------------ */
const cableRuns = ref(60)
const cableAvg = ref(35)
const cableWaste = ref(10)
const cableBox = ref(305)
const cableResult = computed(() => {
  const runs = Math.max(0, Number(cableRuns.value) || 0)
  const avg = Math.max(0, Number(cableAvg.value) || 0)
  const waste = Math.max(0, Number(cableWaste.value) || 0)
  const box = Math.max(1, Number(cableBox.value) || 305)
  const meters = runs * avg
  const withWaste = meters * (1 + waste / 100)
  return { meters, withWaste, boxes: Math.ceil(withWaste / box), box, remaining: Math.ceil(withWaste / box) * box - withWaste }
})

/* ------------------------------ 光纤 ------------------------------ */
const fiberDistance = ref(300)
const fiberSpeed = ref('1G')
const fiberResult = computed(() => {
  const d = Math.max(0, Number(fiberDistance.value) || 0)
  const rows: Array<{ scene: string; media: string; module: string; max: string }> = []
  if (d <= 100) rows.push({ scene: '机房内 / 同楼层', media: 'Cat6 铜缆 或 OM3 光纤', module: '1000BASE-T / 1000BASE-SX', max: '100 m' })
  if (d <= 300) rows.push({ scene: '楼内主干', media: 'OM3 多模', module: '1000BASE-SX', max: '550 m（OM3 千兆）' })
  if (d <= 550) rows.push({ scene: '楼间短距', media: 'OM4 多模', module: '1000BASE-SX / 10GBASE-SR', max: '550 m / 400 m' })
  if (d > 550) rows.push({ scene: '楼间 / 园区', media: 'OS2 单模', module: '1000BASE-LX / 10GBASE-LR', max: '10 km' })
  if (fiberSpeed.value === '10G') rows.push({ scene: '万兆升级', media: d <= 300 ? 'OM4 多模' : 'OS2 单模', module: d <= 300 ? '10GBASE-SR' : '10GBASE-LR', max: d <= 300 ? '400 m' : '10 km' })
  return rows
})

/* ------------------------------ RAID ------------------------------ */
const raidDisks = ref(4)
const raidSize = ref(8)
const raidLevel = ref('5')
const raidResult = computed(() => {
  const n = Math.max(1, Number(raidDisks.value) || 1)
  const size = Math.max(0, Number(raidSize.value) || 0)
  const level = raidLevel.value
  let usable = 0
  let desc = ''
  switch (level) {
    case '0':
      usable = n * size
      desc = '条带，无冗余，坏一块全丢'
      break
    case '1':
      usable = Math.floor(n / 2) * size
      desc = '镜像，允许坏一半（最低 2 块）'
      break
    case '5':
      usable = Math.max(0, n - 1) * size
      desc = '单校验，允许坏 1 块，至少 3 块'
      break
    case '6':
      usable = Math.max(0, n - 2) * size
      desc = '双校验，允许坏 2 块，至少 4 块'
      break
    case '10':
      usable = Math.floor(n / 2) * size
      desc = '镜像 + 条带，性能与冗余兼顾，至少 4 块'
      break
    default:
      usable = n * size
      desc = '不做 RAID，单盘故障即丢数据'
  }
  return { usable, raw: n * size, desc, efficiency: n ? Math.round((usable / (n * size)) * 1000) / 10 : 0 }
})

/* ------------------------------ RTSP ------------------------------ */
const rtspIp = ref('192.168.10.64')
const rtspPort = ref(554)
const rtspUser = ref('admin')
const rtspPass = ref('')
const rtspChannel = ref(1)
const rtspBrand = ref('hik')
const rtspResult = computed(() => {
  const { rtspIp: h, rtspPort: p, rtspUser: u, rtspPass: pw, rtspChannel: c, rtspBrand: b } = {
    rtspIp: rtspIp.value.trim(),
    rtspPort: rtspPort.value,
    rtspUser: encodeURIComponent(rtspUser.value),
    rtspPass: encodeURIComponent(rtspPass.value),
    rtspChannel: rtspChannel.value,
    rtspBrand: rtspBrand.value,
  }
  if (b === 'hik') {
    return [
      { label: '主码流', url: `rtsp://${u}:${pw}@${h}:${p}/Streaming/Channels/${c}01` },
      { label: '子码流', url: `rtsp://${u}:${pw}@${h}:${p}/Streaming/Channels/${c}02` },
    ]
  }
  if (b === 'dahua') {
    return [
      { label: '主码流', url: `rtsp://${u}:${pw}@${h}:${p}/cam/realmonitor?channel=${c}&subtype=0` },
      { label: '子码流', url: `rtsp://${u}:${pw}@${h}:${p}/cam/realmonitor?channel=${c}&subtype=1` },
    ]
  }
  return [
    { label: '主码流', url: `rtsp://${u}:${pw}@${h}:${p}/stream${c}` },
    { label: '子码流', url: `rtsp://${u}:${pw}@${h}:${p}/stream${c}_sub` },
  ]
})

/* ------------------------------ 速查 ------------------------------ */
const PORTS = [
  ['80 / 443', 'HTTP / HTTPS', '摄像头、平台、Web 管理'],
  ['554', 'RTSP', '视频取流'],
  ['8000', '海康 SDK / 私有协议', '海康设备接入'],
  ['37777', '大华私有协议', '大华设备接入'],
  ['22', 'SSH', '交换机、服务器'],
  ['23', 'Telnet', '老设备（建议关闭）'],
  ['3389', 'RDP', 'Windows 远程桌面'],
  ['3306 / 5432', 'MySQL / PostgreSQL', '数据库'],
  ['1883', 'MQTT', '物联网 / 门禁上报'],
]
const CABLE_SPEC = [
  ['Cat5e', '1 Gbps', '100 m', '百兆/千兆短距，逐步淘汰'],
  ['Cat6', '1 Gbps（10G 至 55 m）', '100 m', '主流水平子系统'],
  ['Cat6A', '10 Gbps', '100 m', '万兆主干 / 高干扰环境'],
  ['OM3 多模', '10G 至 300 m', '550 m（千兆）', '楼内主干经济选择'],
  ['OM4 多模', '10G 至 400 m', '—', '万兆楼内主干'],
  ['OS2 单模', '10G/40G/100G', '10 km+', '园区 / 楼间长距'],
]
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="运维工具箱" subtitle="子网、带宽、PoE、线缆、光纤、RAID、RTSP —— 现场算完直接报数" />

    <div class="mb-3 overflow-x-auto pb-1">
      <GlassSegmented v-model="tab" :options="TABS.map((t) => ({ value: t.value, label: t.label }))" size="sm" />
    </div>

    <!-- 子网计算 -->
    <div v-if="tab === 'subnet'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="ip" label="IP / 网段地址" placeholder="192.168.10.0" />
          <GlassInput v-model="prefix" type="number" label="前缀长度" suffix="/" placeholder="24" />
        </div>
        <div v-if="info" class="mt-4 space-y-2 text-[13px]">
          <div class="flex items-center justify-between"><span class="text-ink-3">CIDR</span><span class="t-num text-ink-1">{{ info.cidr }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">子网掩码</span><span class="t-num text-ink-1">{{ info.mask }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">反掩码（ACL）</span><span class="t-num text-ink-1">{{ info.wildcard }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">网络地址</span><span class="t-num text-ink-1">{{ info.network }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">广播地址</span><span class="t-num text-ink-1">{{ info.broadcast }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">可用主机范围</span><span class="t-num text-ink-1">{{ info.firstHost }} ~ {{ info.lastHost }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">可用地址数</span><span class="t-num text-ink-1">{{ info.hostCount }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">地址类别</span><span class="text-ink-1">{{ info.classLabel }}</span></div>
          <div class="flex items-center justify-between">
            <span class="text-ink-3">地址属性</span>
            <GlassBadge :label="info.isPrivate ? '私有地址' : '公网 / 其他'" :tone="info.isPrivate ? 'ok' : 'warn'" size="xs" />
          </div>
          <GlassButton size="xs" variant="ghost" class="mt-1" @click="copy(`${info.cidr} 掩码 ${info.mask} 可用 ${info.firstHost}-${info.lastHost}`)">复制结论</GlassButton>
        </div>
        <p v-else class="mt-4 text-[12.5px] text-risk">IP 格式不正确，请检查后重输（例：192.168.10.0/24）</p>
      </GlassCard>

      <div class="space-y-3">
        <GlassCard>
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">等长子网切分</h3>
          <div class="flex items-end gap-2">
            <GlassInput v-model="splitTo" type="number" label="切成 /" class="w-[120px]" />
            <span class="pb-2 text-[12px] text-ink-4">共 {{ splits.length }} 个</span>
          </div>
          <div class="mt-2 max-h-[180px] overflow-auto rounded-xl border border-hairline p-2">
            <div v-for="s in splits" :key="s" class="t-num flex items-center justify-between py-0.5 text-[12px] text-ink-2">
              <span>{{ s }}</span>
              <button type="button" class="text-[11px] text-accent hover:underline" @click="copy(s, '子网')">复制</button>
            </div>
            <p v-if="!splits.length" class="text-[12px] text-ink-4">切分前缀必须大于当前前缀</p>
          </div>
        </GlassCard>
        <GlassCard>
          <h3 class="mb-2 text-[13px] font-medium text-ink-1">前 16 个可用地址</h3>
          <div class="t-num flex flex-wrap gap-1.5">
            <span v-for="h in hostPreview" :key="h" class="rounded-lg bg-white/6 px-2 py-1 text-[12px] text-ink-2">{{ h }}</span>
          </div>
          <p class="mt-2 text-[11.5px] text-ink-4">网段大于 /20 时只做预览，避免一次渲染上万行。</p>
        </GlassCard>
      </div>
    </div>

    <!-- IP 规划 -->
    <div v-else-if="tab === 'plan'" class="space-y-3">
      <GlassCard>
        <div class="flex flex-wrap items-end gap-2">
          <GlassInput v-model="planBase" label="起始地址" class="w-[200px]" />
          <GlassButton size="sm" variant="secondary" @click="addPlanRow">加一个部门</GlassButton>
        </div>
        <div class="mt-3 space-y-2">
          <div v-for="(r, i) in planRows" :key="i" class="flex items-center gap-2">
            <GlassInput v-model="r.dept" size="sm" placeholder="部门 / 系统" class="flex-1" />
            <GlassInput v-model="r.hosts" type="number" size="sm" placeholder="主机数" class="w-[110px]" />
            <button type="button" class="focus-ring text-[12px] text-ink-4 hover:text-risk" @click="removePlanRow(i)">移除</button>
          </div>
        </div>
      </GlassCard>

      <GlassCard v-if="planResult.length">
        <h3 class="mb-2 text-[13px] font-medium text-ink-1">分配方案（按主机数就近取块，自动顺延不重叠）</h3>
        <div class="overflow-x-auto">
          <table class="w-full min-w-[640px] text-[12.5px]">
            <thead class="text-ink-3">
              <tr class="hairline-b">
                <th class="px-2 py-1.5 text-left">部门</th><th class="px-2 py-1.5 text-left">需求</th><th class="px-2 py-1.5 text-left">网段</th>
                <th class="px-2 py-1.5 text-left">掩码</th><th class="px-2 py-1.5 text-left">可用范围</th><th class="px-2 py-1.5 text-right">容量</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in planResult" :key="p.cidr" class="hairline-t">
                <td class="px-2 py-1.5 text-ink-1">{{ p.dept || '未命名' }}</td>
                <td class="t-num px-2 py-1.5 text-ink-2">{{ p.hosts }}</td>
                <td class="t-num px-2 py-1.5 text-accent">{{ p.cidr }}</td>
                <td class="t-num px-2 py-1.5 text-ink-2">{{ p.mask }}</td>
                <td class="t-num px-2 py-1.5 text-ink-2">{{ p.first }} ~ {{ p.last }}</td>
                <td class="t-num px-2 py-1.5 text-right text-ink-1">{{ p.capacity }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <GlassButton size="xs" variant="ghost" class="mt-2" @click="copy(planResult.map((p) => `${p.dept}\t${p.cidr}\t${p.first}-${p.last}`).join('\n'), '规划表')">复制规划表</GlassButton>
      </GlassCard>
    </div>

    <!-- 带宽存储 -->
    <div v-else-if="tab === 'bw'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="bwCams" type="number" label="摄像机路数" />
          <GlassInput v-model="bwBitrate" type="number" label="单路码率 (Mbps)" />
          <GlassInput v-model="bwHours" type="number" label="每天录像小时" />
          <GlassInput v-model="bwDays" type="number" label="保存天数" />
          <GlassInput v-model="bwCodec" label="编码格式" :options="[{ value: 'h265', label: 'H.265 / H.265+' }, { value: 'h264', label: 'H.264' }]" class="sm:col-span-2" />
        </div>
        <p class="mt-2 text-[12px] text-ink-4">按「码率 × 路数」估算，H.265 在同等画质下码率按 4 Mbps 档核算即可。</p>
      </GlassCard>
      <GlassCard>
        <div class="space-y-2.5 text-[13px]">
          <div class="flex items-center justify-between"><span class="text-ink-3">实时上行流量</span><span class="t-num text-ink-1">{{ bwResult.liveMbps.toFixed(1) }} Mbps（{{ bwResult.liveMBs.toFixed(1) }} MB/s）</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">建议网络带宽（+30%）</span><span class="t-num text-accent">{{ bwResult.recommendMbps }} Mbps</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">单日存储</span><span class="t-num text-ink-1">{{ bwResult.tbPerDay.toFixed(2) }} TB</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">保存 {{ bwDays }} 天总容量</span><span class="t-num text-ok">{{ bwResult.tbTotal.toFixed(2) }} TB</span></div>
          <div class="hairline-t pt-2 text-[12px] leading-relaxed text-ink-4">
            经验值：NVR 实际可用容量按标称 90% 计；磁盘建议留 10% 余量，{{ bwResult.tbTotal.toFixed(1) }} TB 需求按 {{ Math.ceil(bwResult.tbTotal / 0.9) }} TB 选型。
          </div>
          <GlassButton size="xs" variant="ghost" @click="copy(`上行 ${bwResult.liveMbps.toFixed(1)} Mbps，建议带宽 ${bwResult.recommendMbps} Mbps，${bwDays} 天存储 ${bwResult.tbTotal.toFixed(2)} TB`)">复制结论</GlassButton>
        </div>
      </GlassCard>
    </div>

    <!-- PoE -->
    <div v-else-if="tab === 'poe'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div v-for="(r, i) in poeRows" :key="i" class="mb-2 flex items-center gap-2">
          <GlassInput v-model="r.name" size="sm" placeholder="设备" class="flex-1" />
          <GlassInput v-model="r.count" type="number" size="sm" placeholder="数量" class="w-[92px]" />
          <GlassInput v-model="r.watts" type="number" size="sm" placeholder="单台 W" class="w-[92px]" />
        </div>
        <GlassButton size="xs" variant="secondary" @click="poeRows = [...poeRows, { name: '', count: 1, watts: 10 }]">加一行</GlassButton>
      </GlassCard>
      <GlassCard>
        <div class="space-y-2.5 text-[13px]">
          <div class="flex items-center justify-between"><span class="text-ink-3">设备总功耗</span><span class="t-num text-ink-1">{{ poeResult.total.toFixed(0) }} W</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">含 20% 余量</span><span class="t-num text-accent">{{ poeResult.withReserve.toFixed(0) }} W</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">PoE 端口数</span><span class="t-num text-ink-1">{{ poeResult.ports }}</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">按 24 口交换机</span><span class="t-num text-ink-1">{{ poeResult.switches }} 台 · 单台需 {{ poeResult.perSwitch.toFixed(0) }} W PoE 预算</span></div>
          <div class="hairline-t pt-2 text-[12px] leading-relaxed text-ink-4">
            标准：802.3af 15.4 W / 802.3at 30 W / 802.3bt 60–90 W（受电端）。整机 PoE 预算要 ≥ 单台需求 × 台数，别只看单口 30 W。
          </div>
          <GlassButton size="xs" variant="ghost" @click="copy(`PoE 总功耗 ${poeResult.total.toFixed(0)} W，含余量 ${poeResult.withReserve.toFixed(0)} W，端口 ${poeResult.ports}`)">复制结论</GlassButton>
        </div>
      </GlassCard>
    </div>

    <!-- 线缆 -->
    <div v-else-if="tab === 'cable'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="cableRuns" type="number" label="布线路数" />
          <GlassInput v-model="cableAvg" type="number" label="平均单条长度 (m)" />
          <GlassInput v-model="cableWaste" type="number" label="损耗率 (%)" />
          <GlassInput v-model="cableBox" type="number" label="每箱米数" />
        </div>
      </GlassCard>
      <GlassCard>
        <div class="space-y-2.5 text-[13px]">
          <div class="flex items-center justify-between"><span class="text-ink-3">净长度</span><span class="t-num text-ink-1">{{ cableResult.meters.toFixed(0) }} m</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">含损耗</span><span class="t-num text-ink-1">{{ cableResult.withWaste.toFixed(0) }} m</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">需要箱数</span><span class="t-num text-accent">{{ cableResult.boxes }} 箱（{{ cableResult.box }} m/箱）</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">余料</span><span class="t-num text-ink-2">{{ cableResult.remaining.toFixed(0) }} m</span></div>
          <p class="hairline-t pt-2 text-[12px] text-ink-4">弱电线缆按「净长 ×（1 + 损耗）」下单，常规损耗 8%–12%；桥架内走线另加 5% 弯折余量。</p>
          <GlassButton size="xs" variant="ghost" @click="copy(`线缆净长 ${cableResult.meters.toFixed(0)} m，含损耗 ${cableResult.withWaste.toFixed(0)} m，需 ${cableResult.boxes} 箱`)">复制结论</GlassButton>
        </div>
      </GlassCard>
    </div>

    <!-- 光纤 -->
    <div v-else-if="tab === 'fiber'" class="space-y-3">
      <GlassCard>
        <div class="flex flex-wrap items-end gap-2">
          <GlassInput v-model="fiberDistance" type="number" label="传输距离 (m)" class="w-[160px]" />
          <GlassInput v-model="fiberSpeed" label="目标速率" :options="[{ value: '1G', label: '千兆' }, { value: '10G', label: '万兆' }]" class="w-[140px]" />
        </div>
      </GlassCard>
      <GlassCard>
        <div class="space-y-2">
          <div v-for="(r, i) in fiberResult" :key="i" class="rounded-xl border border-hairline p-3">
            <div class="flex flex-wrap items-center gap-2">
              <GlassBadge :label="r.scene" tone="accent" size="xs" />
              <span class="text-[13px] text-ink-1">{{ r.media }}</span>
              <span class="t-num text-[12px] text-ink-3">{{ r.module }}</span>
              <span class="t-num ml-auto text-[12px] text-ink-4">最远 {{ r.max }}</span>
            </div>
          </div>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-ink-4">光纤选型先看距离再看速率：楼内 550 m 内优先多模（成本低、熔接简单），出楼或超过 550 m 一律单模。</p>
      </GlassCard>
    </div>

    <!-- RAID -->
    <div v-else-if="tab === 'raid'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="raidDisks" type="number" label="硬盘数量" />
          <GlassInput v-model="raidSize" type="number" label="单盘容量 (TB)" />
          <GlassInput v-model="raidLevel" label="RAID 级别" :options="[
            { value: '0', label: 'RAID 0' },
            { value: '1', label: 'RAID 1' },
            { value: '5', label: 'RAID 5' },
            { value: '6', label: 'RAID 6' },
            { value: '10', label: 'RAID 10' },
            { value: 'none', label: '不做 RAID' },
          ]" class="sm:col-span-2" />
        </div>
      </GlassCard>
      <GlassCard>
        <div class="space-y-2.5 text-[13px]">
          <div class="flex items-center justify-between"><span class="text-ink-3">物理总容量</span><span class="t-num text-ink-1">{{ raidResult.raw.toFixed(1) }} TB</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">可用容量</span><span class="t-num text-ok">{{ raidResult.usable.toFixed(1) }} TB</span></div>
          <div class="flex items-center justify-between"><span class="text-ink-3">容量利用率</span><span class="t-num text-ink-2">{{ raidResult.efficiency }}%</span></div>
          <p class="hairline-t pt-2 text-[12px] text-ink-4">{{ raidResult.desc }}</p>
          <p class="text-[12px] text-ink-4">实际可用再打 9 折（文件系统 + 热备盘），{{ raidResult.usable.toFixed(1) }} TB 按 {{ (raidResult.usable * 0.9).toFixed(1) }} TB 报给甲方。</p>
        </div>
      </GlassCard>
    </div>

    <!-- RTSP -->
    <div v-else-if="tab === 'rtsp'" class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <div class="grid gap-3 sm:grid-cols-2">
          <GlassInput v-model="rtspBrand" label="品牌模板" :options="[{ value: 'hik', label: '海康威视' }, { value: 'dahua', label: '大华' }, { value: 'other', label: '通用 / 其他' }]" class="sm:col-span-2" />
          <GlassInput v-model="rtspIp" label="设备 IP" />
          <GlassInput v-model="rtspPort" type="number" label="端口" />
          <GlassInput v-model="rtspUser" label="账号" />
          <GlassInput v-model="rtspPass" label="密码" type="password" autocomplete="off" />
          <GlassInput v-model="rtspChannel" type="number" label="通道号" class="sm:col-span-2" />
        </div>
      </GlassCard>
      <GlassCard>
        <div v-for="r in rtspResult" :key="r.label" class="mb-3 last:mb-0">
          <div class="mb-1 flex items-center justify-between">
            <span class="text-[12px] text-ink-3">{{ r.label }}</span>
            <button type="button" class="text-[11.5px] text-accent hover:underline" @click="copy(r.url, r.label)">复制</button>
          </div>
          <p class="t-num break-all rounded-xl bg-white/6 p-2 text-[12px] text-ink-1">{{ r.url }}</p>
        </div>
        <p class="mt-2 text-[12px] leading-relaxed text-ink-4">
          密码里的 @ : / 会被 URL 编码，粘贴到 VLC / 平台时不用再手动转义；通道号从 1 开始。
        </p>
      </GlassCard>
    </div>

    <!-- 速查 -->
    <div v-else class="grid gap-3 lg:grid-cols-2">
      <GlassCard>
        <h3 class="mb-2 text-[13px] font-medium text-ink-1">常用端口</h3>
        <div class="space-y-1.5">
          <div v-for="p in PORTS" :key="p[0]" class="flex items-start justify-between gap-3 text-[12.5px]">
            <span class="t-num w-[110px] shrink-0 text-ink-1">{{ p[0] }}</span>
            <span class="w-[120px] shrink-0 text-ink-3">{{ p[1] }}</span>
            <span class="text-ink-4">{{ p[2] }}</span>
          </div>
        </div>
      </GlassCard>
      <GlassCard>
        <h3 class="mb-2 text-[13px] font-medium text-ink-1">线缆 / 光纤规格</h3>
        <div class="space-y-1.5">
          <div v-for="c in CABLE_SPEC" :key="c[0]" class="flex items-start justify-between gap-3 text-[12.5px]">
            <span class="w-[86px] shrink-0 text-ink-1">{{ c[0] }}</span>
            <span class="w-[130px] shrink-0 text-ink-3">{{ c[1] }}</span>
            <span class="w-[92px] shrink-0 text-ink-3">{{ c[2] }}</span>
            <span class="text-ink-4">{{ c[3] }}</span>
          </div>
        </div>
      </GlassCard>
    </div>
  </div>
</template>