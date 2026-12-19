<script setup lang="ts">
/**
 * 登记到账（09 包 B4：项目页与合同页共用同一张表单）
 *
 * 只做一件事：把「这一笔实际收到的钱」记进某一期回款计划里。
 * 金额上限由服务端原子校验（超收直接拒绝），这里只做前端提示；
 * 收款方式与回单附件跟着这一笔到账走，不改历史记录。
 */
import { computed, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { paymentService } from '@/services/contractService'
import { docService } from '@/services/docService'
import { useToast } from '@/composables/useToast'
import { money, n2, TODAY } from '@/utils'
import { PAYMENT_KIND, PAYMENT_METHOD, labelOf } from '@/constants'
import type { Payment, PaymentMethod } from '@/models'

const props = defineProps<{ open: boolean; payment: Payment | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const toast = useToast()

const rest = computed(() => (props.payment ? n2(props.payment.amount - props.payment.received) : 0))

const form = ref({ amount: 0, date: TODAY(), method: 'bank' as PaymentMethod, remark: '' })
const files = ref<Array<{ id: string; name: string }>>([])
const uploading = ref(false)
const saving = ref(false)

watch(
  () => props.open,
  (v) => {
    if (!v) return
    form.value = { amount: rest.value, date: TODAY(), method: 'bank', remark: '' }
    files.value = []
  },
)

async function pickFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const list = Array.from(input.files ?? [])
  input.value = ''
  if (!list.length || !props.payment) return
  if (files.value.length + list.length > 3) return toast.warn('回单最多 3 个文件')
  const big = list.find((f) => f.size > 10 * 1024 * 1024)
  if (big) return toast.warn(`${big.name} 超过 10MB`)
  uploading.value = true
  try {
    for (const f of list) {
      const doc = await docService.upload(props.payment.projectId, f, 'contract')
      files.value.push({ id: doc.id, name: doc.name })
    }
  } catch (err) {
    toast.error('上传失败', err instanceof Error ? err.message : '换个文件再试')
  } finally {
    uploading.value = false
  }
}

function removeFile(id: string) {
  files.value = files.value.filter((f) => f.id !== id)
}

async function submit() {
  const p = props.payment
  if (!p || saving.value) return
  const amt = n2(Number(form.value.amount))
  if (!Number.isFinite(amt) || amt <= 0) return toast.warn('请填写这次的实收金额')
  if (amt > rest.value + 0.004) return toast.warn(`本次最多可收 ${money(rest.value)}`)
  saving.value = true
  try {
    const r = await paymentService.receive(p.id, amt, form.value.date || TODAY(), {
      method: form.value.method,
      fileIds: files.value.map((f) => f.id),
      remark: form.value.remark,
    })
    toast.ok('已登记到账', r.settled ? `本期已结清（${money(r.applied)}）` : `本次 ${money(r.applied)} · 还差 ${money(r.remaining)}`)
    emit('saved')
    emit('close')
  } catch (err) {
    toast.error('登记失败', err instanceof Error ? err.message : '请刷新后重试')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <GlassModal :open="open" title="登记到账" width="520px" @close="emit('close')">
    <div v-if="payment" class="space-y-3">
      <div class="rounded-xl bg-nv-1 px-3 py-2 text-[12px] text-ink-2">
        <p class="text-ink-1">{{ labelOf(PAYMENT_KIND, payment.kind) }} · 计划 {{ payment.planDate }}</p>
        <p class="t-num mt-1">
          应收 {{ money(payment.amount) }} · 已收 {{ money(payment.received) }} ·
          <span class="font-medium text-warn">未收 {{ money(rest) }}</span>
        </p>
      </div>
      <GlassField label="本次实收" required>
        <GlassInput :model-value="form.amount" type="number" :placeholder="`最多 ${rest}`" @update:model-value="form = { ...form, amount: Number($event ?? 0) }" />
      </GlassField>
      <GlassField label="到账日期" required>
        <GlassInput v-model="form.date" type="date" />
      </GlassField>
      <GlassField label="收款方式">
        <GlassInput v-model="form.method" :options="PAYMENT_METHOD" />
      </GlassField>
      <GlassField label="到账回单" hint="银行回单、收款截图等，最多 3 个，单个 ≤10MB">
        <div class="flex flex-wrap items-center gap-2">
          <span v-for="f in files" :key="f.id" class="inline-flex items-center gap-1 rounded-full bg-nv-2 px-2 py-1 text-[12px] text-ink-2">
            {{ f.name }}
            <button type="button" class="text-ink-4 hover:text-risk" aria-label="移除回单" @click="removeFile(f.id)">×</button>
          </span>
          <label v-if="files.length < 3" class="cursor-pointer rounded-[12px] border border-glass-line px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-nv-2">
            {{ uploading ? '上传中…' : '选择文件' }}
            <input type="file" class="hidden" multiple accept="image/*,application/pdf" @change="pickFiles" />
          </label>
        </div>
      </GlassField>
      <GlassField label="备注">
        <GlassInput v-model="form.remark" placeholder="选填，例如票据号、经手人" />
      </GlassField>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <GlassButton size="sm" variant="ghost" @click="emit('close')">取消</GlassButton>
        <GlassButton size="sm" variant="primary" :loading="saving" @click="submit">确认到账</GlassButton>
      </div>
    </template>
  </GlassModal>
</template>