<script setup lang="ts">
import { ref } from 'vue'
import { apiPost } from '@/data/remote'
import { getStoredServerSession } from '@/data/serverSession'
import { usePermission } from '@/composables/usePermission'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import type { ServiceTicket } from '@/models'
const props = defineProps<{ ticket: ServiceTicket }>(),
  emit = defineEmits<{ saved: [] }>()
const session = getStoredServerSession(),
  { canEdit } = usePermission(),
  { empOptions } = useLookups(),
  toast = useToast()
const open = ref(false),
  saving = ref(false),
  error = ref(''),
  note = ref(''),
  handler = ref(''),
  cost = ref<string | number>(0),
  oldSN = ref(''),
  newSN = ref('')
const labels = { open: '接单', processing: '登记维修', done: '复验', closed: '查看记录' }
function show() {
  open.value = true
  handler.value = props.ticket.handlerId || session?.employeeId || ''
  error.value = ''
  cost.value = props.ticket.cost || 0
  note.value = ''
  oldSN.value = ''
  newSN.value = ''
}
async function submit(action: string) {
  if (saving.value) return
  const t = props.ticket
  if (action === 'fix' && cost.value === '') {
    error.value = '请填写工单实际费用，免费填 0'
    return
  }
  saving.value = true
  error.value = ''
  try {
    const r = await apiPost<{ text: string }>('/tickets/repair', {
      id: t.id,
      projectId: t.projectId,
      version: t.updatedAt,
      action,
      handlerId: handler.value,
      note: note.value.trim(),
      cost: Number(cost.value),
      oldSN: oldSN.value.trim(),
      newSN: newSN.value.trim(),
    })
    toast.ok(r.text)
    open.value = false
    emit('saved')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败，请重新打开核对'
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <GlassButton v-if="session && (canEdit('aftersale') || ticket.status === 'closed')" size="sm" @click="show">{{
    labels[ticket.status]
  }}</GlassButton>
  <GlassSheet
    :open="open"
    :title="labels[ticket.status]"
    :subtitle="ticket.code + ' · ' + ticket.problem"
    @close="!saving && (open = false)"
  >
    <fieldset :disabled="saving" class="handoff">
      <p v-for="(log, i) in ticket.serviceLog" :key="i" class="break-words rounded-xl bg-nv-1 p-3">
        <small>{{ new Date(log.at).toLocaleString('zh-CN') }} · {{ log.actor }}</small
        ><br />{{ log.text }}
      </p>
      <template v-if="ticket.status === 'open'"
        ><label
          >处理人<select v-model="handler">
            <option value="">请选择</option>
            <option v-for="e in empOptions()" :key="e.value" :value="e.value">{{ e.label }}</option>
          </select></label
        ></template
      >
      <template v-if="ticket.status === 'processing'"
        ><template v-if="canEdit('device') && !ticket.replacementId"
          ><label>原设备 SN<input v-model="oldSN" placeholder="非设备维修可留空" /></label
          ><label>替换设备 SN<input v-model="newSN" placeholder="仅换机填写，须已领至本项目" /></label
        ></template>
        <label>维修结果<textarea v-model="note" rows="3" placeholder="故障、处理措施与复测结果"></textarea></label
        ><label>工单累计费用（元）<input v-model="cost" type="number" step="0.01" min="0" /></label>
        <p>不含已记入材料成本的备机。返工时按最新累计费用更新原成本。</p></template
      >
      <template v-if="ticket.status === 'done'"
        ><p>维修结果：{{ ticket.result }} · ¥{{ ticket.cost }}</p>
        <label>复验意见<textarea v-model="note" rows="3" placeholder="填写复测结果或退回原因"></textarea></label
      ></template>
      <p v-if="ticket.status === 'closed'">
        {{ ticket.verification || ticket.result || '已关闭' }} · ¥{{ ticket.cost }}
      </p>
      <p v-if="error" role="alert" class="text-risk">{{ error }}</p>
    </fieldset>
    <template #footer
      ><GlassButton v-if="ticket.status === 'open'" variant="primary" :loading="saving" @click="submit('take')"
        >确认接单</GlassButton
      ><GlassButton
        v-if="ticket.status === 'processing'"
        variant="primary"
        :loading="saving"
        @click="submit('fix')"
        >提交复验</GlassButton
      ><template v-if="ticket.status === 'done'"
        ><GlassButton :disabled="saving" @click="submit('reject')">退回重修</GlassButton
        ><GlassButton variant="primary" :loading="saving" @click="submit('pass')"
          >通过并关闭</GlassButton
        ></template
      ><GlassButton v-if="ticket.status === 'closed'" @click="open = false">返回</GlassButton></template
    >
  </GlassSheet>
</template>
