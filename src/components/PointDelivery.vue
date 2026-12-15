<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { db } from "@/database";
import { apiPost, refreshHandoff } from "@/data/remote";
import { getStoredServerSession } from "@/data/serverSession";
import { usePermission } from "@/composables/usePermission";
import { useAppStore } from "@/stores/app";
import { useToast } from "@/composables/useToast";
import GlassSheet from "@/components/glass/GlassSheet.vue";
import GlassButton from "@/components/glass/GlassButton.vue";
import type {
  BomItem,
  ProjectChange,
  Material,
  Employee,
  Settlement,
  Acceptance,
  PurchaseOrderItem,
  WorkQuantity,
  StockTransaction,
} from "@/models";
const props = defineProps<{
  step: "change" | "purchase" | "work" | "acceptance" | "settlement";
}>();
const emit = defineEmits<{ saved: [] }>();
const labels = {
  change: "点位变更",
  purchase: "点位采购",
  work: "点位报工",
  acceptance: "点位验收",
  settlement: "点位结算",
};
const app = useAppStore(),
  session = getStoredServerSession(),
  { canEdit, canView } = usePermission(),
  toast = useToast();
const open = ref(false),
  loading = ref(false),
  saving = ref(false),
  error = ref(""),
  pid = ref(""),
  bid = ref("");
const items = ref<BomItem[]>([]),
  changes = ref<ProjectChange[]>([]),
  materials = ref<Material[]>([]),
  orders = ref<PurchaseOrderItem[]>([]),
  work = ref<WorkQuantity[]>([]),
  checks = ref<Acceptance[]>([]),
  bills = ref<Settlement[]>([]),
  movements = ref<StockTransaction[]>([]),
  employees = ref<Employee[]>([]);
const b = computed(() => items.value.find((v) => v.id === bid.value)),
  history = computed(() =>
    changes.value.filter((v) => v.bomItemId === bid.value),
  ),
  pending = computed(() => history.value.find((v) => v.status === "pending")),
  accepted = computed(() =>
    checks.value.find((v) => v.bomItemId === bid.value && v.result === "pass"),
  ),
  bill = computed(() => bills.value.find((v) => v.bomItemId === bid.value));
const lines = computed(() =>
    orders.value.filter((i) => i.bomItemId === bid.value),
  ),
  ordered = computed(() => lines.value.reduce((n, i) => n + i.quantity, 0)),
  arrived = computed(() =>
    lines.value.reduce((n, i) => n + (i.receivedQty || 0), 0),
  ),
  installed = computed(() =>
    work.value
      .filter((i) => i.bomItemId === bid.value)
      .reduce((n, i) => n + i.quantity, 0),
  );
const available = computed(() => {
  const mid = b.value?.materialId;
  if (!mid) return 0;
  const ids = new Set(
    items.value.filter((i) => i.materialId === mid).map((i) => i.id),
  );
  const issued = movements.value
    .filter((t) => t.materialId === mid)
    .reduce(
      (n, t) =>
        n +
        (t.toWhere === "CONSUME"
          ? t.quantity
          : t.fromWhere === "CONSUME"
            ? -t.quantity
            : 0),
      0,
    );
  return Math.max(
    0,
    Math.min(
      b.value!.planQty - installed.value,
      arrived.value - installed.value,
      issued -
        work.value
          .filter((w) => w.bomItemId && ids.has(w.bomItemId))
          .reduce((n, w) => n + w.quantity, 0),
    ),
  );
});
const qty = ref<number | string>(""),
  price = ref<number | string>(""),
  impact = ref<number | string>(0),
  note = ref(""),
  party = ref(""),
  mid = ref(""),
  who = ref("");
