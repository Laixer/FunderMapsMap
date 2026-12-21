<script setup lang="ts">
// Where a follow-up action stands, as a small label: the word says it, the dot only helps the eye.
import type { Status } from '@/api/actions';
import { STATUS_LABEL } from '@/panel/actions';
defineProps<{ status: Status }>();
</script>

<template><span class="status" :class="status"><i aria-hidden="true"></i>{{ STATUS_LABEL[status] }}</span></template>

<style scoped>
.status { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border-radius: 99px; background: var(--raise-2); color: var(--ink); font-size: 12px; font-weight: 600; white-space: nowrap; }
i { width: 8px; height: 8px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--ink-2); }
.in_progress i { box-shadow: none; background: var(--warn); }
.completed i { box-shadow: none; background: var(--ok); }
.cancelled { color: var(--ink-2); }
.cancelled i { height: 2px; border-radius: 0; box-shadow: none; background: var(--ink-2); }
</style>
