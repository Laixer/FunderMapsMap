<script setup lang="ts">
// Where a short message shows (ui/toast.ts): one line at the foot of the map, centred, above everything else.
import { toastState } from '@/ui/toast';
</script>

<template>
  <div class="toast-host" role="status" aria-live="polite">
    <Transition name="toast">
      <p v-if="toastState.text" :key="toastState.id" class="toast glass">{{ toastState.text }}</p>
    </Transition>
  </div>
</template>

<style scoped>
.toast-host { position: fixed; left: 0; right: 0; bottom: 44px; z-index: 30; display: grid; place-items: center; pointer-events: none; }
.toast { margin: 0; padding: 9px 16px; font-size: 13.5px; font-weight: 550; color: var(--ink); border-radius: 999px; background: var(--surface-strong); }
.toast-enter-active, .toast-leave-active { transition: opacity .18s ease-out, transform .18s ease-out; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(6px); }
@media (prefers-reduced-motion: reduce) { .toast-enter-active, .toast-leave-active { transition: none; } }
</style>
