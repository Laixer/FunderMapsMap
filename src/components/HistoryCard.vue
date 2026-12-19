<script setup lang="ts">
// "Tijdlijn" in the layer panel: a switch, and when on a slider over the months there are. The map and the legend below
// show the chosen month's classes; a line says how many buildings have another class now. Off is now. The rules are
// in map/history.ts.
import { computed } from 'vue';
import type { MapController, UiState } from '@/map/controller';
import { monthLabel } from '@/map/history';

const props = defineProps<{ ui: UiState; ctl: MapController }>();
const h = computed(() => props.ui.history);
const first = computed(() => (h.value.months.length ? monthLabel(h.value.months[0], true) : ''));
const last = computed(() => (h.value.months.length ? monthLabel(h.value.months[h.value.months.length - 1], true) : ''));
const onInput = (e: Event) => props.ctl.setHistoryMonth(Number((e.target as HTMLInputElement).value));
</script>

<template>
  <section class="history" :class="{ on: h.on }" aria-label="Tijdlijn">
    <label class="switch">
      <span class="title"><span class="cap">Tijdlijn</span><span v-if="h.on" class="now">{{ h.label }}</span></span>
      <input type="checkbox" :checked="h.on" @change="ctl.setHistory(($event.target as HTMLInputElement).checked)">
      <span class="knob"></span>
    </label>
    <p v-if="!h.on" class="hint">De klassen per pand zoals het model ze gaf, per maand sinds {{ monthLabel(h.months[0]) }}.</p>
    <template v-else>
      <div class="slider">
        <input type="range" min="0" :max="h.months.length - 1" step="1" :value="h.index" :disabled="h.months.length < 2"
          aria-label="Maand" :aria-valuetext="h.label" @input="onInput" />
        <span class="ends" aria-hidden="true"><span>{{ first }}</span><span>{{ last }}</span></span>
      </div>
      <p v-if="h.note" class="note">{{ h.note }}</p>
      <p v-else-if="h.line" class="line" aria-live="polite">{{ h.line }}</p>
    </template>
  </section>
</template>

<style scoped>
.history { display: grid; gap: 8px; padding: 10px 12px 12px; border-radius: 12px; background: var(--raise); transition: background var(--fast) ease-out, box-shadow var(--fast) ease-out; }
.history.on { background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-line); }
.switch { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; cursor: pointer; user-select: none; }
.title { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.cap { font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); }
.now { font-size: 14px; font-weight: 650; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.switch input { position: absolute; opacity: 0; pointer-events: none; }
.knob { width: 32px; height: 20px; border-radius: 99px; background: var(--control); position: relative; flex: none; transition: background var(--slow) ease-out; }
.knob::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); transition: transform var(--slow) var(--ease); }
.switch input:checked + .knob { background: var(--accent); }
.switch input:checked + .knob::after { transform: translateX(12px); }
.switch input:focus-visible + .knob { outline: 2px solid var(--accent); outline-offset: 2px; }
.hint, .note { margin: 0; font-size: 12px; line-height: 1.45; color: var(--muted); }
.slider { display: grid; gap: 2px; }
input[type="range"] { width: 100%; margin: 0; accent-color: var(--accent); height: 22px; cursor: pointer; }
input[type="range"]:disabled { cursor: default; opacity: 0.5; }
.ends { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.line { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.4; color: var(--ink); font-variant-numeric: tabular-nums; }
@media (max-width: 640px) { .switch { min-height: 40px; } }
</style>
