<script setup lang="ts">
import { ref } from 'vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import TabDevices from './TabDevices.vue'
import TabDocs from './TabDocs.vue'
import type { Project } from '@/models'

defineProps<{ projectId: string; project: Project }>()

const mode = ref<'device' | 'doc'>('device')
</script>

<template>
  <div>
    <GlassSegmented
      v-model="mode"
      :options="[
        { value: 'device', label: '设备资产' },
        { value: 'doc', label: '项目资料' },
      ]"
      class="mb-3"
    />
    <TabDevices v-if="mode === 'device'" :project-id="projectId" :project="project" />
    <TabDocs v-else :project-id="projectId" :project="project" />
  </div>
</template>
