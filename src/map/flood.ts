// "Hoosbui" in "Wat als" (map/sim.ts): the rain events to choose from, the water they leave in a neighbourhood, and the
// five classes of the chance of water damage. Events and classes: the approach "Risico ondiepe funderingen" (KBF, KCAF
// and RVO, July 2025) and the method report behind it; the sewer's 20 mm an hour: Klimaateffectatlas.
//
// What is left of the rain after the sewer (the net rain) fills the neighbourhood from its lowest ground upwards, and
// nothing flows in or out: one water level per neighbourhood. The map knows the ground at each building only (3D
// Basisvoorziening), so every building stands for an equal share of the neighbourhood's surface.
//
// These classes are NOT the letters of the foundation risk, though both run from A to E in the same colours: on screen
// a class goes by its name first ("Behoorlijk"), always under the words "kans op waterschade".

/** good to bad, the map's own five colours for A to E (palette.ts) */
export const RISK = ['#30A46C', '#99D52A', '#FFC53D', '#F76B15', '#E5484D'];

export type RainId = 't2' | 't5' | 't10' | 't100' | 't1000';
export interface RainEvent { id: RainId; name: string; /** in the choice, after how often it comes */ short: string; mm: number; minutes: number; /** once in this many years */ years: number }

export const RAIN: RainEvent[] = [
  { id: 't2', name: 'Bui 08', short: 'bui 08', mm: 20, minutes: 60, years: 2 },
  { id: 't5', name: 'Bui 09', short: 'bui 09', mm: 30, minutes: 60, years: 5 },
  { id: 't10', name: 'Bui 10', short: 'bui 10', mm: 36, minutes: 45, years: 10 },
  { id: 't100', name: 'Stresstestbui', short: 'stresstest', mm: 70, minutes: 120, years: 100 },
  { id: 't1000', name: 'Extreme stresstestbui', short: 'extreem', mm: 140, minutes: 120, years: 1000 },
];
/** what is chosen: an event, or the slider's own water level */
export type RainChoice = RainId | 'own';
export const isRain = (v: unknown): v is RainId => RAIN.some((r) => r.id === v);
export const rainOf = (id: RainChoice): RainEvent | null => RAIN.find((r) => r.id === id) ?? null;

/** what the sewer stores and drains together, mm an hour */
export const SEWER_MM_PER_HOUR = 20;
export const sewerMm = (r: RainEvent): number => Math.min(r.mm, (SEWER_MM_PER_HOUR * r.minutes) / 60);
/** the rain that stays on the street, mm */
export const netMm = (r: RainEvent): number => r.mm - sewerMm(r);

/** a building's neighbourhood: the buildings within this many metres of it */
export const REACH = 120;
/** the lowest ground of a neighbourhood is its fifth percentile: a cellar entrance or a wrong height would drink all the water */
const LOWEST = 0.05;
/** the threshold of the front door above the ground at the building, metres: assumed, the data has no measured one */
export const SILL = 0.05;

/** the lowest ground (m) of ground levels sorted from low to high */
export const lowestOf = (sorted: ArrayLike<number>): number => sorted[Math.floor(sorted.length * LOWEST)];

/**
 * The level (m) the water stands at when `net` metres of rain over the whole surface gather from the lowest ground
 * upwards: mean(max(0, level − ground)) = net. Ground levels sorted from low to high, equal shares; ground under the
 * lowest counts as the lowest. No net rain: the lowest ground itself.
 */
export function fillLevel(sorted: ArrayLike<number>, net: number): number {
  const low = lowestOf(sorted);
  if (!(net > 0)) return low;
  const volume = net * sorted.length;
  let sum = 0;
  for (let k = 0; k < sorted.length; k++) {
    sum += Math.max(low, sorted[k]);
    const level = (volume + sum) / (k + 1);
    if (k + 1 === sorted.length || level <= Math.max(low, sorted[k + 1])) return level;
  }
  return low;
}

export interface Ground { x: number; y: number; g: number }

/**
 * The water at the front of the first `count` buildings, metres: the level of its neighbourhood (every building within
 * REACH, itself too) minus its own ground; negative = the level stays that far under the ground. `net`: metres of
 * net rain; or `rise`: the level itself, metres above the lowest ground (the slider).
 */
export function waterAt(all: Ground[], count: number, water: { net: number } | { rise: number }): Float64Array {
  const buckets = new Map<string, number[]>();
  all.forEach((s, i) => {
    const k = `${Math.floor(s.x / REACH)},${Math.floor(s.y / REACH)}`;
    const b = buckets.get(k);
    if (b) b.push(i); else buckets.set(k, [i]);
  });
  const near = new Float64Array(all.length);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const s = all[i];
    const bx = Math.floor(s.x / REACH), by = Math.floor(s.y / REACH);
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of buckets.get(`${bx + dx},${by + dy}`) ?? []) {
        const o = all[j];
        if ((o.x - s.x) ** 2 + (o.y - s.y) ** 2 <= REACH * REACH) near[n++] = o.g;
      }
    }
    const sorted = near.subarray(0, n).sort();
    const low = lowestOf(sorted);
    const level = 'net' in water ? fillLevel(sorted, water.net) : low + water.rise;
    out[i] = level - Math.max(low, s.g);
  }
  return out;
}

