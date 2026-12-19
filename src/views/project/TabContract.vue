<script setup lang="ts">
/** 项目合同与回款（P1-1） */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import ReceivePaymentModal from '@/components/contract/ReceivePaymentModal.vue'
import { openAttachment } from '@/utils/attachment'
import { contractService, paymentService } from '@/services/contractService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { CONTRACT_STATUS, PAYMENT_KIND, PAYMENT_METHOD, labelOf } from '@/constants'
import { money, n2, TODAY } from '@/utils'
import type { Contract, Payment, Project } from '@/models'
import { Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const contracts = ref<Contract[]>([])
const payments = ref<Payment[]>([])
const loading = ref(true)
const open = ref(false)
const payOpen = ref(false)
const form = ref<Partial<Contract>>({})

const { errors: contractErr, markTouched: contractTouch, validate: validateContract } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { name: [required('合同名称')] },
)
const payForm = ref<Partial<Payment>>({})

async function load() {
  loading.value = true
  contracts.value = await contractService.byProject(props.projectId)
  payments.value = await paymentService.byProject(props.projectId)
  loading.value = false
}
onMounted(load)

function openCreate() {
  form.value = {
    projectId: props.projectId,
    customerName: props.project.customer,
    status: 'signed',
    signDate: TODAY(),
    amount: props.project.contractAmount,
    attachmentIds: [],
  }
  open.value = true
}

async function save() {
  const v = form.value
  validateContract()
  if (!v.name?.trim()) return toast.warn('请填写合同名称')
  const payload = { ...v, amount: Number(v.amount ?? 0), attachmentIds: v.attachmentIds ?? [] } as Omit<Contract, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) await contractService.update(v.id, payload)
  else await contractService.create({ ...payload, code: v.code || (await contractService.nextCode()) })
  toast.ok('已保存')
  open.value = false
  await load()
}

async function remove(c: Contract) {
  await contractService.remove(c.id)
  toast.info('已删除')
  await load()
}

function openPay(c: Contract) {
  payForm.value = {
    contractId: c.id,
    projectId: props.projectId,
    kind: 'progress',
    amount: 0,
    received: 0,
    planDate: TODAY(),
  }
  payOpen.value = true
}

async function savePay() {
  const v = payForm.value
  if (!v.contractId) return
  if (!v.amount || v.amount <= 0) return toast.warn('请填写应收金额')
  await paymentService.create({
    contractId: v.contractId,
    projectId: props.projectId,
    kind: v.kind ?? 'other',
    amount: Number(v.amount),
    received: Number(v.received ?? 0),
    planDate: v.planDate ?? TODAY(),
    receivedAt: v.receivedAt,
    invoiceNo: v.invoiceNo,
    remark: v.remark,
  })
  toast.ok('已添加回款计划')
  payOpen.value = false
  await load()
}

/** 登记到账：与合同页共用同一张表单（金额/日期/方式/回单附件），只收一次不写死全额 */
const receiveTarget = ref<Payment | null>(null)
const receiveOpen = ref(false)

function openReceive(p: Payment) {
  if (n2(p.amount - p.received) <= 0) return
  receiveTarget.value = p
  receiveOpen.value = true
}

