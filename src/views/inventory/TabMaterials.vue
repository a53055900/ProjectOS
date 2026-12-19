<script setup lang="ts">
/**
 * 物料档案（基础资料）：编码 / 名称 / 分类 / 单位 / 条码 / 参考价 / 图片 / 启用状态。
 *
 * 这里只管「档案」，不动库存数字：库存要变必须走入库单、盘点单，
 * 初始库存也须凭单入库。
 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { db, saveBlob, fetchBlob } from '@/database'
import { materialService } from '@/services/materialService'
import { applyMaterialImport, exportMaterialTemplate, exportMaterials, parseMaterialFile } from '@/services/materialIO'
import { barcodeService } from '@/services/barcodeService'
import { useToast } from '@/composables/useToast'
import { money } from '@/utils'
import { cmpText } from '@/utils/sort'
import {
  BARCODE_KIND_OPTIONS,
  MATERIAL_CATEGORIES,
  barcodeKindLabel,
  isMaterialEnabled,
  isTrackedMaterial,
  type Material,
  type MaterialBarcode,
  type MaterialBarcodeKind,
} from '@/models'

const toast = useToast()

const list = ref<Material[]>([])
const keyword = ref('')
const catFilter = ref('')
const stateFilter = ref<'all' | 'on' | 'off'>('all')
const importing = ref(false)

const page = ref({
  open: false,
  id: '',
  code: '',
  name: '',
  category: (MATERIAL_CATEGORIES[0] ?? '其他材料') as string,
  brand: '',
  spec: '',
  unit: '个',
  barcode: '',
  auxUnit: '',
  refPrice: '' as number | string,
  safeStock: '' as number | string,
  stock: '' as number | string,
  location: '',
  remark: '',
  enabled: true,
  imageId: '',
})
const imgUrl = ref('')

/* ---------- 条码对照（一个物料多个码） ---------- */
const codeTab = ref({ open: false, materialId: '', materialName: '', unit: '' })
const codeList = ref<MaterialBarcode[]>([])
const codeForm = ref({ code: '', kind: 'sku' as MaterialBarcodeKind, qtyPerCode: '' as number | string, remark: '' })

async function openCodes(m: Material) {
  codeTab.value = { open: true, materialId: m.id, materialName: m.name, unit: m.unit }
  codeForm.value = { code: '', kind: 'sku', qtyPerCode: '', remark: '' }
  await loadCodes()
}

async function loadCodes() {
  codeList.value = await barcodeService.listByMaterial(codeTab.value.materialId)
}

async function addCode() {
  if (!codeForm.value.code.trim()) {
    toast.warn('先扫或输入一个条码')
    return
  }
  try {
    await barcodeService.add({
      materialId: codeTab.value.materialId,
      code: codeForm.value.code,
      kind: codeForm.value.kind,
      qtyPerCode: Number(codeForm.value.qtyPerCode) || 1,
      remark: codeForm.value.remark || undefined,
    })
    toast.ok('条码已登记', codeForm.value.code.trim())
    codeForm.value = { code: '', kind: 'sku', qtyPerCode: '', remark: '' }
    await loadCodes()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '登记失败')
  }
}

async function removeCode(c: MaterialBarcode) {
  await barcodeService.removeCode(c.id)
  await loadCodes()
}

const cats = computed(() => {
  const set = new Set<string>(MATERIAL_CATEGORIES)
  for (const m of list.value) if (m.category) set.add(m.category)
  return [...set]
})

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter((m) => {
    if (catFilter.value && m.category !== catFilter.value) return false
    if (stateFilter.value === 'on' && !isMaterialEnabled(m)) return false
    if (stateFilter.value === 'off' && isMaterialEnabled(m)) return false
    if (!kw) return true
    return [m.name, m.code, m.brand, m.spec, m.barcode, m.category]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(kw))
  })
})

async function load() {
  list.value = (await db.materials.toArray()).sort((a, b) => cmpText(a.code, b.code))
}

onMounted(load)

