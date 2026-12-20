<script setup lang="ts">
// The filter on the map as chips: one per condition, each with its own ×, how many buildings pass, and "Wis filter".
// Under the legend's title, and in "Vraag de kaart".
import type { MapController, UiState } from '@/map/controller';

defineProps<{ ui: UiState; ctl: MapController }>();
</script>

<template>
  <div class="filter" role="group" aria-label="Filter op de kaart">
    <div class="head">
      <span class="cap">{{ ui.filter.match === 'any' && ui.filter.chips.length > 1 ? 'Filter · één van' : 'Filter' }}</span>
      <span v-if="ui.filter.summary" class="sum">{{ ui.filter.summary }}</span>
    </div>
    <ul class="chips">
      <li v-for="(c, i) in ui.filter.chips" :key="`${i}-${c}`" class="chip">
        <span>{{ c }}</span>
        <button type="button" :aria-label="`${c}: uit het filter halen`" title="Uit het filter halen" @click="ctl.removeCondition(i)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>
        </button>
      </li>
      <li><button type="button" class="clear" @click="ctl.clearFilter()">Wis filter</button></li>
    </ul>
  </div>
</template>

<style scoped>
.filter { display: grid; gap: 6px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.head .cap { color: var(--accent-text); }
.sum { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.chips { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.chip {
  display: inline-flex; align-items: center; gap: 2px; min-height: 28px; padding: 0 3px 0 10px; border-radius: 99px;
  background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-line); color: var(--accent-text); font-size: 12.5px; font-weight: 600; line-height: 1.2;
}
.chip button {
  display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 99px; padding: 0; background: transparent; color: inherit; cursor: pointer;
  transition: background var(--fast) ease-out;
}
.chip button:hover { background: var(--accent-line); }
.chip svg { width: 12px; height: 12px; }
.clear { border: 0; background: none; padding: 0 4px; min-height: 28px; font-size: 12.5px; font-weight: 600; color: var(--ink-2); cursor: pointer; text-decoration: underline; text-decoration-color: var(--line-2); text-underline-offset: 3px; }
.clear:hover { color: var(--ink); text-decoration-color: currentColor; }
/* under a finger: 44 px to hit; the × keeps its size, its target reaches past it */
@media (pointer: coarse) {
  .chip { min-height: 32px; }
  .chip button { position: relative; width: 28px; height: 28px; }
  .chip button::before { content: ""; position: absolute; inset: -8px; }
  .clear { min-height: 44px; }
}
</style>
