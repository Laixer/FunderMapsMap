<script setup lang="ts">
// "Statistieken" of a building's neighbourhood, the six charts of the current map app: subsidence over time with its
// trend, foundation types, buildings per decade, foundation risk, and incidents and rapportages per year (of the
// neighbourhood, or of the municipality when the neighbourhood has none). Drawn by our own StatChart (was Chart.js).
import { onMounted, ref } from 'vue';
import StatChart from './StatChart.vue';
import { trendLine, type ChartSpec } from './charts';
import type { Statistics, Subsidence } from './data';

const props = defineProps<{ statistics: Statistics; subsidence: Subsidence[] }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();

const P = { blue: '#17a4ea', green: '#28cc8b', yellow: '#ffcc69', orange: '#ea5d17', red: '#ed1c24', grey: '#7f8fa4', navy: '#191e3c' };
const SOFT = { blue: '#d1edfb', green: '#afecd4' };
const WOOD = ['wood', 'wood_amsterdam', 'wood_rotterdam', 'wood_rotterdam_amsterdam', 'wood_amsterdam_arch', 'wood_rotterdam_arch'];
const TYPE_GROUPS: { name: string; color: string; types: string[] | null }[] = [
  { name: 'Betonnen of stalen palen', color: '#7f8fa4', types: ['concrete', 'weighted_pile', 'combined', 'steel_pile'] },
  { name: 'Houten paal met betonoplanger', color: '#b59e3c', types: ['wood_charger'] },
  { name: 'Houten palen', color: '#8c3a28', types: WOOD },
  { name: 'Ondiepe fundering', color: '#ce0015', types: ['no_pile', 'no_pile_masonry', 'no_pile_strips', 'no_pile_bearing_floor', 'no_pile_concrete_floor', 'no_pile_slit'] },
  { name: 'Overig', color: '#ffec33', types: null },
];
const RISK_LABELS: Record<string, string> = { a: 'A (Geen risico)', b: 'B (Laag risico)', c: 'C (Verhoogd risico)', d: 'D (Hoog risico)', e: 'E (Aanzienlijk hoog risico)' };
const RISK_COLORS: Record<string, string> = { a: P.green, b: SOFT.green, c: P.yellow, d: P.orange, e: P.red };

// the dark look: the measurements and the lines between pie slices in colours that show on a dark dialog
const dark = document.documentElement.dataset.theme === 'dark';
interface Section { id: string; title: string; height: number; chart: ChartSpec }
const sections: Section[] = [];
const s = props.statistics;
const pct = (v: number) => `${new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 }).format(v)}%`;

// 1. subsidence over time, with a straight trend line
const points = props.subsidence.map((p) => ({ x: Date.parse(p.mark_at), y: Number(p.velocity) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
if (points.length) {
  const month = (v: number) => new Date(v).toLocaleDateString('nl-NL', { month: 'short', year: 'numeric' });
  sections.push({ id: 'subsidence', title: 'Pandzakking (mm)', height: 320, chart: {
    kind: 'scatter', points, trend: trendLine(points), pointColor: dark ? '#B8C0CB' : P.navy, trendColor: P.blue, xLabel: month, yTitle: 'mm',
    tip: (p) => `${new Date(p.x).toLocaleDateString('nl-NL')}: ${p.y} mm`,
  } });
}

// 2. foundation types in the neighbourhood, in the five families
const types = s.foundation_type_distribution ?? [];
if (types.length) {
  const named = new Set(TYPE_GROUPS.flatMap((g) => g.types ?? []));
  const groups = TYPE_GROUPS.map((g) => ({ ...g, value: types.filter((t) => (g.types ? g.types.includes(t.foundation_type) : !named.has(t.foundation_type))).reduce((t, x) => t + Number(x.percentage), 0) })).filter((g) => g.value > 0);
  sections.push({ id: 'types', title: 'Verhouding funderingstype in de buurt', height: 320, chart: {
    kind: 'pie', slices: groups.map((g) => ({ label: g.name, value: g.value, color: g.color })), tip: (x) => `${x.label}: ${pct(x.value)}`,
  } });
}

// 3. buildings per decade
const decades = s.construction_year_distribution ?? [];
if (decades.length) sections.push({ id: 'decades', title: 'Aantal panden per bouwdecennium in de buurt', height: 320, chart: {
  kind: 'bar', horizontal: false, name: 'Panden', bars: decades.map((d) => ({ label: `${d.year_from}-${d.year_from + 9}`, value: Number(d.count) })), fill: SOFT.blue, stroke: P.blue,
} });

// 4. foundation risk
const risks = (s.foundation_risk_distribution ?? []).filter((r) => RISK_LABELS[r.foundation_risk]).sort((a, b) => a.foundation_risk.localeCompare(b.foundation_risk));
if (risks.some((r) => Number(r.percentage) > 0)) sections.push({ id: 'risk', title: 'Verhouding funderingsrisico in de buurt', height: 320, chart: {
  kind: 'pie', slices: risks.map((r) => ({ label: RISK_LABELS[r.foundation_risk], value: Number(r.percentage), color: RISK_COLORS[r.foundation_risk] })), tip: (x) => `${x.label}: ${pct(x.value)}`,
} });

// 5 and 6. per year: the neighbourhood's, else the municipality's
function perYear(id: string, what: string, own: { year: number; count: number }[] | undefined, municipality: { year: number; count: number }[] | undefined, color: string, soft: string) {
  const list = own?.length ? own : municipality ?? [];
  if (!list.length) return;
  const sorted = [...list].sort((a, b) => a.year - b.year);
  sections.push({ id, title: `Aantal ${what} per jaar in de ${own?.length ? 'buurt' : 'gemeente'}`, height: Math.max(320, sorted.length * 22), chart: {
    kind: 'bar', horizontal: true, name: what, bars: sorted.map((y) => ({ label: String(y.year), value: Number(y.count) })), fill: soft, stroke: color,
  } });
}
perYear('incidents', 'incidenten', s.total_incident_count, s.municipality_incident_count, P.orange, '#fbd6c2');
perYear('reports', 'onderzoeken', s.total_report_count, s.municipality_report_count, P.green, SOFT.green);

onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="glass" aria-labelledby="stats-title" @close="emit('close')">
    <header><h2 id="stats-title">Statistieken</h2><button class="icon" aria-label="Sluiten" @click="dialog?.close()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button></header>
    <div class="charts">
      <p v-if="!sections.length" class="muted">Er zijn geen statistieken beschikbaar voor dit pand.</p>
      <section v-for="sec in sections" :key="sec.id">
        <h3>{{ sec.title }}</h3>
        <div class="chart" :style="{ height: `${sec.height}px` }"><StatChart :id="sec.id" :chart="sec.chart" :label="sec.title" /></div>
      </section>
    </div>
  </dialog>
</template>

<style scoped>
/* the title stays in sight while the charts scroll under it */
dialog { width: min(720px, calc(100vw - 24px)); max-height: calc(100vh - 48px); padding: 0; scrollbar-width: thin; }
header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 14px 24px; background: var(--solid); border-bottom: 1px solid var(--line); }
h2 { margin: 0; font-size: 18px; font-weight: 680; letter-spacing: -0.015em; }
.charts { padding: 4px 24px 24px; }
section { padding: 20px 0; }
section + section { border-top: 1px solid var(--line); }
h3 { margin: 0 0 12px; font-size: 14px; font-weight: 650; }
.chart { position: relative; }
.muted { margin: 20px 0 0; color: var(--ink-2); font-size: 13.5px; }
</style>
