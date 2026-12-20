// The numbers behind the statistics dialog's charts, our own code since Chart.js went (FunderMapsStudio #263: fewer
// packages). Kept apart from the drawing (StatChart.vue) so e2e/stats.mjs can check them without a browser. The axes
// count the way Chart.js's did, so the charts keep the same steps: at most 11 ticks, 1-2-5 steps, from a step below the
// lowest value to a step above the highest.

export interface XY { x: number; y: number }
export interface Slice { label: string; value: number; color: string }
export interface Bar { label: string; value: number }

export type ChartSpec =
  | { kind: 'scatter'; points: XY[]; trend: XY[]; pointColor: string; trendColor: string; xLabel: (v: number) => string; yTitle: string; tip: (p: XY) => string }
  | { kind: 'pie'; slices: Slice[]; tip: (s: Slice) => string }
  | { kind: 'bar'; horizontal: boolean; name: string; bars: Bar[]; fill: string; stroke: string };

/** 1, 2, 5 or 10 times a power of ten: the step size at least `range`. */
export function niceNum(range: number): number {
  const rounded = Math.round(range);
  if (Math.abs(range - rounded) <= range / 1000) range = rounded;
  const pow = 10 ** Math.floor(Math.log10(range));
  const f = range / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

const decimals = (v: number) => {
  const [digits, exp] = String(v).split('e');
  const frac = digits.split('.')[1]?.length ?? 0;
  return Math.max(0, frac - Number(exp ?? 0));
};

/** The ticks of a value axis from `lo` to `hi`. `integer`: whole steps only (counts); `zero`: the axis takes 0 in. */
export function niceTicks(lo: number, hi: number, { maxTicks = 11, integer = false, zero = false } = {}): number[] {
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (lo === hi) {
    const off = hi === 0 ? 1 : Math.abs(hi * 0.05);
    hi += off;
    if (!zero) lo -= off;
  }
  const spaces = Math.max(1, maxTicks - 1);
  let step = niceNum((hi - lo) / spaces);
  const needed = Math.ceil(hi / step) - Math.floor(lo / step);
  if (needed > spaces) step = niceNum((needed * step) / spaces);
  if (integer) step = Math.max(1, Math.ceil(step));
  const f = 10 ** decimals(step);
  const first = Math.round(Math.floor(lo / step) * step * f) / f;
  const last = Math.round(Math.ceil(hi / step) * step * f) / f;
  const n = Math.round((last - first) / step);
  return Array.from({ length: n + 1 }, (_, i) => Math.round((first + i * step) * f) / f);
}

/** A straight least-squares line through the points, as its two ends (the first and the last x). */
export function trendLine(points: XY[]): XY[] {
  const n = points.length;
  if (!n) return [];
  const mx = points.reduce((t, p) => t + p.x, 0) / n, my = points.reduce((t, p) => t + p.y, 0) / n;
  const den = points.reduce((t, p) => t + (p.x - mx) ** 2, 0);
  const slope = den ? points.reduce((t, p) => t + (p.x - mx) * (p.y - my), 0) / den : 0;
  return [points[0], points[n - 1]].map((p) => ({ x: p.x, y: my + slope * (p.x - mx) }));
}

/** `v` on an axis from `d0`..`d1` drawn from pixel `r0` to `r1`. */
export const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => (d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));

export interface Arc { path: string; mid: number; share: number }
/** Pie slices clockwise from the top, as SVG paths; `mid` is the angle halfway (for the tooltip). */
export function pieSlices(values: number[], cx: number, cy: number, r: number): Arc[] {
  const total = values.reduce((t, v) => t + Math.max(0, v), 0);
  let at = -Math.PI / 2;
  const pt = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  return values.map((v) => {
    const share = total ? Math.max(0, v) / total : 0;
    const from = at, to = at + share * 2 * Math.PI;
    at = to;
    // one slice that is everything: a whole circle (an arc cannot end where it starts)
    const path = share >= 1 - 1e-9
      ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 1 ${2 * r} 0 a ${r} ${r} 0 1 1 ${-2 * r} 0 Z`
      : share <= 0 ? '' : `M ${cx} ${cy} L ${pt(from)} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${pt(to)} Z`;
    return { path, mid: (from + to) / 2, share };
  });
}

/** Show every k-th category label: a label `size` px long, with categories `room` px apart, never overlaps the next. */
export const labelEvery = (room: number, size: number) => Math.max(1, Math.ceil((size + 4) / Math.max(1, room)));
