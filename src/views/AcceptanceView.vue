<script setup lang="ts">
/** 验收总览（全局版）：跨项目验收记录 + 待验收统计 + 新增 / 删除 */
import { computed, onMounted, ref, watch } from 'vue'
import PointDelivery from '@/components/PointDelivery.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { acceptanceService } from '@/services/acceptanceService'
import { db } from '@/database'
import { ACCEPTANCE_TYPE, ACCEPTANCE_RESULT, colorOf, type Option } from '@/constants'
import { fmtDate } from '@/utils'
import type { Acceptance, AcceptanceType, AcceptanceResult } from '@/models'
import { Plus, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { projOptions, projOf } = useLookups()
const { ok, err } = useToast()

const list = ref<Acceptance[]>([])
const pending = ref(0)
const loading = ref(true)
const sel = ref<string>(app.settings.currentProjectId)
const newOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)

watch(sel, (v) => void app.setCurrentProject(v))

async function load() {
  loading.value = true
  const all = await db.acceptances.toArray()
  list.value = pid.value ? all.filter((a) => a.projectId === pid.value) : all
  pending.value = (await acceptanceService.pending()).length
  loading.value = false
}

onMounted(load)

const typeOpt = (v: AcceptanceType) => (ACCEPTANCE_TYPE.find((o: Option<AcceptanceType>) => o.value === v) ?? ACCEPTANCE_TYPE[0]!)
const resultOpt = (v: AcceptanceResult) => (ACCEPTANCE_RESULT.find((o: Option<AcceptanceResult>) => o.value === v) ?? ACCEPTANCE_RESULT[0]!)

/* ----- 新增 ----- */
const nProj = ref<string>(pid.value || app.projects[0]?.id || '')
const nType = ref<AcceptanceType>('internal')
const nResult = ref<AcceptanceResult>('pass')
const nDate = ref<string>(new Date().toISOString().slice(0, 10))
const nOpinion = ref<string>('')
const nRect = ref<string>('')

async function submitNew() {
  if (!nProj.value) return err('请选择项目')
  const owner = projOf(nProj.value)?.ownerId
  await acceptanceService.create({
    projectId: nProj.value,
    type: nType.value,
    date: nDate.value,
    memberIds: owner ? [owner] : [],
    result: nResult.value,
    rectifications: nRect.value.split('\n').map((s) => s.trim()).filter(Boolean),
    opinion: nOpinion.value || undefined,
    photoIds: [],
    attachmentIds: [],
  })
  ok('已新增验收记录')
  newOpen.value = false
  nOpinion.value = ''
  nRect.value = ''
  await load()
}
async function remove(a: Acceptance) {
  await acceptanceService.remove(a.id)
  ok('已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="验收总览" subtitle="跨项目验收记录">
      <template #actions>
        <PointDelivery step="acceptance" @saved="load" />
        <GlassButton variant="primary" size="sm" @click="newOpen = true">
          <Plus class="h-4 w-4" :stroke-width="2.4" />新增验收
        </GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4 mb-3">
      <GlassStat label="记录总数" :value="list.length" unit="条" tone="accent" />
      <GlassStat label="待验收项目" :value="pending" unit="个" tone="violet" hint="状态为待验收且无通过甲方验收" />
    </div>

    <GlassCard padding="sm" class="mb-3">
      <GlassInput v-model="sel" size="sm" :options="projOpts" />
    </GlassCard>

    <GlassEmpty v-if="!list.length && !loading" text="暂无验收记录" />

    <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <GlassCard v-for="a in list" :key="a.id" padding="md" hover press>
        <div class="flex items-start justify-between gap-2">
          <GlassBadge :label="typeOpt(a.type).label" :tone="typeOpt(a.type).tone" />
          <GlassBadge :label="resultOpt(a.result).label" :color="colorOf(ACCEPTANCE_RESULT, a.result)" />
        </div>
        <p class="t-num mt-2 text-[12px] text-ink-3">{{ fmtDate(a.date) }}</p>

        <div class="mt-3 flex items-center gap-1.5">
          <GlassAvatar v-for="m in a.memberIds" :key="m" :name="m" :size="22" />
          <span v-if="!a.memberIds.length" class="text-[12px] text-ink-4">无参与人</span>
        </div>

        <p v-if="a.opinion" class="mt-3 text-[12.5px] leading-relaxed text-ink-2">{{ a.opinion }}</p>

        <ul v-if="a.rectifications.length" class="mt-2.5 space-y-1">
          <li v-for="(r, i) in a.rectifications" :key="i" class="flex gap-1.5 text-[12px] text-warn">
            <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-warn/70" />{{ r }}
          </li>
        </ul>

        <button type="button" class="mt-3 flex items-center gap-1 text-[12px] text-ink-4 transition-colors hover:text-risk" v-if="!a.bomItemId" @click="remove(a)">
          <Trash2 class="h-3.5 w-3.5" />删除
        </button>
      </GlassCard>
    </div>

    <GlassSheet :open="newOpen" title="新增验收" subtitle="填写验收结论" @close="newOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="nProj" label="项目" :options="projOptions()" />
        <div class="grid grid-cols-2 gap-2.5">
          <GlassInput v-model="nType" label="类型" :options="ACCEPTANCE_TYPE" />
          <GlassInput v-model="nResult" label="结果" :options="ACCEPTANCE_RESULT" />
        </div>
        <GlassInput v-model="nDate" label="日期" type="date" />
        <GlassInput v-model="nOpinion" label="验收意见" type="textarea" :rows="2" />
        <GlassInput v-model="nRect" label="整改项（每行一条）" type="textarea" :rows="2" placeholder="如：2 号点位画面偏斜需复调" />
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="newOpen = false">取消</GlassButton>
          <GlassButton variant="primary" block @click="submitNew">保存</GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>
