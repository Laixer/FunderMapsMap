<script setup lang="ts">
// "Wat als" in the layer panel, under "Tijdlijn": the past and a possible future together. Four modes ("Nu" is off) and,
// for the mode that is on, what it shows, its one slider ("Hoosbui": a choice of
// rain events, the slider is the last of them), two counters, the legend and a line on what is schematic.
// Only in the 3D view. The rules are in map/sim.ts.
import { computed, nextTick, ref, watch } from 'vue';
import type { MapController, UiState } from '@/map/controller';
import type { SimMode } from '@/map/sim';
import { LAST_YEAR, NOW_YEAR } from '@/map/sim';
import { SIM_SLIDER } from '@/map/link';
import { RAIN, WATER_CLASSES, everyYears, rainLine, rainOf, type RainChoice } from '@/map/flood';

const props = defineProps<{ ui: UiState; ctl: MapController }>();
const sim = computed(() => props.ui.sim);

const MODES: { id: SimMode; label: string; icon: string }[] = [
  { id: 'off', label: 'Nu', icon: 'M4 20V10l5-4 5 4v10M14 20v-7l3-2 3 2v7M3 20h18' },
  { id: 'under', label: 'Grondwater', icon: 'M3 9h18M6 9v11M10 9v11M14 9v11M18 9v11M3 15c3-1.5 6 1.5 9 0s6-1.5 9 0' },
  { id: 'sink', label: 'Bodemdaling', icon: 'M5 4v9l3 3M12 4v12M19 4v9l-3 3M4 20h16' },
  { id: 'flood', label: 'Hoosbui', icon: 'M7 3l-1 3M12 3l-1 3M17 3l-1 3M3 13c2-1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M3 18c2-1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0' },
];

/** what a mode shows, in a line, and its slider's name and ends (its range is the link's: map/link.ts) */
const TEXT: Record<Exclude<SimMode, 'off'>, { title: string; lead: string; label: string; ends: [string, string] }> = {
  under: { title: 'Onder de straat', lead: 'Houten palen moeten nat blijven: welke komen droog?', label: 'Grondwater', ends: ['−1 m, droger', '+50 cm'] },
  sink: { title: 'Bodemdaling door de tijd', lead: 'Elk pand zakt door zoals satellieten nu meten.', label: 'Jaar', ends: [String(NOW_YEAR), String(LAST_YEAR)] },
  flood: { title: 'Hoosbui', lead: 'Water blijft staan waar de straat het laagst ligt.', label: 'Waterhoogte', ends: ['laagste maaiveld', '+80 cm'] },
};

const card = computed(() => {
  const mode = sim.value.mode;
  if (mode === 'off') return null;
  const range = SIM_SLIDER[mode];
  const value = sim.value[range.key];
  const shown = mode === 'under' ? (value === 0 ? 'zoals nu' : `${value > 0 ? '+' : '−'}${Math.abs(value)} cm`) : mode === 'sink' ? String(value) : `${value} cm`;
  return { ...TEXT[mode], ...range, value, shown };
});
/** "Hoosbui": the chosen event, null for the slider's own level */
const rain = computed(() => (sim.value.mode === 'flood' ? rainOf(sim.value.rain) : null));
const nf = new Intl.NumberFormat('nl-NL');
const onInput = (e: Event) => { if (card.value) props.ctl.setSimValue(card.value.key, Number((e.target as HTMLInputElement).value)); };

