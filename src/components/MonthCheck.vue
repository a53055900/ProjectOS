<script setup lang="ts">
import { ref, onMounted, computed } from "vue";
import dayjs from "dayjs";
import { db } from "@/database";
import { useAppStore } from "@/stores/app";
import GlassSheet from "@/components/glass/GlassSheet.vue";
import GlassButton from "@/components/glass/GlassButton.vue";
import { periodCheck } from "@/metrics/periodCheck";
import type { LaborEntry, ProjectCost, Payment } from "@/models";
const props = defineProps<{ project: string }>();
const emit = defineEmits<{ close: [] }>();
const app = useAppStore();
const pid = ref(props.project || app.projects[0]?.id || "");
const month = ref(dayjs().format("YYYY-MM"));
const busy = ref(false),
  error = ref("");
const data = ref<[LaborEntry[], ProjectCost[], Payment[]]>([[], [], []]);
async function load() {
  busy.value = true;
  error.value = "";
  try {
    data.value = await Promise.all([
      db.laborEntries.toArray(),
      db.costs.toArray(),
      db.payments.toArray(),
    ]);
  } catch {
    error.value = "数据未加载完整，请重试";
  } finally {
    busy.value = false;
  }
}
onMounted(load);
const check = computed(() =>
  periodCheck(pid.value, month.value, ...data.value),
);
const labels = {
  opening: "期初欠分包款",
  confirmed: "本月确认产值",
  deducted: "本月扣款",
  paid: "本月实付",
  closing: "期末欠分包款",
  posted: "分包流水已记成本",
  difference: "实付减已记分包成本",
  cost: "项目已录总成本",
  received: "有逐笔凭证的合同实收",
} as const;
</script>
<template>
  <GlassSheet
    open
    title="月结核对"
    subtitle="按项目、月份核对分包与到账流水"
    @close="emit('close')"
  >
    <div class="grid gap-3 text-sm text-ink-1">
      <label
        >核对项目<select
          v-model="pid"
          class="block w-full min-h-11 rounded-xl bg-nv-2 px-3"
        >
          <option v-for="p in app.projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select></label
      >
      <label
        >核对月份<input
          v-model="month"
          type="month"
          class="block w-full min-h-11 rounded-xl bg-nv-2 px-3"
      /></label>
      <p v-if="busy">正在核对…</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <p v-else-if="!pid || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)">
        请选择项目和月份
      </p>
      <template v-else>
        <dl>
          <div
            v-for="(title, key) in labels"
            :key="key"
            class="flex justify-between gap-3 border-b border-glass-line py-2"
          >
            <dt>{{ title }}</dt>
            <dd
              class="t-num font-semibold"
              :class="
                key === 'difference' && check[key] ? 'text-risk' : 'text-ink-1'
              "
            >
              {{
                check[key].toLocaleString("zh-CN", {
                  style: "currency",
                  currency: "CNY",
                })
              }}
            </dd>
          </div>
        </dl>
        <p v-if="check.legacy" class="text-warn">
          本项目有
          {{ check.legacy }} 笔计划缺少完整逐笔记录，实收请核对银行流水。
        </p>
        <p v-if="check.manual" class="text-warn">
          另有 {{ check.manual }} 条人工或分包成本，请检查是否与确认产值重复。
        </p>
        <p class="text-ink-2">
          期末欠款 = 期初欠款 + 本月确认 − 扣款 −
          实付。负数表示预付。核对表只读，分包成本沿用付款记账。
        </p>
      </template>
    </div>
    <template #footer
      ><GlassButton :loading="busy" @click="load">刷新</GlassButton
      ><GlassButton variant="primary" @click="emit('close')"
        >完成核对</GlassButton
      ></template
    >
  </GlassSheet>
</template>
