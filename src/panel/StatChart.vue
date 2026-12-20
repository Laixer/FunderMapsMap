<script setup lang="ts">
// One chart of the statistics dialog, drawn as SVG by our own code (was Chart.js; FunderMapsStudio #263). Looks and
// works as before: axes with 1-2-5 steps and grid lines, a tooltip on hover, the legend under a pie or the subsidence
// chart switches a part off and on. Drawn 1:1 at the size of its box, again when the box changes.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { labelEvery, niceTicks, pieSlices, scale, type ChartSpec } from './charts';

const props = defineProps<{ chart: ChartSpec; label: string; id: string }>();

const FONT = 12, LINE = 14.4, TICK = 8, PAD = 3;
const plot = ref<HTMLDivElement>();
const size = ref({ w: 0, h: 0 });
let observer: ResizeObserver | undefined;
let ctx: CanvasRenderingContext2D | null = null;
onMounted(() => {
  const el = plot.value!;
  ctx = document.createElement('canvas').getContext('2d');
  if (ctx) ctx.font = `${FONT}px ${getComputedStyle(el).fontFamily}`;
  const measure = () => { size.value = { w: el.clientWidth, h: el.clientHeight }; };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(el);
});
onBeforeUnmount(() => observer?.disconnect());
const textW = (t: string) => (ctx ? ctx.measureText(t).width : t.length * 6.5);

const nl = new Intl.NumberFormat('nl-NL');
const tickText = (ticks: number[]) => {
  const d = Math.max(0, ...ticks.map((t) => String(t).split('.')[1]?.length ?? 0));
  const f = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });
  return ticks.map((t) => (t === 0 ? '0' : f.format(t)));
};

// the legend: parts switched off by a click, as Chart.js's legend did
const off = ref(new Set<number>());
function toggle(i: number) {
  const next = new Set(off.value);
  if (!next.delete(i)) next.add(i);
  off.value = next;
  tip.value = null;
}
const legend = computed(() => {
  const c = props.chart;
  if (c.kind === 'pie') return c.slices.map((s) => ({ label: s.label, fill: s.color, line: 'var(--solid)' }));
  if (c.kind === 'scatter') return [{ label: 'Meting', fill: c.pointColor, line: c.pointColor }, { label: 'Trend', fill: 'var(--line)', line: c.trendColor }];
  return [];
});

// the tooltip: where (in the box), a bold title (may be empty), one line with its colour
interface Tip { x: number; y: number; title: string; text: string; fill: string; line: string }
const tip = ref<Tip | null>(null);
const show = (t: Tip) => { tip.value = t; };
const hide = () => { tip.value = null; };

interface Line { x1: number; y1: number; x2: number; y2: number }
interface Label { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; rotate?: number }
interface Mark { key: string; x: number; y: number; w: number; h: number; tip: Tip }

