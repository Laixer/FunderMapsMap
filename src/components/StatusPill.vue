<script setup lang="ts">
// The line at the bottom left: what is loading, or what the visitor can do ("Zoom in…"). Once everything is there the
// line only counts what is drawn (buildings, tiles, megabytes): shown with ?debug in the address, otherwise left out.
// The line stays in the page either way, so a script looking into the map can read it.
import type { UiState } from '@/map/controller';

defineProps<{ status: UiState['status'] }>();
const debug = location.search.includes('debug');
</script>

<template>
  <Transition name="status">
    <div v-show="debug || !status.quiet" class="status glass" :class="{ busy: status.busy }" role="status">
      <span class="spinner" aria-hidden="true"></span><span>{{ status.text }}</span>
    </div>
  </Transition>
</template>

<style scoped>
.status { position: absolute; z-index: 3; left: 16px; bottom: 16px; display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 14px 0 12px; border-radius: 99px; box-shadow: var(--shadow-s); font-size: 12.5px; font-weight: 500; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--line-2); border-top-color: var(--accent); animation: spin .8s linear infinite; }
.status:not(.busy) .spinner { display: none; }
.status-enter-active, .status-leave-active { transition: opacity var(--slow) ease-out, transform var(--slow) ease-out; }
.status-enter-from, .status-leave-to { opacity: 0; transform: translateY(4px); }
@keyframes spin { to { transform: rotate(360deg); } }
/* on a phone: under the folded panel, and behind it when it is open */
@media (max-width: 640px) { .status { left: 8px; bottom: auto; top: 132px; z-index: 2; } }
</style>
