<script setup lang="ts">
// "Wat als": the simulation's tabs at the bottom of the map and, for the mode that is on, one card: what it shows, its
// one slider, two counters and the legend, and a line on what is schematic. The rules are in map/sim.ts.
import { computed } from 'vue';
import type { MapController, UiState } from '@/map/controller';
import type { SimMode } from '@/map/sim';
import { LAST_YEAR, NOW_YEAR } from '@/map/sim';

/** `besidePanel`: the building panel stands on the right ("Wat als" moves aside for it, as for the chat) */
const props = defineProps<{ ui: UiState; ctl: MapController; besidePanel?: boolean }>();
const sim = computed(() => props.ui.sim);

const MODES: { id: SimMode; label: string; icon: string }[] = [
  { id: 'off', label: 'Nu', icon: 'M4 20V10l5-4 5 4v10M14 20v-7l3-2 3 2v7M3 20h18' },
  { id: 'under', label: 'Ondergrond', icon: 'M3 9h18M6 9v11M10 9v11M14 9v11M18 9v11M3 15c3-1.5 6 1.5 9 0s6-1.5 9 0' },
  { id: 'sink', label: 'Bodemdaling', icon: 'M5 4v9l3 3M12 4v12M19 4v9l-3 3M4 20h16' },
  { id: 'flood', label: 'Hoosbui', icon: 'M7 3l-1 3M12 3l-1 3M17 3l-1 3M3 13c2-1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M3 18c2-1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0' },
];

const card = computed(() => {
  const s = sim.value;
  if (s.mode === 'under') return {
    title: 'Onder de straat',
    lead: 'Houten palen moeten nat blijven. Schuif het grondwater en zie welke paalkoppen droog komen te staan.',
    key: 'water' as const, label: 'Grondwater', min: -100, max: 50, step: 5,
    shown: s.water === 0 ? 'zoals nu' : `${s.water > 0 ? '+' : '−'}${Math.abs(s.water)} cm`, ends: ['−1 m, droger', '+50 cm'],
  };
  if (s.mode === 'sink') return {
    title: 'Bodemdaling door de tijd',
    lead: 'Elk pand zakt met de snelheid die satellieten nu meten. Schuif naar een jaar en zie hoe ver.',
    key: 'year' as const, label: 'Jaar', min: NOW_YEAR, max: LAST_YEAR, step: 1, shown: String(s.year), ends: [String(NOW_YEAR), String(LAST_YEAR)],
  };
  if (s.mode === 'flood') return {
    title: 'Hoosbui',
    lead: 'Na een zware bui blijft water staan waar de straat het laagst ligt. Schuif en zie welke gevels nat worden.',
    key: 'flood' as const, label: 'Water op straat', min: 0, max: 80, step: 5, shown: `${s.flood} cm`, ends: ['droog', '80 cm'],
  };
  return null;
});
const value = computed(() => (card.value ? sim.value[card.value.key] : 0));
const onInput = (e: Event) => { if (card.value) props.ctl.setSimValue(card.value.key, Number((e.target as HTMLInputElement).value)); };
</script>

