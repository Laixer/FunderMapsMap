<script setup lang="ts">
// The report in a few sentences, in the research view: written by AI, checked and approved by a person in the Studio.
// It comes with the report itself (GET /api/report), so it is there for exactly who may see the report. An older API,
// or a report without an approved text, has none and the view stays as it was.
import { computed } from 'vue';

const props = defineProps<{ summary: unknown }>();

type Sentence = { text: string; page: number | null };
const read = computed(() => {
  const s = props.summary as { sentences?: unknown; approved_at?: unknown; buildings?: unknown } | null | undefined;
  if (!s || typeof s !== 'object' || !Array.isArray(s.sentences)) return null;
  const sentences = (s.sentences as Record<string, unknown>[])
    .filter((x) => typeof x?.text === 'string' && x.text)
    .map((x): Sentence => ({ text: x.text as string, page: Number.isInteger(x.page) ? (x.page as number) : null }));
  if (!sentences.length) return null;
  const at = typeof s.approved_at === 'string' ? new Date(s.approved_at) : null;
  return {
    sentences,
    date: at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) : null,
    buildings: typeof s.buildings === 'number' ? s.buildings : 1,
  };
});
</script>

<template>
  <section v-if="read" class="report-summary" aria-label="Samenvatting van het rapport">
    <p class="head">Samenvatting van het rapport</p>
    <ul><li v-for="(s, i) in read.sentences" :key="i">{{ s.text }} <span v-if="s.page" class="page">(pagina {{ s.page }})</span></li></ul>
    <p v-if="read.buildings > 1" class="foot">Dit rapport gaat over {{ read.buildings.toLocaleString('nl-NL') }} panden, niet alleen over dit pand.</p>
    <p class="foot">Geschreven door AI, gecontroleerd door een medewerker van FunderMaps{{ read.date ? ` op ${read.date}` : '' }}. Het rapport zelf is leidend.</p>
  </section>
</template>

<style scoped>
.report-summary { padding: 12px 14px; border-radius: 10px; background: var(--raise); display: grid; gap: 8px; }
p, ul { margin: 0; }
.head { font-size: 13.5px; font-weight: 650; }
ul { padding: 0 0 0 16px; display: grid; gap: 6px; font-size: 13.5px; line-height: 1.5; }
.page { color: var(--ink-2); font-size: 12px; white-space: nowrap; }
.foot { font-size: 12px; line-height: 1.45; color: var(--ink-2); }
</style>
