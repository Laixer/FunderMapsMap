<script setup lang="ts">
// The layers under a building as a strip to scale, with their names and depths ("Ondergrond" in the building panel).
import { computed } from 'vue';
import { SOIL, type GroundLayer } from '@/ground/facts';

const props = defineProps<{ layers: GroundLayer[] }>();
const total = computed(() => props.layers.at(-1)?.to ?? 1);
const rows = computed(() => props.layers.map((l, i, all) => ({
  ...l, name: SOIL[l.soil].name, share: ((l.to - l.from) / total.value) * 100,
  depth: i === all.length - 1 ? `vanaf ${Math.round(l.from)} m` : `${Math.round(l.from)}–${Math.round(l.to)} m`,
  style: { '--light': SOIL[l.soil].light, '--dark': SOIL[l.soil].dark, '--s': (l.to - l.from) / total.value },
})));
</script>

<template>
  <ul class="layers" aria-label="De lagen, van boven naar beneden">
    <li v-for="r in rows" :key="r.from" :style="r.style"><i aria-hidden="true"></i><span>{{ r.name }}</span><span class="depth">{{ r.depth }}</span></li>
  </ul>
</template>

<style scoped>
/* the panel's quiet fill with its rows, as the tiles and the ways on; the strip fills the left edge */
.layers { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; height: 196px; border-radius: 12px; background: var(--raise); overflow: hidden; }
li { flex: calc(var(--s) * 100) 1 0; min-height: 24px; display: grid; grid-template-columns: 28px 1fr auto; gap: 12px; align-items: center; padding-right: 12px; font-size: 13px; line-height: 1.2; color: var(--ink); }
li + li { border-top: 1px solid var(--line); }
i { align-self: stretch; background: var(--light); }
:root[data-theme="dark"] i { background: var(--dark); }
.depth { color: var(--muted); font-variant-numeric: tabular-nums; }
@media (max-width: 640px) { .layers { height: 172px; } }
</style>