function openForm(m?: Material) {
  page.value = {
    open: true,
    id: m?.id ?? '',
    code: m?.code ?? '',
    name: m?.name ?? '',
    category: m?.category ?? (MATERIAL_CATEGORIES[0] ?? '其他材料'),
    brand: m?.brand ?? '',
    spec: m?.spec ?? '',
    unit: m?.unit ?? '个',
    barcode: m?.barcode ?? '',
    auxUnit: m?.auxUnit ?? '',
    refPrice: m?.refPrice ?? '',
    safeStock: m?.safeStock ?? '',
    stock: m?.stock ?? 0,
    location: m?.location ?? '',
    remark: m?.remark ?? '',
    enabled: isMaterialEnabled(m),
    imageId: m?.imageId ?? '',
  }
  imgUrl.value = ''
  if (m?.imageId) void showImage(m.imageId)
}

async function showImage(id: string) {
  const f = await fetchBlob(id)
  if (!f) return
  imgUrl.value = URL.createObjectURL(f.blob)
}

async function pickImage(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (file.size > 3 * 1024 * 1024) {
    toast.warn('图片不要超过 3MB')
    return
  }
  const id = await saveBlob(file, file.name)
  page.value.imageId = id
  imgUrl.value = URL.createObjectURL(file)
  toast.ok('图片已上传，保存后生效')
}

async function save() {
  if (!page.value.code.trim() || !page.value.name.trim()) {
    toast.warn('编码和名称必填')
    return
  }
  const barcode = page.value.barcode.trim()
  if (barcode) {
    const other = list.value.find((m) => m.id !== page.value.id && (m.barcode ?? '').trim() === barcode)
    if (other) {
      toast.warn(`条码「${barcode}」已被「${other.name}」占用`, '一个条码只能对应一个物料，否则扫出来会认错货')
      return
    }
    const taken = await barcodeService.occupiedBy(barcode)
    if (taken) {
      toast.warn(`条码「${barcode}」已在条码对照里挂了「${taken.label}」`)
      return
    }
  }
  const dup = list.value.find((m) => m.code === page.value.code.trim() && m.id !== page.value.id)
  if (dup) {
    toast.warn(`编码「${page.value.code}」已被「${dup.name}」占用`)
    return
  }
  const data = {
    code: page.value.code.trim(),
    name: page.value.name.trim(),
    category: page.value.category,
    brand: page.value.brand || undefined,
    spec: page.value.spec || undefined,
    unit: page.value.unit || '个',
    barcode: page.value.barcode || undefined,
    auxUnit: page.value.auxUnit || undefined,
    refPrice: page.value.refPrice === '' ? undefined : Number(page.value.refPrice),
    safeStock: Number(page.value.safeStock) || 0,

    location: page.value.location || undefined,
    remark: page.value.remark || undefined,
    enabled: page.value.enabled,
    imageId: page.value.imageId || undefined,
  }
  if (page.value.id) {
    await materialService.update(page.value.id, data)
    toast.ok('已保存', data.name)
  } else {
    // 新建才带均价初值：参考价作为账面均价起点，之后由入库流水滚动
    // 期初库存 > 0 时，materialService 会先建零库存档案再补一张期初入库单，库存只由单据驱动
    const opening = Math.max(0, Math.floor(Number(page.value.stock) || 0))
    await materialService.create({ ...data, stock: opening, unitPrice: data.refPrice ?? 0 })
    toast.ok('已新增物料', data.name)
  }
  page.value.open = false
  await load()
}

async function toggleEnabled(m: Material) {
  await materialService.update(m.id, { enabled: !isMaterialEnabled(m) })
  toast.ok(isMaterialEnabled(m) ? '已停用（历史单据保留）' : '已启用', m.name)
  await load()
}

async function downloadTemplate() {
  const name = await exportMaterialTemplate()
  toast.ok('模版已导出', name)
}

async function exportAll() {
  const name = await exportMaterials(filtered.value)
  toast.ok('已导出', `${filtered.value.length} 项 · ${name}`)
}

