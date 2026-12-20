<script setup lang="ts">
/** 联系人：按类别 / 项目筛选，可关联多个项目 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { contactService } from '@/services/contactService'
import { CONTACT_CATEGORY, labelOf } from '@/constants'
import type { Contact, ContactCategory } from '@/models'
import { Building2, Mail, MessageCircle, Phone, Search, Trash2 } from '@lucide/vue'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const { projOptions, projName } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const keyword = ref('')
const category = ref<string>('')
const contacts = ref<Contact[]>([])
const loading = ref(false)
const loadError = ref('')

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const CAT_OPTS = computed(() => [{ value: '', label: '全部类别' }, ...CONTACT_CATEGORY.map((c) => ({ value: c.value, label: c.label }))])

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return contacts.value.filter((c) => {
    const okP = pid.value === '' || (c.projectIds ?? []).includes(pid.value)
    const okC = category.value === '' || c.category === category.value
    const okK = !k || [c.name, c.company, c.position, c.phone, c.email].some((v) => (v ?? '').toLowerCase().includes(k))
    return okP && okC && okK
  })
})

/** 由姓名派生稳定头像色相 */
function hueOf(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360
  return h
}

const countByCat = computed(() => {
  const m: Record<string, number> = {}
  contacts.value.forEach((c) => (m[c.category] = (m[c.category] ?? 0) + 1))
  return m
})