const drawing = computed(() => {
  const { w, h } = size.value;
  const c = props.chart;
  const grid: Line[] = [], labels: Label[] = [], bars: Mark[] = [];
  const out = { grid, labels, bars, slices: [] as { key: string; path: string; color: string; tip: Tip }[], dots: [] as { x: number; y: number; tip: Tip }[], trend: null as Line | null, yTitle: null as Label | null };
  if (w < 20 || h < 20) return out;

  if (c.kind === 'pie') {
    const shown = c.slices.map((s, i) => ({ s, i })).filter(({ i }) => !off.value.has(i));
    const r = Math.max(0, Math.min(w, h) / 2 - 1), cx = w / 2, cy = h / 2;
    pieSlices(shown.map(({ s }) => s.value), cx, cy, r).forEach((a, k) => {
      const { s, i } = shown[k];
      if (!a.path) return;
      out.slices.push({ key: String(i), path: a.path, color: s.color, tip: { x: cx + (r / 2) * Math.cos(a.mid), y: cy + (r / 2) * Math.sin(a.mid), title: s.label, text: c.tip(s), fill: s.color, line: 'var(--solid)' } });
    });
    return out;
  }

  if (c.kind === 'bar' && !c.horizontal) {
    const values = c.bars.map((b) => b.value);
    const top = LINE / 2;
    const ticks = niceTicks(0, Math.max(...values), { integer: true, zero: true, maxTicks: Math.min(11, Math.ceil(h / LINE)) });
    const texts = tickText(ticks);
    const left = Math.max(...texts.map(textW)) + PAD + TICK;
    const plotW = w - left, n = c.bars.length, room = plotW / n;
    const widest = Math.max(...c.bars.map((b) => textW(b.label)));
    const turn = widest > room - 4;
    const bottomH = TICK + PAD + (turn ? widest * Math.SQRT1_2 + LINE * Math.SQRT1_2 : LINE);
    const bottom = h - bottomH;
    const y = scale(ticks[0], ticks[ticks.length - 1], bottom, top);
    ticks.forEach((t, i) => {
      grid.push({ x1: left - TICK, y1: y(t), x2: w, y2: y(t) });
      labels.push({ x: left - TICK - PAD, y: y(t), text: texts[i], anchor: 'end' });
    });
    for (let i = 0; i <= n; i++) grid.push({ x1: left + i * room, y1: top, x2: left + i * room, y2: bottom + TICK });
    const every = turn ? labelEvery(room, LINE) : 1;
    c.bars.forEach((b, i) => {
      const cx = left + (i + 0.5) * room, bw = room * 0.72;
      bars.push({ key: b.label, x: cx - bw / 2, y: y(b.value), w: bw, h: Math.max(0, bottom - y(b.value)), tip: { x: cx, y: y(b.value), title: b.label, text: `${c.name}: ${nl.format(b.value)}`, fill: c.fill, line: c.stroke } });
      if (i % every === 0) labels.push(turn ? { x: cx, y: bottom + TICK + PAD, text: b.label, anchor: 'end', rotate: -45 } : { x: cx, y: bottom + TICK + PAD + LINE / 2, text: b.label, anchor: 'middle' });
    });
    return out;
  }

  // the two with a value axis along the bottom: the subsidence (time) and the counts per year (horizontal bars)
  const top = LINE / 2;
  const bottom = h - (TICK + PAD + LINE);
  if (c.kind === 'bar') {
    const ticks = niceTicks(0, Math.max(...c.bars.map((b) => b.value)), { integer: true, zero: true, maxTicks: Math.min(11, Math.ceil(w / 40)) });
    const texts = tickText(ticks);
    const left = Math.max(...c.bars.map((b) => textW(b.label))) + PAD + TICK;
    const right = w - textW(texts[texts.length - 1]) / 2;
    const x = scale(ticks[0], ticks[ticks.length - 1], left, right);
    ticks.forEach((t, i) => {
      grid.push({ x1: x(t), y1: top, x2: x(t), y2: bottom + TICK });
      labels.push({ x: x(t), y: bottom + TICK + PAD + LINE / 2, text: texts[i], anchor: 'middle' });
    });
    const n = c.bars.length, room = (bottom - top) / n, every = labelEvery(room, LINE);
    for (let i = 0; i <= n; i++) grid.push({ x1: left - TICK, y1: top + i * room, x2: right, y2: top + i * room });
    c.bars.forEach((b, i) => {
      const cy = top + (i + 0.5) * room, bh = room * 0.72;
      bars.push({ key: b.label, x: left, y: cy - bh / 2, w: Math.max(0, x(b.value) - left), h: bh, tip: { x: x(b.value), y: cy - bh / 2, title: b.label, text: `${c.name}: ${nl.format(b.value)}`, fill: c.fill, line: c.stroke } });
      if (i % every === 0) labels.push({ x: left - TICK - PAD, y: cy, text: b.label, anchor: 'end' });
    });
    return out;
  }

  const xs = c.points.map((p) => p.x), ys = c.points.map((p) => p.y);
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys), { maxTicks: Math.min(11, Math.ceil((bottom - top) / LINE)) });
  const yTexts = tickText(yTicks);
  const titleW = LINE + 8;
  const left = titleW + Math.max(...yTexts.map(textW)) + PAD + TICK;
  const xTicks = niceTicks(Math.min(...xs), Math.max(...xs), { maxTicks: Math.min(6, Math.ceil(w / 40)) });
  const xTexts = xTicks.map((v) => c.xLabel(v));
  const right = w - textW(xTexts[xTexts.length - 1]) / 2;
  const x = scale(xTicks[0], xTicks[xTicks.length - 1], left, right);
  const y = scale(yTicks[0], yTicks[yTicks.length - 1], bottom, top);
  yTicks.forEach((t, i) => {
    grid.push({ x1: left - TICK, y1: y(t), x2: right, y2: y(t) });
    labels.push({ x: left - TICK - PAD, y: y(t), text: yTexts[i], anchor: 'end' });
  });
  xTicks.forEach((t, i) => {
    grid.push({ x1: x(t), y1: top, x2: x(t), y2: bottom + TICK });
    labels.push({ x: x(t), y: bottom + TICK + PAD + LINE / 2, text: xTexts[i], anchor: 'middle' });
  });
  out.yTitle = { x: LINE / 2 + 4, y: (top + bottom) / 2, text: c.yTitle, anchor: 'middle', rotate: -90 };
  if (!off.value.has(0)) for (const p of c.points) out.dots.push({ x: x(p.x), y: y(p.y), tip: { x: x(p.x), y: y(p.y), title: '', text: c.tip(p), fill: c.pointColor, line: c.pointColor } });
  if (!off.value.has(1) && c.trend.length === 2) out.trend = { x1: x(c.trend[0].x), y1: y(c.trend[0].y), x2: x(c.trend[1].x), y2: y(c.trend[1].y) };
  return out;
});
const scatterColor = computed(() => (props.chart.kind === 'scatter' ? props.chart : null));
const barColor = computed(() => (props.chart.kind === 'bar' ? props.chart : null));
const tipLeft = computed(() => (tip.value ? Math.min(Math.max(tip.value.x, 90), Math.max(90, size.value.w - 90)) : 0));
</script>

