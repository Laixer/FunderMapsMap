// The simulation ("Wat als"): the city as it would be under a different groundwater level, in a later year, or after a
// cloudburst. This module holds the rules and the numbers; the controller applies them to the 3D scene
// (engine/sim.ts draws piles, water and rain; engine/scene.ts sinks and ghosts the buildings).
//
// What it rests on, per building, from the data tiles the map already has:
//   foundation_type   which piles (or none) are under it
//   drystand          metres of wood above the groundwater (model 2026.3: groundwater depth − 1.5 m for wood piles,
//                     − 2.5 m for wood under a concrete charger); so the groundwater depth is drystand + that depth
//   dewatering_depth  the same for a shallow foundation (groundwater depth − 0.6 m)
//   velocity          the measured subsidence (InSAR), mm a year, negative = down
// and from the 3D tiles: each building's ground level (m NAP). The rest is schematic and said so on screen: pile
// length, a straight-line continuation of today's subsidence, a neighbourhood that fills up without run-off (flood.ts).
import type { Props } from '@/data/building-data';
import { RISK, WATER_CLASSES, floodNote, type RainChoice } from '@/map/flood';

export type SimMode = 'off' | 'under' | 'sink' | 'flood';
export type Kind = 'wood' | 'charger' | 'concrete' | 'shallow' | 'other';

export interface SimInput {
  kind: Kind | null;
  /** mm a year, negative = going down */
  velocity: number | null;
  /** groundwater depth under the street, metres (positive = below) */
  water: number | null;
}

export interface SimUi {
  mode: SimMode;
  /** the year shown by "Bodemdaling" */
  year: number;
  /** groundwater change in cm (negative = lower = drier) */
  water: number;
  /** "Hoosbui": the rain event chosen, or 'own' for the slider's water level */
  rain: RainChoice;
  /** …that level, cm above the lowest ground of the neighbourhood */
  flood: number;
  stats: { value: string; label: string; worse: boolean }[];
  legend: { color: string; label: string }[];
  /** "Hoosbui": the buildings around the view per class of the chance of water damage, A to E (WATER_CLASSES) */
  classes: number[];
  /** "Hoosbui": the chosen building: its class (0 = A … 4 = E) and its water in words */
  building: { class: number; water: string } | null;
  note: string;
  /** made-up values per building instead of the real ones (screenshots, demos): ?simdemo in the address */
  demo: boolean;
}

export const NOW_YEAR = 2026;
export const LAST_YEAR = 2076;
/** "Bodemdaling" draws subsidence this many times deeper than it is, or 50 years of a few mm would not show */
export const SINK_EXAGGERATION = 40;

/** the map's own foundation colours (palette.ts, 2026) */
export const KIND_COLOR: Record<Kind, string> = {
  wood: '#A1462A', charger: '#DC9B2F', concrete: '#9DAAC0', shallow: '#E5484D', other: '#EAC54F',
};
export const KIND_LABEL: Record<Kind, string> = {
  wood: 'Houten paal', charger: 'Houten paal met oplanger', concrete: 'Betonnen of stalen paal', shallow: 'Ondiepe fundering', other: 'Overig',
};
/** depth of the top of the wood (or the footing) under the street, metres: the model's own assumptions */
export const HEAD_DEPTH: Record<Kind, number> = { wood: 1.5, charger: 2.5, concrete: 0.8, shallow: 0.6, other: 1.0 };
/** schematic pile length to the bearing sand, metres under the street (the data tiles carry no pile length) */
export const TIP_DEPTH: Record<Kind, number> = { wood: 13, charger: 14, concrete: 16, shallow: 0.95, other: 12 };
/** "Grondwater" draws depth this many times deeper, or a few decimetres of dry wood would not show */
export const UNDER_EXAGGERATION = 2.5;
/** …and the piles only down to this depth (metres, real): the rest would only fill the picture */
export const DRAWN_DEPTH = 6;
/** the foot of a quay wall under the street, metres (schematic: brickwork on a wooden floor on piles) */
export const QUAY_DEPTH = 2.4;
/** floats per beam handed to the 3D engine: x1, y1, x2, y2, z, r, g, b (engine/sim.ts BEAM_STRIDE, the same) */
export const BEAM_STRIDE = 8;
/** "Pandzakking" (palette.ts, 2026): little to much */
const SINK_RAMP = ['#EEF1F8', '#D2DCF2', '#ABBEEA', '#7E9BE0', '#5774D3', '#3E52B8', '#2A2F7F'];
const SINK_STEPS = [2, 5, 10, 15, 20, 30];
const SINK_LABELS = ['< 2 cm', '2–5 cm', '5–10 cm', '10–15 cm', '15–20 cm', '20–30 cm', '> 30 cm'];

export function initialSim(): SimUi {
  let demo = false;
  try { demo = new URLSearchParams(location.search).has('simdemo'); } catch { /* no location */ }
  return { mode: 'off', year: 2051, water: 0, rain: 't100', flood: 25, stats: [], legend: [], classes: [0, 0, 0, 0, 0], building: null, note: '', demo };
}

