<script setup lang="ts">
// The card next to the pointer: the active layer's value and a few facts, straight from the tiles (no request).
import { computed, ref, watchEffect } from 'vue';
import type { UiState } from '@/map/controller';

const props = defineProps<{ tip: UiState['tooltip'] }>();
const el = ref<HTMLElement>();
const pos = ref({ left: '0px', top: '0px' });

// Keep the card on screen and off the panels. It sits right of the pointer; where that would run off the window or
// over the open building panel it goes to the left of the pointer, and where that would lie over the layer panel it
// stays under the pointer, pushed back as far as it has to be.
watchEffect(() => {
  const t = props.tip;
  if (!t) return;
  // while the card is hidden it measures nothing: its usual size then
  const w = el.value?.offsetWidth || 300, h = el.value?.offsetHeight || 240;
  const building = document.querySelector('aside.bp')?.getBoundingClientRect().left ?? window.innerWidth;
  const right = (t.x < building ? building : window.innerWidth) - 8;
  const layers = (document.querySelector('aside.panel')?.getBoundingClientRect().right ?? 0) + 8;
  let left = t.x + 16;
  if (left + w > right) left = t.x - w - 16 >= layers ? t.x - w - 16 : Math.max(8, right - w);
  pos.value = {
    left: `${left}px`,
    top: `${t.y + 16 + h > window.innerHeight ? t.y - h - 16 : t.y + 16}px`,
  };
});
const shown = computed(() => !!props.tip);
</script>

<template>
  <!-- a card without a layer value (a quay wall, a bridge) is only as wide as its title -->
  <div v-show="shown" ref="el" class="tooltip glass" :class="{ small: tip && !tip.valueTitle }" :style="pos">
    <template v-if="tip">
      <div class="head"><b>{{ tip.title }}</b><span>{{ tip.more }}</span></div>
      <div v-if="tip.valueTitle" class="value" :class="{ none: tip.valueNone }"><span class="sw" :style="{ background: tip.swatch }"></span><span>{{ tip.valueTitle }} · <b>{{ tip.valueLabel }}</b></span></div>
      <div v-if="tip.facts.length" class="facts">
        <template v-for="[k, v] in tip.facts" :key="k"><span>{{ k }}</span><b>{{ v }}</b></template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tooltip { position: absolute; z-index: 4; pointer-events: none; padding: 12px; border-radius: 12px; font-size: 12.5px; width: 300px; box-shadow: var(--shadow-s); }
.tooltip.small { width: auto; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.small .head { gap: 12px; }
.head b { font-size: 13.5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.head span { color: var(--muted); font-size: 11.5px; white-space: nowrap; }
.value { display: flex; align-items: center; gap: 8px; margin: 8px 0 0; padding: 6px 8px; border-radius: 8px; background: var(--raise); color: var(--ink-2); }
.value b { color: var(--ink); font-weight: 650; }
.value.none b { color: var(--ink-2); font-weight: 600; }
.sw { width: 12px; height: 12px; border-radius: 4px; flex: none; }
.facts { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin-top: 10px; }
.facts span { color: var(--muted); }
.facts b { font-weight: 550; font-variant-numeric: tabular-nums; }
@media (max-width: 640px) { .tooltip { display: none !important; } }
</style>
