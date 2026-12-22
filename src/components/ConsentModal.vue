<script setup lang="ts">
// The disclaimer of a mapset (application.mapset_collection.consent), shown over the map until accepted; asked again
// after 7 days, as in the current map app (DisclaimerModal.vue).
import { ref } from 'vue';
import { vModal } from '@/ui/modal';

const props = defineProps<{ mapset: { id: string; name: string; consent: string } }>();
const KEEP = 7 * 24 * 3600 * 1000;
const key = `fm-consent-${props.mapset.id}`;
let at = 0;
try { at = Number(localStorage.getItem(key) ?? 0); } catch { /* private mode: ask every visit */ }
const open = ref(!(at > Date.now() - KEEP));

function accept() {
  try { localStorage.setItem(key, String(Date.now())); } catch { /* private mode */ }
  open.value = false;
  // the button that had the focus is gone: hand it to the building's panel when one is open under the disclaimer
  // (a building link), so the keyboard and a screen reader carry on there
  requestAnimationFrame(() => document.querySelector<HTMLElement>('aside.bp h2[tabindex]')?.focus({ preventScroll: true }));
}
</script>

<template>
  <!-- only "Akkoord" closes it, not Escape -->
  <dialog v-if="open" v-modal class="backdrop" closedby="none" aria-labelledby="consent-title" @cancel.prevent>
    <section class="dialog glass">
      <h2 id="consent-title">Disclaimer</h2>
      <p class="muted">{{ mapset.name }}</p>
      <div class="md" v-html="mapset.consent"></div>
      <button autofocus class="btn primary accept" @click="accept">Akkoord</button>
    </section>
  </dialog>
</template>

<style scoped>
.dialog { width: min(520px, 100%); max-height: calc(100% - 32px); overflow: auto; padding: 24px; }
h2 { margin: 0; font-size: 18px; font-weight: 680; letter-spacing: -0.015em; }
.muted { margin: 2px 0 16px; font-size: 13px; }
.md { font-size: 13.5px; line-height: 1.6; color: var(--ink-2); }
.md :deep(p) { margin: 0 0 10px; }
.md :deep(a) { color: var(--accent-text); }
.accept { margin-top: 8px; min-width: 120px; }
</style>