const totalAmount = () => n2(payments.value.reduce((a, p) => a + p.amount, 0))
const totalReceived = () => n2(payments.value.reduce((a, p) => a + p.received, 0))
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">合同与回款</h3>
          <p class="mt-0.5 text-[12px] text-ink-3">
            应收 {{ money(totalAmount(), true) }} · 已收 {{ money(totalReceived(), true) }} · 未收
            <span class="text-warn">{{ money(totalAmount() - totalReceived(), true) }}</span>
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate"><Plus class="h-4 w-4" />新增合同</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !contracts.length" text="暂无合同" hint="登记合同后可拆分回款计划" />
      <div v-else class="space-y-2.5">
        <div v-for="c in contracts" :key="c.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="text-[13px] font-medium text-ink-1">{{ c.name }}</p>
              <p class="t-num mt-0.5 text-[12px] text-ink-4">{{ c.code }} · {{ c.customerName }} · {{ c.signDate }}</p>
            </div>
            <div class="flex items-center gap-2">
              <GlassBadge :label="labelOf(CONTRACT_STATUS, c.status)" size="xs" />
              <span class="t-num text-[14px] font-semibold text-ink-1">{{ money(c.amount, true) }}</span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-full bg-nv-2 px-2.5 py-1 text-[12px] text-ink-2 transition-colors hover:bg-nv-3 hover:text-ink-1"
                :aria-label="`为 ${c.name} 加回款计划`"
                @click="openPay(c)"
              >
                <Plus class="h-3.5 w-3.5" />回款计划
              </button>
              <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(c)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </GlassCard>

    <GlassCard title="回款计划" padding="lg">
      <GlassEmpty
        v-if="!payments.length"
        text="暂无回款计划"
        hint="点上方合同右侧的「回款计划」按节点拆期；收款后在「合同与回款」页对每一期登记到账。"
      />
      <ul v-else class="space-y-2">
        <li v-for="p in payments" :key="p.id" class="flex flex-wrap items-center gap-2 rounded-[16px] bg-nv-1 px-3.5 py-2.5">
          <GlassBadge :label="labelOf(PAYMENT_KIND, p.kind)" size="xs" :dot="false" />
          <span class="t-num text-[12px] text-ink-2">计划 {{ p.planDate }}</span>
          <span class="t-num flex-1 text-right text-[13px] text-ink-1">{{ money(p.received) }} / {{ money(p.amount) }}</span>
          <details v-if="p.receipts?.length" class="text-[11px] text-ink-3">
            <summary class="cursor-pointer text-accent">到账 {{ p.receipts.length }} 笔</summary>
            <div v-for="r in p.receipts" :key="r.id" class="flex flex-wrap items-center gap-1.5">
              {{ r.legacy ? '历史汇总 ' : '' }}{{ r.date || '待核对' }} {{ money(r.amount) }}
              <span v-if="r.method" class="text-ink-4">{{ labelOf(PAYMENT_METHOD, r.method) }}</span>
              <button v-for="fid in r.fileIds ?? []" :key="fid" type="button" class="text-accent underline" @click="openAttachment(fid)">回单</button>
            </div>
          </details>
          <GlassButton v-if="p.received < p.amount" size="sm" variant="secondary" @click="openReceive(p)">登记到账</GlassButton>
          <GlassBadge v-else label="已收讫" tone="ok" size="xs" />
        </li>
      </ul>
    </GlassCard>

    <GlassModal :open="open" title="合同信息" width="620px" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="合同名称" required :span="2" :error="contractErr.name">
          <GlassInput :model-value="form.name" @update:model-value="form = { ...form, name: String($event ?? '') }" @blur="contractTouch('name')" />
        </GlassField>
        <GlassField label="合同编号">
          <GlassInput :model-value="form.code" placeholder="留空自动生成" @update:model-value="form = { ...form, code: String($event ?? '') }" />
        </GlassField>
        <GlassField label="甲方">
          <GlassInput :model-value="form.customerName" @update:model-value="form = { ...form, customerName: String($event ?? '') }" />
        </GlassField>
        <GlassField label="合同金额（元）">
          <GlassInput :model-value="form.amount" type="number" @update:model-value="form = { ...form, amount: Number($event ?? 0) }" />
        </GlassField>
        <GlassField label="签订日期">
          <GlassInput :model-value="form.signDate" type="date" @update:model-value="form = { ...form, signDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="状态" :span="2">
          <GlassInput :model-value="form.status" :options="CONTRACT_STATUS" @update:model-value="form = { ...form, status: $event as Contract['status'] }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassModal>

    <GlassModal :open="payOpen" title="新增回款计划" width="560px" @close="payOpen = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="款项类型">
          <GlassInput :model-value="payForm.kind" :options="PAYMENT_KIND" @update:model-value="payForm = { ...payForm, kind: $event as Payment['kind'] }" />
        </GlassField>
        <GlassField label="计划收款日">
          <GlassInput :model-value="payForm.planDate" type="date" @update:model-value="payForm = { ...payForm, planDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="应收金额">
          <GlassInput :model-value="payForm.amount" type="number" @update:model-value="payForm = { ...payForm, amount: Number($event ?? 0) }" />
        </GlassField>
        <GlassField label="已收金额">
          <GlassInput :model-value="payForm.received" type="number" @update:model-value="payForm = { ...payForm, received: Number($event ?? 0) }" />
        </GlassField>
        <GlassField label="发票号" :span="2">
          <GlassInput :model-value="payForm.invoiceNo" @update:model-value="payForm = { ...payForm, invoiceNo: String($event ?? '') }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="payOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="savePay">保存</GlassButton>
      </template>
    </GlassModal>

    <ReceivePaymentModal :open="receiveOpen" :payment="receiveTarget" @close="receiveOpen = false" @saved="load" />
  </div>
</template>
