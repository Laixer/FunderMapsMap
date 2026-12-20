<script setup lang="ts">
// A search went to a place outside the open map's area: the map shows no data there. A notice over the map says so and
// offers the way back to the view from before the search.
import { session } from '@/api/session';
import type { MapController, UiState } from '@/map/controller';

defineProps<{ ui: UiState; ctl: MapController }>();
</script>

<template>
  <div v-if="ui.away" class="away-wrap" :class="{ panel: !!ui.info && !!session.user, card: !!ui.loginCard && !session.user }">
    <div class="away glass" role="status">
      <p><strong>Buiten de kaart “{{ ui.away.name }}”</strong><span>Hier toont deze kaart geen gegevens.</span></p>
      <button type="button" class="btn primary" @click="ctl.goBack()">Terug naar {{ ui.away.name }}</button>
      <button type="button" class="icon" aria-label="Melding sluiten" title="Sluiten" @click="ctl.closeAway()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* over the top of the map, in the middle of the part between the layer panel and the map's controls, or the building
   panel or the guest's login card when one is open there */
.away-wrap { position: absolute; z-index: 4; top: 16px; left: 432px; right: 64px; display: flex; justify-content: center; pointer-events: none; }
.away-wrap.panel { right: 464px; }
.away-wrap.card { right: 400px; }
.away {
  pointer-events: auto; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 10px 8px; max-width: 420px;
  padding: 12px 10px 14px 16px; animation: in var(--slow) var(--ease);
}
@keyframes in { from { opacity: 0; transform: translateY(-4px); } }
.away p { margin: 0; display: grid; gap: 2px; padding-top: 4px; }
.away .icon { grid-column: 2; grid-row: 1; margin: -2px 0 0; }
.away .btn { grid-column: 1 / 3; justify-self: start; }
.away strong { font-size: 13.5px; font-weight: 650; }
.away span { font-size: 12.5px; color: var(--ink-2); }
.btn { min-height: 36px; padding: 0 14px; font-size: 13px; }
@media (pointer: coarse) { .btn { min-height: 44px; } }
/* on a phone: under the folded layer panel */
@media (max-width: 640px) {
  .away-wrap, .away-wrap.panel, .away-wrap.card { top: 132px; left: 8px; right: 8px; }
  .away { width: 100%; background: var(--solid); }
}
</style>
