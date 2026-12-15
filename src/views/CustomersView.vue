<script setup lang="ts">
/** 客户管理（P1-13）：客户作为统一数据源，项目可引用，避免甲方名称散落各处 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { customerService } from '@/services/customerService'
import { money } from '@/utils'
import type { Customer } from '@/models'
import { Building2, Plus, Search, Trash2 } from '@lucide/vue'

const toast = useToast()
const { canEdit } = usePermission()
const customers = ref<(Customer & { count: number; amount: number; doing: number; done: number })[]>([])
const loading = ref(false)
const keyword = ref('')

const sheetOpen = ref(false)
const editing = ref<Partial<Customer> | null>(null)

async function load() {
  loading.value = true
  try {
    customers.value = await customerService.stats()
  } finally {
    loading.value = false
  }
}
onMounted(load)

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return customers.value
  return customers.value.filter((c) => [c.name, c.industry, c.taxNo, c.address].some((v) => (v ?? '').toLowerCase().includes(k)))
})

function openCreate() {
  editing.value = { name: '', contactIds: [] }
  sheetOpen.value = true
}
function openEdit(c: Customer) {
  editing.value = { ...c }
  sheetOpen.value = true
}

async function save() {
  const v = editing.value
  if (!v?.name?.trim()) return toast.warn('请填写客户名称')
  if (v.id) {
    const { id, ...rest } = v as Customer
    await customerService.update(id, rest as Partial<Customer>)
    toast.ok('客户已更新')
  } else {
    await customerService.create({ name: v.name.trim(), contactIds: v.contactIds ?? [], taxNo: v.taxNo, industry: v.industry, address: v.address, ownerId: v.ownerId, remark: v.remark } as Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('客户已新增')
  }
  sheetOpen.value = false
  editing.value = null
  await load()
}

async function remove(c: Customer & { count: number; amount: number; doing: number; done: number }) {
  if (c.count > 0) return toast.warn('该客户已关联项目，无法删除')
  await customerService.remove(c.id)
  toast.ok('已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="客户管理" subtitle="建设单位统一档案，项目引用后按客户维度自动汇总">
      <template #actions>
        <GlassInput v-model="keyword" placeholder="搜索客户" class="!w-44">
          <template #prefix><Search class="h-4 w-4 text-ink-3" /></template>
        </GlassInput>
        <GlassButton v-if="canEdit('customer')" variant="primary" size="sm" @click="openCreate">
          <Plus class="h-4 w-4" />新增客户
        </GlassButton>
      </template>
    </PageHeader>

    <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <GlassCard v-for="c in filtered" :key="c.id" padding="lg" class="hover:shadow-glass-md transition-shadow">
        <div class="flex items-start gap-3">
          <div class="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent/12 text-accent">
            <Building2 class="h-5 w-5" :stroke-width="2.2" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[15px] font-semibold text-ink-1">{{ c.name }}</p>
            <p class="mt-0.5 truncate text-[12px] text-ink-3">{{ c.industry || '—' }}<span v-if="c.taxNo"> · {{ c.taxNo }}</span></p>
          </div>
          <div v-if="canEdit('customer')" class="flex gap-1">
            <GlassButton size="sm" variant="ghost" @click="openEdit(c)">编辑</GlassButton>
            <button aria-label="删除客户" class="focus-ring grid h-8 w-8 place-items-center rounded-xl text-ink-3 hover:bg-risk/12 hover:text-risk" @click="remove(c)">
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>

        <div class="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-nv-1 p-3 text-center">
          <div>
            <p class="t-num text-[18px] font-semibold text-ink-1">{{ c.count }}</p>
            <p class="text-[12px] text-ink-3">项目数</p>
          </div>
          <div>
            <p class="t-num text-[18px] font-semibold text-ink-1">{{ c.doing }}/{{ c.done }}</p>
            <p class="text-[12px] text-ink-3">进行/完成</p>
          </div>
          <div>
            <p class="t-num text-[15px] font-semibold text-accent">{{ money(c.amount, true) }}</p>
            <p class="text-[12px] text-ink-3">合同总额</p>
          </div>
        </div>
        <p v-if="c.address" class="mt-2 truncate text-[12px] text-ink-4">{{ c.address }}</p>
      </GlassCard>

      <div v-if="!loading && !filtered.length" class="col-span-full rounded-2xl bg-nv-1 p-10 text-center text-[12.5px] text-ink-4">
        暂无客户，点击右上角「新增客户」
      </div>
    </div>

    <GlassSheet :open="sheetOpen" :title="editing?.id ? '编辑客户' : '新增客户'" size="auto" @close="sheetOpen = false">
      <div v-if="editing" class="grid w-[360px] gap-3.5">
        <GlassField label="客户名称" required>
          <GlassInput :model-value="editing.name" placeholder="甲方单位全称" @update:model-value="editing = { ...editing!, name: String($event) }" />
        </GlassField>
        <GlassField label="行业">
          <GlassInput :model-value="editing.industry" placeholder="如：地产 / 教育 / 医疗" @update:model-value="editing = { ...editing!, industry: String($event) }" />
        </GlassField>
        <GlassField label="统一社会信用代码">
          <GlassInput :model-value="editing.taxNo" placeholder="选填" @update:model-value="editing = { ...editing!, taxNo: String($event) }" />
        </GlassField>
        <GlassField label="地址">
          <GlassInput :model-value="editing.address" placeholder="选填" @update:model-value="editing = { ...editing!, address: String($event) }" />
        </GlassField>
        <GlassField label="备注">
          <GlassInput type="textarea" :rows="2" :model-value="editing.remark" @update:model-value="editing = { ...editing!, remark: String($event) }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