const columns = [
  { key: 'name', label: '姓名' },
  { key: 'category', label: '类别' },
  { key: 'company', label: '单位' },
  { key: 'position', label: '职务' },
  { key: 'phone', label: '电话' },
  { key: 'wechat', label: '微信 / 邮箱' },
  { key: 'projects', label: '关联项目' },
  { key: 'op', label: '操作' },
]

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    contacts.value = await contactService.list()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const open = ref(false)
const form = ref<Partial<Contact>>({})
function patch<K extends keyof Contact>(k: K, v: unknown) {
  form.value = { ...form.value, [k]: v }
}
function openNew() {
  form.value = { category: 'owner', projectIds: pid.value ? [pid.value] : [] }
  open.value = true
}
function openEdit(c: Contact) {
  form.value = { ...c }
  open.value = true
}
async function save() {
  const f = form.value
  if (!f.name) {
    toast.warn('请填写联系人姓名')
    return
  }
  if (!f.phone) {
    toast.warn('请填写联系电话')
    return
  }
  const data = {
    name: f.name,
    category: (f.category ?? 'other') as ContactCategory,
    company: f.company,
    position: f.position,
    phone: f.phone,
    email: f.email,
    wechat: f.wechat,
    projectIds: f.projectIds ?? [],
    remark: f.remark,
  }
  if (f.id) {
    await contactService.update(f.id, data)
    toast.ok('已保存', f.name)
  } else {
    await contactService.create(data)
    toast.ok('已新增联系人', f.name)
  }
  open.value = false
  await load()
}
async function remove(c: Contact) {
  if (!(await confirmAction({
    title: '删除联系人',
    message: `联系人「${c.name}」会被删除，历史往来记录保留，不可撤销。`,
    tone: 'danger',
  }))) return
  await contactService.remove(c.id)
  toast.ok('已删除', c.name)
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="联系人" :subtitle="`${contacts.length} 位联系人 · 覆盖 ${projOptions().length} 个项目`">
      <template #actions>
        <GlassButton v-if="canEdit('contact')" variant="primary" size="sm" @click="openNew">新增联系人</GlassButton>
      </template>
    </PageHeader>

    <div class="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      <button
        v-for="c in CONTACT_CATEGORY"
        :key="c.value"
        type="button"
        class="focus-ring rounded-[16px] p-3 text-left transition-all duration-200"
        :class="category === c.value ? 'glass glass-hover' : 'bg-nv-1 hover:bg-nv-3'"
        @click="category = category === c.value ? '' : c.value"
      >
        <div class="t-num text-[20px] font-semibold text-ink-1">{{ countByCat[c.value] ?? 0 }}</div>
        <div class="mt-0.5 text-[12px]" :style="{ color: c.color }">{{ c.label }}</div>
      </button>
    </div>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[200px] flex-1">
          <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索姓名 / 单位 / 职务 / 电话">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="category" :options="CAT_OPTS" size="sm" />
        <GlassInput v-model="pid" :options="PROJ_OPTS" size="sm" class="min-w-[190px]" />
      </div>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r: Contact) => r.id"
      empty-text="暂无联系人"
      @new="openNew"
      @row-click="(r: Contact) => canEdit('contact') && openEdit(r)"
    >
      <template #row="{ row }">
          <td class="px-4 py-3">
            <div class="flex items-center gap-2.5">
              <GlassAvatar :name="row.name" :hue="hueOf(row.name)" :size="32" />
              <span class="font-medium text-ink-1">{{ row.name }}</span>
            </div>
          </td>
          <td class="px-4 py-3">
            <GlassBadge :label="labelOf(CONTACT_CATEGORY, row.category)" :tone="CONTACT_CATEGORY.find((c) => c.value === row.category)?.tone" size="xs" />
          </td>
          <td class="px-4 py-3 text-ink-2">{{ row.company || '—' }}</td>
          <td class="px-4 py-3 text-ink-3">{{ row.position || '—' }}</td>
          <td class="t-num px-4 py-3 text-ink-2">{{ row.phone }}</td>
          <td class="px-4 py-3 text-ink-3">{{ row.wechat || row.email || '—' }}</td>
          <td class="px-4 py-3">
            <div class="flex flex-wrap gap-1">
              <GlassBadge v-for="p in (row.projectIds ?? []).slice(0, 2)" :key="p" :label="projName(p)" tone="accent" size="xs" />
              <span v-if="(row.projectIds ?? []).length > 2" class="text-[12px] text-ink-4">+{{ (row.projectIds ?? []).length - 2 }}</span>
              <span v-if="!(row.projectIds ?? []).length" class="text-ink-4">—</span>
            </div>
          </td>
          <td class="px-4 py-3">
            <div class="flex items-center gap-1.5">
              <a
                :href="`tel:${row.phone}`"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-accent/12 hover:text-accent"
                title="拨号"
                @click.stop
              >
                <Phone class="h-3.5 w-3.5" />
              </a>
              <button
                v-if="canEdit('contact')"
                type="button"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
                title="删除"
                @click.stop="remove(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[16px] p-3.5" @click="canEdit('contact') && openEdit(row)">
            <div class="flex items-start gap-3">
              <GlassAvatar :name="row.name" :hue="hueOf(row.name)" :size="38" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</span>
                  <GlassBadge :label="labelOf(CONTACT_CATEGORY, row.category)" :tone="CONTACT_CATEGORY.find((c) => c.value === row.category)?.tone" size="xs" />
                </div>
                <div class="mt-0.5 truncate text-[12px] text-ink-3">
                  {{ row.company || '—' }}<span v-if="row.position"> · {{ row.position }}</span>
                </div>
                <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-4">
                  <span class="inline-flex items-center gap-1"><Phone class="h-3 w-3" />{{ row.phone }}</span>
                  <span v-if="row.wechat" class="inline-flex items-center gap-1"><MessageCircle class="h-3 w-3" />{{ row.wechat }}</span>
                  <span v-if="row.email" class="inline-flex items-center gap-1"><Mail class="h-3 w-3" />{{ row.email }}</span>
                  <span class="inline-flex items-center gap-1"><Building2 class="h-3 w-3" />{{ (row.projectIds ?? []).length }} 个项目</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </CrudTable>

    <GlassSheet :open="open" :title="form.id ? '编辑联系人' : '新增联系人'" subtitle="联系人可关联多个项目" @close="open = false">
      <div class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="姓名" required>
          <GlassInput :model-value="form.name" placeholder="王主任" @update:model-value="(v) => patch('name', v)" />
        </GlassField>
        <GlassField label="类别" required>
          <GlassInput
            :model-value="form.category"
            :options="CONTACT_CATEGORY.map((c) => ({ value: c.value, label: c.label }))"
            @update:model-value="(v) => patch('category', v)"
          />
        </GlassField>
        <GlassField label="单位">
          <GlassInput :model-value="form.company" @update:model-value="(v) => patch('company', v)" />
        </GlassField>
        <GlassField label="职务">
          <GlassInput :model-value="form.position" @update:model-value="(v) => patch('position', v)" />
        </GlassField>
        <GlassField label="电话" required>
          <GlassInput type="tel" :model-value="form.phone" @update:model-value="(v) => patch('phone', v)" />
        </GlassField>
        <GlassField label="微信">
          <GlassInput :model-value="form.wechat" @update:model-value="(v) => patch('wechat', v)" />
        </GlassField>
        <GlassField label="邮箱" :span="2">
          <GlassInput type="email" :model-value="form.email" @update:model-value="(v) => patch('email', v)" />
        </GlassField>
        <GlassField label="关联项目" :span="2">
          <GlassInput
            type="textarea"
            :rows="2"
            :model-value="(form.projectIds ?? []).join(', ')"
            placeholder="留空表示暂不关联项目"
            @update:model-value="(v) => patch('projectIds', String(v).split(',').map((s) => s.trim()).filter(Boolean))"
          />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="form.remark" @update:model-value="(v) => patch('remark', v)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
