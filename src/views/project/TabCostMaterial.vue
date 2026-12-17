<script setup lang="ts">
import { ref } from 'vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import TabCosts from './TabCosts.vue'
import TabBom from './TabBom.vue'
import type { Project } from '@/models'

defineProps<{ projectId: string; project: Project }>()

const mode = ref<'cost' | 'bom'>('cost')
</script>

<template>
  <div>
    <GlassSegmented
      v-model="mode"
      :options="[
        { value: 'cost', label: '成本明细' },
        { value: 'bom', label: '材料预算' },
      ]"
      class="mb-3"
    />
    <TabCosts v-if="mode === 'cost'" :project-id="projectId" :project="project" />
    <TabBom v-else :project-id="projectId" :project="project" />
  </div>
</template>
