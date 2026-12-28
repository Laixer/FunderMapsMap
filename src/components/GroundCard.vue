<script setup lang="ts">
// "Onder dit pand": what the ground under the chosen building looks like, in one sentence, the layers as a drawing to
// scale, and how sure that is. Takes the building panel's place while the block of ground is up (ground/view.ts). Without
// the 3D view it stands on its own. A trial (VITE_GROUND).
import { computed } from 'vue';
import { SOIL, type GroundUi } from '@/ground/facts';

const props = defineProps<{ ground: GroundUi }>();
const emit = defineEmits<{ close: [] }>();
const f = computed(() => props.ground.facts!);
const total = computed(() => f.value.layers.at(-1)?.to ?? 1);
const rows = computed(() => f.value.layers.map((l, i) => ({
  ...l, ...SOIL[l.soil], share: ((l.to - l.from) / total.value) * 100, last: i === f.value.layers.length - 1,
  depth: i === f.value.layers.length - 1 ? `vanaf ${Math.round(l.from)} m` : `${Math.round(l.from)}–${Math.round(l.to)} m`,
})));
</script>

<template>
  <aside class="ground-card glass" aria-labelledby="ground-title" @keydown.esc.stop="emit('close')">
    <header>
      <div>
        <span class="cap">Onder dit pand · proef</span>
        <h2 id="ground-title">{{ f.headline }}</h2>
      </div>
      <button type="button" class="icon" aria-label="Sluiten" title="Sluiten" @click="emit('close')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </header>
    <ul class="column" aria-label="De lagen van boven naar beneden">
      <li v-for="r in rows" :key="r.from" :style="{ '--c': r.color, '--s': r.share }"><i aria-hidden="true"></i><span>{{ r.name }}</span><span class="depth">{{ r.depth }}</span></li>
    </ul>
    <dl>
      <div><dt>Dikke zandlaag</dt><dd>{{ f.sandText }}</dd></div>
      <div><dt>Grondwater</dt><dd>{{ f.waterText }}</dd></div>
      <div><dt>Palen</dt><dd>{{ f.pilesText }}</dd></div>
    </dl>
    <p class="note">
      <b v-if="ground.demo">Pand, water en palen zijn verzonnen voorbeelden.</b>
      De grond komt uit een landelijk model in blokken van 100 bij 100 meter. Het is geen meting bij dit pand.
      <span class="source">{{ f.source }}</span>
    </p>
  </aside>
</template>

<style scoped>
.ground-card {
  position: absolute; z-index: 3; top: 16px; right: 64px; width: 316px; max-height: calc(100% - 32px); overflow: auto; padding: 14px 16px 14px;
  display: grid; gap: 14px; animation: in var(--slow) var(--ease);
}
@keyframes in { from { opacity: 0; transform: translateY(-4px); } }
header { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: start; }
header .icon { margin: -4px -8px 0 0; }
h2 { margin: 3px 0 0; font-size: 19px; font-weight: 700; letter-spacing: -0.015em; line-height: 1.25; text-wrap: balance; }
/* the layers to scale: a strip on the left, the names beside it */
.column { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; height: 208px; }
.column li { flex: var(--s) 1 0; min-height: 20px; display: grid; grid-template-columns: 34px 1fr auto; gap: 10px; align-items: center; font-size: 13px; line-height: 1.2; }
.column li + li .depth, .column li + li span { border-top: 0; }
.column i { align-self: stretch; background: var(--c); }
.column li:first-child i { border-radius: 7px 7px 0 0; }
.column li:last-child i { border-radius: 0 0 7px 7px; }
.depth { color: var(--muted); font-variant-numeric: tabular-nums; }
dl { margin: 0; display: grid; gap: 9px; }
dt { font-size: 11.5px; color: var(--muted); }
dd { margin: 1px 0 0; font-size: 13px; line-height: 1.4; text-wrap: pretty; }
.note { margin: 0; padding-top: 11px; border-top: 1px solid var(--line); font-size: 11.5px; line-height: 1.45; color: var(--muted); }
.note b { font-weight: 600; color: var(--ink-2); }
.source { display: block; margin-top: 3px; }
@media (max-width: 640px) {
  .ground-card { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; max-height: 42%; z-index: 5; background: var(--solid); padding: 12px 14px; gap: 10px; }
  h2 { font-size: 17px; }
  dl { gap: 5px; }
  dl > div { display: grid; grid-template-columns: 84px 1fr; gap: 8px; align-items: baseline; }
  dd { margin: 0; font-size: 12.5px; }
  .note { padding-top: 8px; }
  .column { height: auto; flex-direction: row; gap: 0; }
  .column li { flex: var(--s) 1 auto; display: block; min-width: 0; font-size: 11px; }
  .column i { display: block; height: 12px; margin-bottom: 4px; }
  .column span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 4px; }
  .column li:first-child i { border-radius: 6px 0 0 6px; }
  .column li:last-child i { border-radius: 0 6px 6px 0; }
}
@media (prefers-reduced-motion: reduce) { .ground-card { animation: none; } }
</style>