export interface WaterClass { letter: 'A' | 'B' | 'C' | 'D' | 'E'; name: string; color: string; /** in the legend, at the assumed threshold */ when: string }
export const WATER_CLASSES: WaterClass[] = [
  { letter: 'A', name: 'Nihil', color: RISK[0], when: 'waterpeil meer dan 45 cm onder het maaiveld' },
  { letter: 'B', name: 'Beperkt', color: RISK[1], when: 'waterpeil 5 tot 45 cm onder het maaiveld' },
  { letter: 'C', name: 'Reëel', color: RISK[2], when: 'waterpeil tot 5 cm onder het maaiveld' },
  { letter: 'D', name: 'Behoorlijk', color: RISK[3], when: 'water aan de gevel, tot 5 cm' },
  { letter: 'E', name: 'Onvermijdelijk', color: RISK[4], when: '5 cm of meer, boven de dorpel' },
];

/** the class (0 = A … 4 = E) of a building with this much water at its front (waterAt), by the distance to its threshold */
export function waterClass(water: number, sill = SILL): number {
  // to the millimetre: 0,35 − 0,30 is 5 cm, whatever a computer makes of it
  const w = Math.round(water * 1000), below = Math.round(sill * 1000) - w;
  if (below <= 0) return 4;
  if (w > 0) return below <= 100 ? 3 : 2;
  return below <= 100 ? 2 : below <= 500 ? 1 : 0;
}

const nf = new Intl.NumberFormat('nl-NL');
export const everyYears = (r: RainEvent): string => `eens per ${nf.format(r.years)} jaar`;
export const lasts = (r: RainEvent): string => (r.minutes % 60 ? `${r.minutes} minuten` : `${r.minutes / 60} uur`);

/** what falls, what the sewer takes and what stays, in a line */
export function rainLine(r: RainEvent): string {
  const net = netMm(r);
  const falls = `${r.name}: ${r.mm} mm in ${lasts(r)}. `;
  return falls + (net > 0 ? `De riolering verwerkt ${sewerMm(r)} mm, ${net} mm blijft op straat.` : 'De riolering verwerkt dat: er blijft geen water op straat.');
}

/** what the picture rests on, under the legend */
export function floodNote(choice: RainChoice): string {
  const r = rainOf(choice);
  const from = r
    ? `Aangenomen: de riolering verwerkt ${SEWER_MM_PER_HOUR} mm per uur; de rest vult de omgeving van elk pand (${REACH} m) vanaf het laagste maaiveld en stroomt niet weg.`
    : `De waterhoogte is zelf gekozen, boven het laagste maaiveld in de omgeving van elk pand (${REACH} m).`;
  return `Een indicatie om buurten te vergelijken, geen voorspelling voor één pand. ${from} De dorpel is niet gemeten: aangenomen ${SILL * 100} cm boven het maaiveld bij het pand. Grijze panden zijn niet berekend: te ver van het midden van het beeld, of zonder maaiveldhoogte.`;
}

/** the water at one building in words: "3 cm water aan de gevel", "gevel droog, waterpeil 12 cm onder het maaiveld" */
export function waterWords(water: number): string {
  const w = Math.round(water * 1000) / 10;
  if (w > 0) return w < 1 ? 'minder dan 1 cm water aan de gevel' : `${nf.format(Math.round(w))} cm water aan de gevel`;
  return w > -1 ? 'gevel droog, waterpeil net op of onder het maaiveld' : `gevel droog, waterpeil ${nf.format(Math.round(-w))} cm onder het maaiveld`;
}

/** the event a question names ("bui van eens per 100 jaar", "bui 09", "70 mm", "stresstest"), or null */
export function rainIn(text: string): RainId | null {
  const t = text.toLowerCase();
  const by = (test: (r: RainEvent) => boolean) => RAIN.find(test)?.id ?? null;
  const years = /\b(?:per|elke|iedere|in de)\s+(\d{1,3}(?:\.\d{3})+|\d+)\s*jaar/.exec(t);
  if (years) return by((r) => r.years === Number(years[1].replace(/\./g, '')));
  const name = /\bbui\s*(08|8|09|9|10)\b(?!\s*(?:mm|cm))/.exec(t);
  if (name) return by((r) => r.name === `Bui ${name[1].padStart(2, '0')}`);
  const mm = /\b(\d+)\s*(?:mm|millimeter)\b/.exec(t);
  if (mm) return by((r) => r.mm === Number(mm[1]));
  if (/stresstest/.test(t)) return /extre?m/.test(t) ? 't1000' : 't100';
  return null;
}