/** the group of a foundation_type code (wood, wood under a charger, concrete or steel, shallow, other); null = unknown */
export function kindOf(type: unknown): Kind | null {
  const t = typeof type === 'string' ? type : '';
  if (!t) return null;
  if (t === 'wood_charger') return 'charger';
  if (t.startsWith('wood')) return 'wood';
  if (t === 'concrete' || t === 'steel_pile' || t === 'weighted_pile') return 'concrete';
  if (t.startsWith('no_pile')) return 'shallow';
  return 'other';
}

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** 0 ≤ h < 1, the same for the same pand number and salt */
function hash(id: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** a building's inputs: from its data, or made up (demo) */
export function simInput(p: Props | undefined, id: string, demo: boolean): SimInput {
  if (demo) {
    const a = hash(id, 1), b = hash(id, 2), c = hash(id, 3);
    const kind: Kind = a < 0.42 ? 'wood' : a < 0.55 ? 'charger' : a < 0.84 ? 'concrete' : a < 0.97 ? 'shallow' : 'other';
    const water = kind === 'shallow' ? 0.35 + c * 0.7 : 0.7 + c * 1.2 + (kind === 'charger' ? 1.0 : 0);
    // the drier the wood, the faster it tends to go down
    const dry = Math.max(0, water - HEAD_DEPTH[kind]);
    const velocity = -(0.15 + b * b * 2.6 + (kind === 'wood' || kind === 'shallow' ? dry * 2.2 : 0)) * (kind === 'concrete' ? 0.35 : 1);
    return { kind, velocity, water };
  }
  if (!p) return { kind: null, velocity: null, water: null };
  const kind = kindOf(p.foundation_type);
  const drystand = num(p.drystand), dewatering = num(p.dewatering_depth);
  let water: number | null = null;
  if ((kind === 'wood' || kind === 'charger') && drystand !== null) water = drystand + HEAD_DEPTH[kind];
  else if (kind === 'shallow' && dewatering !== null) water = dewatering + HEAD_DEPTH.shallow;
  return { kind, velocity: num(p.velocity), water };
}

/** metres of wood above the groundwater at a groundwater change of `shiftCm`; ≤ 0 = wet (or no wood) */
export function dryness(s: SimInput, shiftCm: number): number {
  if ((s.kind !== 'wood' && s.kind !== 'charger') || s.water === null) return -1;
  return s.water - shiftCm / 100 - HEAD_DEPTH[s.kind];
}

export function dryColor(d: number): string { return d < 0.25 ? RISK[2] : d < 0.5 ? RISK[3] : RISK[4]; }

/** subsidence in cm by a year */
export function sunkCm(s: SimInput, year: number): number {
  return s.velocity === null ? 0 : Math.max(0, (-s.velocity * (year - NOW_YEAR)) / 10);
}

export function sinkColor(cm: number): string {
  let i = 0;
  while (i < SINK_STEPS.length && cm >= SINK_STEPS[i]) i++;
  return SINK_RAMP[i];
}

export function legendFor(mode: SimMode): { color: string; label: string }[] {
  if (mode === 'under') return [
    { color: RISK[2], label: 'Paalkop droog < 25 cm' }, { color: RISK[3], label: '25–50 cm' }, { color: RISK[4], label: '> 50 cm' },
    { color: KIND_COLOR.wood, label: 'Hout, nat' }, { color: KIND_COLOR.concrete, label: 'Beton of staal' }, { color: '#3D9BFF', label: 'Grondwater' },
  ];
  if (mode === 'sink') return SINK_RAMP.map((color, i) => ({ color, label: SINK_LABELS[i] }));
  if (mode === 'flood') return WATER_CLASSES.map((c) => ({ color: c.color, label: c.name }));
  return [];
}

export function noteFor(mode: SimMode, demo: boolean, rain: RainChoice = 'own'): string {
  const made = demo ? 'Voorbeeldwaarden per pand, geen echte gegevens. ' : '';
  if (mode === 'under') return `${made}Grondwater en paalkop volgens het model; diepte ${String(UNDER_EXAGGERATION).replace('.', ',')}× overdreven, palen ingekort.`;
  if (mode === 'sink') return `${made}Gemeten zakking (InSAR) rechtdoor doorgetrokken; hoogte ${SINK_EXAGGERATION}× overdreven. Geen voorspelling.`;
  if (mode === 'flood') return floodNote(rain);
  return '';
}

export interface Sample { x: number; y: number; v: number }

/**
 * Values on a grid from scattered samples (the buildings): inverse distance weighting over the samples within `reach`
 * metres; NaN where none is that close, so the surface ends where the buildings end.
 */
export function gridFrom(samples: Sample[], centre: [number, number], radius: number, cell: number, reach: number):
  { x0: number; y0: number; cell: number; nx: number; ny: number; z: Float32Array } {
  const nx = Math.ceil((radius * 2) / cell), ny = nx;
  const x0 = centre[0] - radius, y0 = centre[1] - radius;
  const bucket = reach;
  const hashKey = (x: number, y: number) => `${Math.floor(x / bucket)},${Math.floor(y / bucket)}`;
  const buckets = new Map<string, Sample[]>();
  for (const s of samples) {
    const k = hashKey(s.x, s.y);
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(s);
  }
  const z = new Float32Array((nx + 1) * (ny + 1)).fill(NaN);
  const r2 = reach * reach;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + i * cell, y = y0 + j * cell;
    if ((x - centre[0]) ** 2 + (y - centre[1]) ** 2 > radius * radius) continue;
    const bx = Math.floor(x / bucket), by = Math.floor(y / bucket);
    let w = 0, sum = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const b = buckets.get(`${bx + dx},${by + dy}`);
      if (!b) continue;
      for (const s of b) {
        const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
        if (d2 > r2) continue;
        const k = 1 / (d2 + 9);
        w += k; sum += k * s.v;
      }
    }
    if (w > 0) z[j * (nx + 1) + i] = sum / w;
  }
  return { x0, y0, cell, nx, ny, z };
}

const nf = new Intl.NumberFormat('nl-NL');
export const fmtCount = (n: number) => nf.format(n);

/** floats per pile piece handed to the 3D engine: x, y, top z, bottom z, r, g, b (engine/sim.ts PILE_STRIDE, the same) */
export const PILE_STRIDE = 7;