function reset() {
  qty.value = "";
  note.value = "";
  impact.value = 0;
  price.value = bill.value?.submittedAmount ?? "";
  party.value =
    props.step === "settlement"
      ? app.projects.find((i) => i.id === pid.value)?.customer || ""
      : "";
  mid.value = b.value?.materialId || "";
  who.value = session?.employeeId || "";
  error.value = "";
}
watch(bid, reset);
let version = 0;
async function load() {
  refreshHandoff();
  const current = ++version;
  loading.value = true;
  error.value = "";
  const id = pid.value;
  try {
    const [bom, cs, ms, os, ls, ws, ac, ss, es, tx] = await Promise.all([
      db.bomItems.toArray(),
      canView("change") ? db.changes.toArray() : [],
      props.step === "purchase" ? db.materials.toArray() : [],
      db.orders.toArray(),
      db.orderItems.toArray(),
      db.workQty.toArray(),
      canView("acceptance") ? db.acceptances.toArray() : [],
      props.step === "settlement" ? db.settlements.toArray() : [],
      props.step === "work" && !session?.employeeId
        ? db.employees.toArray()
        : [],
      props.step === "work" ? db.stockTx.toArray() : [],
    ]);
    if (current !== version) return;
    items.value = bom.filter(
      (x) =>
        x.projectId === id &&
        Number.isInteger(x.planQty) &&
        ["个", "台", "套", "点", "处", "口"].includes(x.unit),
    );
    changes.value = cs.filter((c) => c.projectId === id);
    materials.value = ms;
    movements.value = tx.filter((t) => t.projectId === id);
    employees.value = es;
    const ids = new Set(
      os
        .filter(
          (o) =>
            o.projectId === id && !["draft", "canceled"].includes(o.status),
        )
        .map((o) => o.id),
    );
    orders.value = ls.filter((l) => ids.has(l.orderId));
    work.value = ws.filter((w) => w.projectId === id);
    checks.value = ac.filter((a) => a.projectId === id);
    bills.value = ss.filter((s) => s.projectId === id);
    if (!b.value) bid.value = items.value[0]?.id || "";
    reset();
  } catch {
    items.value = [];
    error.value = "加载失败，请重新打开核对";
  } finally {
    if (current === version) loading.value = false;
  }
}
function show() {
  open.value = true;
  pid.value = app.settings.currentProjectId || app.projects[0]?.id || "";
  bid.value = "";
  void load();
}
async function send(path: string, action = "") {
  const item = b.value;
  if (!item || saving.value) return;
  if (
    (path === "orders/points" ||
      path === "settlements/submit-points" ||
      action === "review") &&
    price.value === ""
  ) {
    error.value = "请填写金额或单价";
    return;
  }
  saving.value = true;
  error.value = "";
  try {
    const result = await apiPost<{ code?: string }>("/" + path, {
      action,
      projectId: pid.value,
      bomItemId: item.id,
      id: pending.value?.id || bill.value?.id,
      expected: props.step === "work" ? installed.value : item.planQty,
      qty:
        props.step === "purchase"
          ? item.planQty - ordered.value
          : props.step === "change" || props.step === "work"
            ? Number(qty.value)
            : item.planQty,
      impact: Number(impact.value),
      customer: party.value,
      supplier: party.value,
      materialId: mid.value,
      location: note.value,
      handlerId: who.value,
      note: note.value,
      reason: note.value,
      price: Number(price.value),
    });
    toast.ok(
      result.code
        ? "已提交采购申请 " + result.code
        : labels[props.step] + "已保存",
    );
    await load();
    emit("saved");
    if (action === "approve") await app.reloadProjects();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "请核对单据后重试";
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <GlassButton
    v-if="
      session &&
      canEdit(step === 'work' ? 'report' : step) &&
      canView('material') &&
      canView('purchase') &&
      canView('report')
    "
    size="sm"
    @click="show"
    >{{ labels[step] }}</GlassButton
  >
  <GlassSheet
    :open="open"
    :title="labels[step]"
    subtitle="按项目清单逐项交接"
    @close="!saving && (open = false)"
  >
    <fieldset :disabled="saving || loading" class="handoff">
      <label
        >项目<select v-model="pid" @change="load">
          <option v-for="p in app.projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select></label
      >
      <p v-if="loading">正在核对…</p>
      <p v-else-if="!items.length">
        请先在项目清单中添加按点、个、台、套、处或口计量的条目。
      </p>
      <template v-else-if="b">
        <label
          >点位清单<select v-model="bid">
            <option v-for="i in items" :key="i.id" :value="i.id">
              {{ i.name }} · {{ i.planQty }}{{ i.unit }}
            </option>
          </select></label
        >
        <div class="track">
          <span
            v-for="(n, k) in {
              计划: b.planQty,
              采购: ordered,
              到货: arrived,
              实完: installed,
              验收: accepted?.pointQty || 0,
            }"
            :key="k"
            >{{ k }}<b>{{ n }}</b></span
          >
        </div>
        <p v-for="c in history" :key="c.id" class="break-words">
          {{ c.before }} → {{ c.after }} · {{ c.reason }} ·
          {{
            c.status === "approved"
              ? "已批准"
              : c.status === "rejected"
                ? "已驳回"
                : "待审批"
          }}
          {{ c.approver }}
        </p>
        <template v-if="pending"
          ><p>本次合同增减 ¥{{ pending.amountImpact }}，待审批。</p>
          <div v-if="step === 'change'" class="flex gap-2">
            <GlassButton @click="send('changes/decide', 'reject')"
              >驳回</GlassButton
            ><GlassButton
              variant="primary"
              @click="send('changes/decide', 'approve')"
              >批准变更</GlassButton
            >
          </div></template
        >
        <p v-else-if="accepted && step !== 'settlement'">
          已验收 · {{ accepted.opinion }}
        </p>
        <template v-else-if="step === 'change'"
          ><label
            >增减数量（减少填负数）<input
              v-model="qty"
              type="number"
              placeholder="例如 2 或 -1" /></label
          ><label
            >合同增减额（元）<input
              v-model="impact"
              type="number"
              step="0.01" /></label
          ><label
            >变更原因<input v-model="note" placeholder="填写签证编号或变更依据"
          /></label>
          <p>变更后 {{ b.planQty + Number(qty) }} {{ b.unit }}</p>
          <GlassButton variant="primary" @click="send('changes/propose')"
            >提交变更</GlassButton
          ></template
        >
        <template v-else-if="step === 'purchase'"
          ><p v-if="ordered >= b.planQty">
            申请已覆盖计划，请由另一名采购人员批准后按单入库。
          </p>
          <template v-else
            ><label
              >采购物料<select v-model="mid">
                <option value="">请选择同单位物料</option>
                <option
                  v-for="m in materials.filter(
                    (x) =>
                      x.unit === b?.unit &&
                      (!b.materialId || b.materialId === x.id),
                  )"
                  :key="m.id"
                  :value="m.id"
                >
                  {{ m.name }} · {{ m.code }}
                </option>
              </select></label
            ><label>供应商<input v-model="party" /></label
            ><label
              >采购单价（元）<input v-model="price" type="number" step="0.01"
            /></label>
            <p>
              需采购 {{ b.planQty - ordered }}{{ b.unit }} · ¥{{
                ((b.planQty - ordered) * Number(price)).toFixed(2)
              }}
            </p>
            <GlassButton variant="primary" @click="send('orders/points')"
              >提交采购申请</GlassButton
            ></template
          ></template
        >
        <template v-else-if="step === 'work'"
          ><p v-if="available <= 0">
            {{
              installed >= b.planQty
                ? "已完成，等待验收"
                : "暂无可报数量，请核对采购到货及项目领用"
            }}
          </p>
          <template v-else
            ><p>
              本次最多可报 {{ available }} {{ b.unit }}，已扣除同物料其他报工。
            </p>
            <label v-if="!session?.employeeId"
              >施工员<select v-model="who">
                <option v-for="e in employees" :key="e.id" :value="e.id">
                  {{ e.name }}
                </option>
              </select></label
            ><label>施工位置<input v-model="note" /></label
            ><label>本次完成数量<input v-model="qty" type="number" /></label
            ><GlassButton variant="primary" @click="send('work-qty/points')"
              >提交施工量</GlassButton
            ></template
          ></template
        >
        <template v-else-if="step === 'acceptance'"
          ><p v-if="installed !== b.planQty || arrived < b.planQty">
            待到货、施工完成后再验收。
          </p>
          <template v-else
            ><label
              >验收依据<input
                v-model="note"
                placeholder="签收人、验收单号或复测结果" /></label
            ><GlassButton variant="primary" @click="send('acceptances/points')"
              >确认点位验收</GlassButton
            ></template
          ></template
        >
        <template v-else-if="step === 'settlement'"
          ><p v-if="!accepted">尚未验收，不能送审。</p>
          <template v-else-if="!bill"
            ><p>{{ accepted.opinion }}</p>
            <label>结算对象<input v-model="party" /></label
            ><label
              >对客结算单价（元）<input
                type="number"
                v-model="price"
                step="0.01"
            /></label>
            <p>送审金额 ¥{{ (Number(price) * b.planQty).toFixed(2) }}</p>
            <GlassButton
              variant="primary"
              @click="send('settlements/submit-points')"
              >按验收量送审</GlassButton
            ></template
          >
          <template v-else
            ><p>
              {{ bill.status }} · {{ bill.counterparty }} · 送审 ¥{{
                bill.submittedAmount
              }}
              · 审定 ¥{{ bill.approvedAmount }}
            </p>
            <template v-if="bill.status === '送审'"
              ><label
                >审定金额（元）<input
                  type="number"
                  step="0.01"
                  v-model="price" /></label
              ><GlassButton
                variant="primary"
                @click="send('settlements/review-points', 'review')"
                >确认审定</GlassButton
              ></template
            ><GlassButton
              v-if="bill.status === '已审定'"
              variant="primary"
              @click="send('settlements/review-points', 'settle')"
              >确认结算</GlassButton
            >
            <p>结算不代表已收款，请按银行流水另行登记到账。</p></template
          ></template
        >
      </template>
      <p v-if="error" role="alert" class="text-risk">{{ error }}</p>
    </fieldset>
    <template #footer
      ><GlassButton :disabled="saving" @click="open = false"
        >返回列表</GlassButton
      ></template
    ></GlassSheet
  >
</template>