<template>
  <section class="sim" :class="{ beside: ui.ask.docked, 'beside-panel': besidePanel && !ui.ask.docked }" aria-label="Wat als">
    <Transition name="card">
      <div v-if="card" :key="sim.mode" class="card glass">
        <header>
          <p class="cap">Wat als</p>
          <h2>{{ card.title }}</h2>
          <p class="lead">{{ card.lead }}</p>
        </header>
        <label class="slider">
          <span class="row"><span>{{ card.label }}</span><output>{{ card.shown }}</output></span>
          <input type="range" :min="card.min" :max="card.max" :step="card.step" :value="value" :aria-valuetext="card.shown" @input="onInput" />
          <span class="ends" aria-hidden="true"><span>{{ card.ends[0] }}</span><span>{{ card.ends[1] }}</span></span>
        </label>
        <dl v-if="sim.stats.length" class="stats">
          <div v-for="st in sim.stats" :key="st.label">
            <dt :key="st.value" :class="{ worse: st.worse }">{{ st.value }}</dt>
            <dd>{{ st.label }}</dd>
          </div>
        </dl>
        <ul class="legend">
          <li v-for="l in sim.legend" :key="l.label"><i :style="{ background: l.color }"></i>{{ l.label }}</li>
        </ul>
        <p class="note">{{ sim.note }}</p>
      </div>
    </Transition>
    <div class="modes glass" role="tablist" aria-label="Wat als" data-hint="sim">
      <button v-for="m in MODES" :key="m.id" role="tab" :aria-selected="sim.mode === m.id" @click="ctl.setSim(m.id)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="m.icon" /></svg>
        <span>{{ m.label }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
/* centred over the map beside the left panel; on a phone across the bottom */
.sim { position: absolute; z-index: 3; left: 432px; right: 72px; bottom: 44px; display: flex; flex-direction: column; align-items: center; gap: 10px; pointer-events: none; }
.sim > * { pointer-events: auto; }
/* the chat stands on the right: "Wat als" centres between the layer panel and the chat (on a small screen it waits) */
.sim.beside { right: 540px; }
.sim.beside-panel { right: 464px; }
@media (max-width: 1279px) { .sim.beside, .sim.beside-panel { display: none; } }
.modes { display: flex; gap: 2px; padding: 4px; border-radius: 14px; box-shadow: var(--shadow-s); }
.modes button {
  display: flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 14px 0 11px; border: 0; border-radius: 10px;
  background: transparent; color: var(--ink-2); font-size: 13px; font-weight: 550; cursor: pointer; white-space: nowrap;
  transition: background var(--fast) ease-out, color var(--fast) ease-out, box-shadow var(--fast) ease-out;
}
.modes svg { width: 18px; height: 18px; flex: none; }
.modes button:not([aria-selected="true"]):hover { background: var(--raise-2); color: var(--ink); }
.modes button[aria-selected="true"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 650; box-shadow: inset 0 0 0 1px var(--accent-line); }

.card { width: min(440px, 100%); padding: 14px 16px 12px; border-radius: var(--radius); box-shadow: var(--shadow); display: grid; gap: 12px; }
.cap { margin: 0; font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); }
h2 { margin: 2px 0 0; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
.lead { margin: 4px 0 0; font-size: 13px; color: var(--ink-2); line-height: 1.45; }
.slider { display: grid; gap: 6px; }
.row { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; font-weight: 600; }
output { font-variant-numeric: tabular-nums; color: var(--accent-text); font-weight: 650; }
.ends { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); }
input[type="range"] { width: 100%; margin: 0; accent-color: var(--accent); height: 22px; cursor: pointer; }
.stats { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.stats > div { padding: 8px 10px; border-radius: var(--radius-s); background: var(--raise); }
dt { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; animation: flash 0.9s ease-out; }
dt.worse { color: var(--danger); }
dd { margin: 1px 0 0; font-size: 12px; color: var(--muted); line-height: 1.35; }
@keyframes flash { from { color: var(--accent-text); } }
.legend { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--ink-2); }
.legend li { display: flex; align-items: center; gap: 6px; }
.legend i { width: 10px; height: 10px; border-radius: 3px; box-shadow: inset 0 0 0 1px var(--line); }
.note { margin: 0; font-size: 11.5px; color: var(--muted); line-height: 1.4; }
.card-enter-active, .card-leave-active { transition: opacity var(--slow) ease-out, transform var(--slow) var(--ease); }
.card-enter-from, .card-leave-to { opacity: 0; transform: translateY(8px); }
.card-leave-active { position: absolute; }
@media (max-width: 640px) {
  .sim { left: 8px; right: 8px; bottom: 8px; }
  .modes { width: 100%; justify-content: space-between; }
  .modes button { padding: 0 8px; gap: 5px; font-size: 12px; }
  .card { max-height: 46vh; overflow: auto; }
}
@media (prefers-reduced-motion: reduce) { dt { animation: none; } }
</style>