async function onImport(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  importing.value = true
  try {
    const rows = await parseMaterialFile(file)
    if (!rows.length) {
      toast.warn('文件里没读到有效数据，检查表头是否为模版格式')
      return
    }
    const r = await applyMaterialImport(rows)
    toast.ok(`导入完成：新建 ${r.created} · 更新 ${r.updated}`, r.skipped.length ? `跳过 ${r.skipped.length} 行` : '')
    if (r.skipped.length) console.warn('[物料导入] 跳过明细', r.skipped)
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '导入失败')
  } finally {
    importing.value = false
  }
}

watch(
  () => page.value.imageId,
  (id) => {
    if (id && !imgUrl.value) void showImage(id)
  },
)
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="flex flex-wrap items-center gap-2">
        <div class="min-w-[180px] flex-1">
          <GlassInput v-model="keyword" type="search" size="sm" placeholder="搜索名称 / 编码 / 条码 / 品牌" />
        </div>
        <div class="w-[150px]">
          <GlassInput
            :model-value="catFilter"
            size="sm"
            :options="[{ value: '', label: '全部分类' }, ...cats.map((c) => ({ value: c, label: c }))]"
            @update:model-value="(v) => (catFilter = String(v ?? ''))"
          />
        </div>
        <div class="w-[120px]">
          <GlassInput
            :model-value="stateFilter"
            size="sm"
            :options="[
              { value: 'all', label: '全部状态' },
              { value: 'on', label: '启用中' },
              { value: 'off', label: '已停用' },
            ]"
            @update:model-value="(v) => (stateFilter = String(v ?? 'all') as 'all' | 'on' | 'off')"
          />
        </div>
        <GlassButton size="sm" variant="ghost" @click="downloadTemplate">下载导入模版</GlassButton>
        <label class="cursor-pointer rounded-[14px] border border-glass-line px-3 py-2 text-[12px] text-ink-2 hover:bg-nv-2">
          {{ importing ? '导入中…' : '导入 Excel' }}
          <input type="file" class="hidden" accept=".xlsx,.xls,.csv" @change="onImport" />
        </label>
        <GlassButton size="sm" variant="ghost" @click="exportAll">导出当前列表</GlassButton>
        <GlassButton size="sm" variant="primary" @click="openForm()">+ 新增物料</GlassButton>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <GlassEmpty v-if="!filtered.length" text="没有匹配的物料，先新增或用模版批量导入" />
      <!-- 手机：物料卡片，结存与参考价右对齐，条码与规格往下折 -->
      <div v-if="filtered.length" class="space-y-2 sm:hidden">
        <div v-for="m in filtered" :key="m.id" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] font-medium text-ink-1">
                {{ m.name }}
                <span v-if="!isMaterialEnabled(m)" class="text-[11px] text-ink-4">（已停用）</span>
              </p>
              <p class="t-num mt-0.5 truncate text-[12px] text-ink-4">{{ m.code }}</p>
            </div>
            <GlassBadge
              :label="isTrackedMaterial(m) ? '按台（串号）' : '按数量'"
              :tone="isTrackedMaterial(m) ? 'violet' : 'accent'"
              size="xs"
            />
          </div>
          <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
            <div class="min-w-0">
              <dt class="text-ink-4">结存</dt>
              <dd class="t-num text-ink-1">{{ m.stock }} {{ m.unit }}</dd>
            </div>
            <div class="min-w-0 text-right">
              <dt class="text-ink-4">参考价</dt>
              <dd class="t-num text-ink-2">{{ money(m.refPrice ?? m.unitPrice) }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-ink-4">分类</dt>
              <dd class="truncate text-ink-2">{{ m.category || '—' }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-ink-4">规格</dt>
              <dd class="truncate text-ink-2">{{ [m.brand, m.spec].filter(Boolean).join(' ') || '—' }}</dd>
            </div>
            <div v-if="m.barcode" class="col-span-2 min-w-0">
              <dt class="text-ink-4">条码</dt>
              <dd class="t-num truncate text-ink-2">{{ m.barcode }}</dd>
            </div>
          </dl>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <GlassButton size="xs" variant="ghost" @click="openCodes(m)">条码</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="openForm(m)">编辑</GlassButton>
            <GlassButton size="xs" variant="ghost" @click="toggleEnabled(m)">
              {{ isMaterialEnabled(m) ? '停用' : '启用' }}
            </GlassButton>
          </div>
        </div>
      </div>
      <div v-if="filtered.length" class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">编码</th>
              <th class="py-2 pr-3 font-medium">物料</th>
              <th class="py-2 pr-3 font-medium">分类</th>
              <th class="py-2 pr-3 font-medium">规格</th>
              <th class="py-2 pr-3 font-medium">单位</th>
              <th class="py-2 pr-3 text-right font-medium">结存</th>
              <th class="py-2 pr-3 text-right font-medium">参考价</th>
              <th class="py-2 pr-3 font-medium">管理</th>
              <th class="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in filtered" :key="m.id" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-3">{{ m.code }}</td>
              <td class="py-2 pr-3">
                <span class="text-ink-1">{{ m.name }}</span>
                <span v-if="!isMaterialEnabled(m)" class="ml-1.5 text-[11px] text-ink-4">（已停用）</span>
                <p v-if="m.barcode" class="text-[11px] text-ink-4">条码 {{ m.barcode }}</p>
              </td>
              <td class="py-2 pr-3 text-ink-3">{{ m.category }}</td>
              <td class="py-2 pr-3 text-ink-3">{{ [m.brand, m.spec].filter(Boolean).join(' ') || '—' }}</td>
              <td class="py-2 pr-3 text-ink-3">{{ m.unit }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-1">{{ m.stock }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(m.refPrice ?? m.unitPrice) }}</td>
              <td class="py-2 pr-3">
                <GlassBadge
                  :label="isTrackedMaterial(m) ? '按台（串号）' : '按数量'"
                  :tone="isTrackedMaterial(m) ? 'violet' : 'accent'"
                  size="xs"
                />
              </td>
              <td class="py-2">
                <div class="flex gap-1">
                  <GlassButton size="xs" variant="ghost" @click="openCodes(m)">条码</GlassButton>
                  <GlassButton size="xs" variant="ghost" @click="openForm(m)">编辑</GlassButton>
                  <GlassButton size="xs" variant="ghost" @click="toggleEnabled(m)">
                    {{ isMaterialEnabled(m) ? '停用' : '启用' }}
                  </GlassButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassModal
      :open="page.open"
      :title="page.id ? '编辑物料' : '新增物料'"
      subtitle="编码唯一；单位填「台/套」的物料自动按序列号管理"
      width="620px"
      @close="page.open = false"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="物料编码" required>
          <GlassInput v-model="page.code" placeholder="CAM-001" />
        </GlassField>
        <GlassField label="物料名称" required>
          <GlassInput v-model="page.name" placeholder="网络摄像机" />
        </GlassField>
        <GlassField label="分类">
          <GlassInput
            :model-value="page.category"
            :options="cats.map((c) => ({ value: c, label: c }))"
            @update:model-value="(v) => (page.category = String(v ?? ''))"
          />
        </GlassField>
        <GlassField label="品牌">
          <GlassInput v-model="page.brand" placeholder="海康威视" />
        </GlassField>
        <GlassField label="型号规格">
          <GlassInput v-model="page.spec" placeholder="DS-2CD3T46WDV3" />
        </GlassField>
        <GlassField label="计量单位" required>
          <GlassInput v-model="page.unit" placeholder="台 / 个 / 箱 / 米" />
        </GlassField>
        <GlassField label="条形码">
          <GlassInput v-model="page.barcode" placeholder="扫码枪可直接录入" />
        </GlassField>
        <GlassField label="参考采购价">
          <GlassInput v-model="page.refPrice" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="安全库存（预警线）">
          <GlassInput v-model="page.safeStock" type="number" placeholder="0" />
        </GlassField>
        <GlassField
          v-if="page.id"
          label="结存数量（只读）"
          hint="保存后请在库存中心凭单入库或盘点。"
        >
          <span class="t-num text-ink-1">{{ page.stock || 0 }} {{ page.unit }}</span>
        </GlassField>
        <GlassField
          v-else
          label="期初库存"
          hint="有实物就直接填数量，保存时自动生成一张「期初建账」入库单，账实一次对齐；没有实物留 0。"
        >
          <GlassInput v-model="page.stock" type="number" placeholder="0" />
        </GlassField>
        <GlassField label="存放位置">
          <GlassInput v-model="page.location" placeholder="A 架 2 层" />
        </GlassField>
        <GlassField label="状态">
          <GlassInput
            :model-value="page.enabled ? 'on' : 'off'"
            :options="[
              { value: 'on', label: '启用' },
              { value: 'off', label: '停用（不可用于新单据）' },
            ]"
            @update:model-value="(v) => (page.enabled = String(v) === 'on')"
          />
        </GlassField>
        <GlassField label="物料图片">
          <div class="flex items-center gap-2">
            <img v-if="imgUrl" :src="imgUrl" class="h-12 w-12 rounded-[12px] object-cover" alt="物料图片" />
            <label class="cursor-pointer rounded-[12px] border border-glass-line px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-nv-2">
              选择图片
              <input type="file" class="hidden" accept="image/*" @change="pickImage" />
            </label>
            <span class="text-[11px] text-ink-4">≤3MB</span>
          </div>
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="page.remark" placeholder="选填" />
        </GlassField>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" variant="ghost" @click="page.open = false">取消</GlassButton>
          <GlassButton size="sm" variant="primary" @click="save">保存</GlassButton>
        </div>
      </template>
    </GlassModal>

    <GlassModal
      :open="codeTab.open"
      :title="`条码对照 · ${codeTab.materialName}`"
      subtitle="一个物料可以挂多个码：商品码按件、箱码按整箱、机身码指向具体那一台"
      width="620px"
      @close="codeTab.open = false"
    >
      <div class="mb-3 rounded-[14px] border border-glass-line bg-nv-1/60 p-3">
        <div class="grid gap-2 sm:grid-cols-[1.4fr_1fr_0.8fr]">
          <GlassField label="条码">
            <GlassInput v-model="codeForm.code" placeholder="扫码枪扫一下，或手输" @enter="addCode" />
          </GlassField>
          <GlassField label="类型">
            <GlassInput
              :model-value="codeForm.kind"
              :options="BARCODE_KIND_OPTIONS.map((o) => ({ value: o.value, label: o.label }))"
              @update:model-value="(v) => (codeForm.kind = String(v ?? 'sku') as MaterialBarcodeKind)"
            />
          </GlassField>
          <GlassField label="每码件数">
            <GlassInput
              v-model="codeForm.qtyPerCode"
              type="number"
              :disabled="codeForm.kind !== 'box'"
              :placeholder="codeForm.kind === 'box' ? '整箱数量' : '1'"
            />
          </GlassField>
        </div>
        <div class="mt-2 flex items-center justify-between gap-2">
          <p class="text-[12px] text-ink-4">
            {{ BARCODE_KIND_OPTIONS.find((o) => o.value === codeForm.kind)?.hint }}
          </p>
          <GlassButton size="sm" variant="primary" @click="addCode">登记条码</GlassButton>
        </div>
      </div>

      <GlassEmpty v-if="!codeList.length" compact text="还没有登记条码" hint="只靠物料编码也能扫，但登记条码后可用厂家码 / 箱码" />
      <ul v-else class="space-y-1.5">
        <li
          v-for="c in codeList"
          :key="c.id"
          class="flex items-center justify-between gap-2 rounded-[12px] border border-glass-line px-3 py-2 text-[12px]"
        >
          <span class="t-num min-w-0 truncate text-ink-1">{{ c.code }}</span>
          <span class="flex shrink-0 items-center gap-2">
            <GlassBadge :label="barcodeKindLabel(c.kind)" :tone="c.kind === 'box' ? 'violet' : c.kind === 'sn' ? 'teal' : 'accent'" size="xs" />
            <span class="t-num text-ink-3">{{ c.kind === 'box' ? `×${c.qtyPerCode}` : '×1' }}</span>
            <GlassButton size="xs" variant="ghost" @click="removeCode(c)">删除</GlassButton>
          </span>
        </li>
      </ul>
    </GlassModal>
  </div>
</template>