<template>
  <div class="stat">
    <div ref="plot" class="plot" @pointerleave="hide">
      <svg :data-chart="id" role="img" :aria-label="label" :width="size.w" :height="size.h" :viewBox="`0 0 ${size.w} ${size.h}`">
        <g class="grid"><line v-for="(l, i) in drawing.grid" :key="i" :x1="Math.round(l.x1) + 0.5" :y1="Math.round(l.y1) + 0.5" :x2="Math.round(l.x2) + 0.5" :y2="Math.round(l.y2) + 0.5" /></g>
        <g class="ticks">
          <text v-for="(t, i) in drawing.labels" :key="i" :x="t.x" :y="t.y" :text-anchor="t.anchor" dominant-baseline="central" :transform="t.rotate ? `rotate(${t.rotate} ${t.x} ${t.y})` : undefined">{{ t.text }}</text>
          <text v-if="drawing.yTitle" :x="drawing.yTitle.x" :y="drawing.yTitle.y" text-anchor="middle" dominant-baseline="central" :transform="`rotate(-90 ${drawing.yTitle.x} ${drawing.yTitle.y})`">{{ drawing.yTitle.text }}</text>
        </g>
        <path v-for="s in drawing.slices" :key="s.key" class="mark slice" :d="s.path" :fill="s.color" @pointerenter="show(s.tip)" @pointerleave="hide" />
        <rect v-for="b in drawing.bars" :key="b.key" class="mark" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :fill="barColor?.fill" :stroke="barColor?.stroke" stroke-width="1" @pointerenter="show(b.tip)" @pointerleave="hide" />
        <line v-if="drawing.trend" :x1="drawing.trend.x1" :y1="drawing.trend.y1" :x2="drawing.trend.x2" :y2="drawing.trend.y2" :stroke="scatterColor?.trendColor" stroke-width="2" />
        <g v-if="drawing.dots.length">
          <circle v-for="(d, i) in drawing.dots" :key="i" :cx="d.x" :cy="d.y" r="2" :fill="scatterColor?.pointColor" />
          <circle v-for="(d, i) in drawing.dots" :key="`hit${i}`" class="hit" :cx="d.x" :cy="d.y" r="6" @pointerenter="show(d.tip)" @pointerleave="hide" />
        </g>
      </svg>
      <div v-if="tip" class="tip" role="presentation" :style="{ left: `${tipLeft}px`, top: `${tip.y}px` }">
        <b v-if="tip.title">{{ tip.title }}</b>
        <span><i :style="{ background: tip.fill, borderColor: tip.line }"></i>{{ tip.text }}</span>
      </div>
    </div>
    <div v-if="legend.length" class="legend">
      <button v-for="(l, i) in legend" :key="l.label" type="button" :aria-pressed="!off.has(i)" :class="{ off: off.has(i) }" @click="toggle(i)">
        <i :style="{ background: l.fill, borderColor: l.line }"></i>{{ l.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.stat { display: flex; flex-direction: column; height: 100%; }
.plot { position: relative; flex: 1; min-height: 0; }
svg { display: block; overflow: visible; font-size: 12px; }
.grid line { stroke: var(--line); stroke-width: 1; shape-rendering: crispEdges; }
.ticks text { fill: var(--ink-2); }
.slice { stroke: var(--solid); stroke-width: 2; stroke-linejoin: round; }
.mark:hover { filter: saturate(1.5) brightness(0.92); }
.hit { fill: transparent; }
.tip {
  position: absolute; z-index: 1; transform: translate(-50%, calc(-100% - 8px)); pointer-events: none; display: grid; gap: 2px;
  padding: 6px; border-radius: 6px; background: rgba(0, 0, 0, 0.8); color: #fff; font-size: 12px; white-space: nowrap;
}
.tip span, .legend button { display: inline-flex; align-items: center; gap: 6px; }
.tip i { width: 10px; height: 10px; border: 1px solid #fff; }
.legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 10px; padding-top: 8px; }
.legend button { padding: 2px 0; border: 0; background: none; color: var(--ink-2); font-size: 12px; cursor: pointer; }
.legend button.off { text-decoration: line-through; }
.legend i { width: 40px; height: 12px; border: 2px solid; box-sizing: border-box; }
</style>