// The modes are one radio group: Tab goes to the chosen one, the arrow keys choose the one beside it.
const group = ref<HTMLElement>();
function onKey(e: KeyboardEvent) {
  const i = MODES.findIndex((m) => m.id === sim.value.mode);
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  const j = e.key === 'Home' ? 0 : e.key === 'End' ? MODES.length - 1 : step ? (i + step + MODES.length) % MODES.length : -1;
  if (j < 0) return;
  e.preventDefault();
  props.ctl.setSim(MODES[j].id);
  void nextTick(() => group.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
}

// A mode switched on (here, by the chat or by a link) opens its part below the modes: scrolled into the panel's view,
// unless the panel is folded away
const root = ref<HTMLElement>();
watch(() => sim.value.mode, (mode, was) => {
  if (mode === 'off' || was !== 'off') return;
  void nextTick(() => {
    const el = root.value;
    if (!el || el.checkVisibility?.({ visibilityProperty: true }) === false) return;
    el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
});
</script>

<template>
  <section ref="root" class="sim" :class="{ on: !!card }" aria-labelledby="sim-cap">
    <span id="sim-cap" class="cap">Wat als</span>
    <div ref="group" class="modes" role="radiogroup" aria-labelledby="sim-cap" data-hint="sim" @keydown="onKey">
      <button v-for="m in MODES" :key="m.id" type="button" role="radio" :aria-checked="sim.mode === m.id" :tabindex="sim.mode === m.id ? 0 : -1" @click="ctl.setSim(m.id)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="m.icon" /></svg>
        <span>{{ m.label }}</span>
      </button>
    </div>
    <p v-if="!card" class="hint">Zie wat zakkend grondwater, bodemdaling of een hoosbui met de panden doet.</p>
    <div v-else :key="sim.mode" class="body">
      <div>
        <h2>{{ card.title }}</h2>
        <p class="lead">{{ card.lead }}</p>
      </div>
      <div v-if="sim.mode === 'flood'" class="rain">
        <label for="sim-rain">Bui</label>
        <select id="sim-rain" :value="sim.rain" @change="ctl.setRain(($event.target as HTMLSelectElement).value as RainChoice)">
          <option v-for="r in RAIN" :key="r.id" :value="r.id">{{ everyYears(r).replace('eens', 'Eens') }} · {{ r.short }}</option>
          <option value="own">Eigen waterhoogte</option>
        </select>
        <p v-if="rain" class="lead">{{ rainLine(rain) }}</p>
      </div>
      <div v-if="!rain" class="slider">
        <span class="row" aria-hidden="true"><span>{{ card.label }}</span><output>{{ card.shown }}</output></span>
        <input type="range" :min="card.min" :max="card.max" :step="card.step" :value="card.value" :aria-label="card.label" :aria-valuetext="card.shown" @input="onInput" />
        <span class="ends" aria-hidden="true"><span>{{ card.ends[0] }}</span><span>{{ card.ends[1] }}</span></span>
      </div>
      <dl v-if="sim.stats.length" class="stats" aria-live="polite">
        <div v-for="st in sim.stats" :key="st.label">
          <dt :key="st.value" :class="{ worse: st.worse }">{{ st.value }}</dt>
          <dd>{{ st.label }}</dd>
        </div>
      </dl>
      <!-- the classes run from A to E in the colours of the foundation risk: named first, drops for squares, and said -->
      <div v-if="sim.mode === 'flood'" class="water">
        <h3 id="sim-water">Kans op waterschade</h3>
        <p class="lead">De panden kleuren naar water aan de gevel. Dit is niet het funderingsrisico.</p>
        <ul aria-labelledby="sim-water">
          <li v-for="(c, i) in WATER_CLASSES" :key="c.letter">
            <svg viewBox="0 0 12 14" aria-hidden="true"><path d="M6 .8C8.4 4 10.6 6.3 10.6 8.9a4.6 4.6 0 0 1-9.2 0C1.4 6.3 3.6 4 6 .8Z" :fill="c.color" /></svg>
            <span><b>{{ c.name }}</b> <small>klasse {{ c.letter }}</small></span><output>{{ nf.format(sim.classes[i]) }}</output>
            <small class="when">{{ c.when }}</small>
          </li>
        </ul>
      </div>
      <ul v-else-if="sim.legend.length" class="legend" aria-label="Legenda">
        <li v-for="l in sim.legend" :key="l.label"><i :style="{ background: l.color }"></i>{{ l.label }}</li>
      </ul>
      <p v-if="sim.note" class="note">{{ sim.note }}</p>
    </div>
  </section>
</template>

<style scoped>
/* HistoryCard's card: a quiet fill, in the accent while a mode is on. Scrolled into view clear of the panel's faded foot. */
.sim {
  display: grid; gap: 8px; padding: 10px 12px 12px; border-radius: 12px; background: var(--raise); scroll-margin: 8px 0 32px;
  container: sim / inline-size; transition: background var(--fast) ease-out, box-shadow var(--fast) ease-out;
}
.sim.on { background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-line); }
.cap { font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); line-height: 20px; }
/* the modes: the card is their track, the chosen one a solid chip on it */
.modes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px; margin: 0 -4px; }
.modes button {
  display: grid; justify-items: center; align-content: center; gap: 3px; min-width: 0; min-height: 50px; padding: 6px 2px 5px; border: 0; border-radius: 9px;
  background: transparent; color: var(--ink-2); font-size: 12px; font-weight: 550; line-height: 1.2; cursor: pointer;
  transition: background var(--fast) ease-out, color var(--fast) ease-out, box-shadow var(--fast) ease-out;
}
.modes button span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modes svg { width: 20px; height: 20px; }
.modes button:not([aria-checked="true"]):hover { background: var(--raise-2); color: var(--ink); }
.modes button[aria-checked="true"] { background: var(--solid); color: var(--accent-text); font-weight: 650; box-shadow: var(--shadow-s), inset 0 0 0 1px var(--accent-line); }
.hint, .note { margin: 0; font-size: 12px; line-height: 1.45; color: var(--muted); }
.body { display: grid; gap: 10px; animation: rise var(--slow) var(--ease); }
h2 { margin: 2px 0 0; font-size: 14px; font-weight: 650; letter-spacing: -0.005em; line-height: 1.3; }
.lead { margin: 2px 0 0; font-size: 12.5px; line-height: 1.45; color: var(--ink-2); text-wrap: pretty; }
.slider { display: grid; gap: 2px; }
.row { display: flex; justify-content: space-between; align-items: baseline; font-size: 12.5px; font-weight: 600; }
output { font-variant-numeric: tabular-nums; color: var(--accent-text); font-weight: 650; }
input[type="range"] { width: 100%; margin: 0; accent-color: var(--accent); height: 22px; cursor: pointer; }
.rain { display: grid; gap: 4px; }
.rain label { font-size: 12.5px; font-weight: 600; }
.rain select {
  width: 100%; min-width: 0; min-height: 38px; padding: 0 32px 0 10px; border: 1px solid var(--line); border-radius: 9px; appearance: none; text-overflow: ellipsis;
  background: var(--solid) var(--chevron) no-repeat right 10px center / 14px; color: var(--ink); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.water { display: grid; gap: 2px; }
.water h3 { margin: 0; font-size: 12.5px; font-weight: 650; }
.water ul { margin: 6px 0 0; padding: 0; list-style: none; display: grid; gap: 7px; }
.water li { display: grid; grid-template-columns: 12px 1fr auto; align-items: center; column-gap: 8px; font-size: 12.5px; line-height: 1.3; }
.water svg { width: 12px; height: 14px; }
.water b { font-weight: 600; }
.water small { font-size: 11.5px; color: var(--muted); }
.water output { color: var(--ink); font-weight: 600; }
.water .when { grid-column: 2 / -1; }
.ends { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
/* two counters side by side, a line between them: on the card, not cards of their own */
.stats { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.stats > div + div { padding-left: 12px; border-left: 1px solid var(--line-2); }
dt { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.25; font-variant-numeric: tabular-nums; animation: flash 0.9s ease-out; }
dt.worse { color: var(--danger); }
dd { margin: 1px 0 0; font-size: 11.5px; color: var(--muted); line-height: 1.35; }
.legend { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: var(--ink-2); }
.legend li { display: flex; align-items: center; gap: 5px; }
.legend i { width: 10px; height: 10px; border-radius: 3px; box-shadow: inset 0 0 0 1px var(--line-2); }
.note { font-size: 11.5px; line-height: 1.4; }
@keyframes flash { from { color: var(--accent-text); } }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
/* too narrow for four names in a row (a phone): two rows of two, the drawing beside the name */
@container sim (max-width: 319px) {
  .modes { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; }
  .modes button { grid-auto-flow: column; justify-content: center; align-items: center; gap: 6px; min-height: 40px; padding: 0 6px; font-size: 12.5px; }
}
/* a phone: 16 px, or an iPhone zooms the page in on the field; a finger's height */
@media (max-width: 640px) { .rain select { min-height: 42px; padding: 0 28px 0 10px; font-size: 16px; font-weight: 500; } }
@media (prefers-reduced-motion: reduce) { dt, .body { animation: none; } }
</style>
