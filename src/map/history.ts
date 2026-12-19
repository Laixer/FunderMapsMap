// "Tijdlijn": the buildings as the model saw them in an earlier month. The data tiles carry, per building whose classes
// changed, the months in which they changed and the values from each of those months on (the tile source
// building_history; the data worker puts them on the building as h_months and h_<field>), and the months there are to
// choose from. A building without them never changed in those months: it was then what it is now. A building whose
// first month comes after the chosen one was not in the model yet.
//
// Only the fields below have a history: the foundation type and its reliability, the four risk letters and the
// recovery type, which is what the foundation and risk layers colour by.
// (Types only from the engine: the data worker imports this file, and must not pull the drawing rules in.)
import type { Props } from '@/data/building-data';
import type { Theme, ThemeResult } from '@/engine/themes';

/** the tile source with the history; asked for a logged-in reader, or when the mapset's token names it */
export const HISTORY_SOURCE = 'building_history';

/** the fields that have a history, as the tiles name them */
export const HISTORY_FIELDS = [
  'foundation_type', 'foundation_type_reliability', 'drystand_risk', 'bio_infection_risk', 'dewatering_depth_risk',
  'unclassified_risk', 'recovery_type',
] as const;

/** the layers whose drawing rules read only fields with a history (and the number of addresses, which has none) */
const LAYERS = new Set([
  'foundation-recovery', 'foundation-type-established', 'foundation-type-cluster', 'foundation-type-indicative',
  'drystand-risk', 'bio-infection-risk', 'dewatering-depth-risk', 'unclassified-risk',
]);

/** does the Tijdlijn change this theme's colours: one of its layers draws from a field with a history */
export function hasHistory(theme: Theme): boolean {
  return !theme.area && theme.layers.some((l) => LAYERS.has(l));
}

/** the history the data tile carries for a building, merged onto it under these names */
export function historyProps(f: Props): Props {
  const out: Props = { h_months: String(f.months ?? '') };
  for (const k of HISTORY_FIELDS) out[`h_${k}`] = String(f[k] ?? '');
  return out;
}

const split = new WeakMap<Props, { months: string[]; values: string[][] }>();
function parsed(p: Props): { months: string[]; values: string[][] } | null {
  const months = p.h_months;
  if (typeof months !== 'string' || !months) return null;
  let s = split.get(p);
  if (!s) {
    s = { months: months.split(','), values: HISTORY_FIELDS.map((k) => String(p[`h_${k}`] ?? '').split(',')) };
    split.set(p, s);
  }
  return s;
}

/**
 * A building as it was in `month` ('YYYY-MM'): the values of its history then, the rest as now. Itself when it has no
 * history (it never changed); null when its history starts after `month` (it was not in the model yet).
 */
export function asOf(p: Props, month: string): Props | null {
  const h = parsed(p);
  if (!h) return p;
  let k = -1;
  for (let i = 0; i < h.months.length && h.months[i] <= month; i++) k = i;
  if (k < 0) return null;
  const out: Props = { ...p };
  HISTORY_FIELDS.forEach((f, i) => {
    const v = h.values[i][k];
    if (v) out[f] = v;
    else delete out[f];
  });
  return out;
}

/**
 * Every building as it was in `month`, in the same order (so the indexes still match). One that was not in the model
 * yet keeps only its ids: no layer draws it. `absent` marks those.
 */
export function monthView(buildings: Props[], month: string): { buildings: Props[]; absent: Uint8Array; absentCount: number } {
  const absent = new Uint8Array(buildings.length);
  let absentCount = 0;
  const out = buildings.map((p, i) => {
    const then = asOf(p, month);
    if (then) return then;
    absent[i] = 1;
    absentCount++;
    return { id: p.id, building_id: p.building_id };
  });
  return { buildings: out, absent, absentCount };
}

/** how many buildings that were in the model in the month have another legend row now than then */
export function changedCount(now: ThemeResult, then: ThemeResult, absent: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < now.rows.length; i++) if (!absent[i] && now.rows[i] !== then.rows[i]) n++;
  return n;
}

/**
 * For the flat map, which draws today's values from the tiles itself: the buildings whose colour in the month differs
 * from the colour they have now, by colour (packed 0xRRGGBB). `shown` gives a building's colour as drawn: its layer's
 * colour, or the neutral one when no layer draws it or its legend row is off.
 */
export function repainted(buildings: Props[], now: ThemeResult, then: ThemeResult, shown: (r: ThemeResult, i: number) => number): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (let i = 0; i < buildings.length; i++) {
    if (now.rows[i] === then.rows[i] && now.colors[i] === then.colors[i]) continue;
    const c = shown(then, i);
    if (c === shown(now, i)) continue;
    const id = String(buildings[i].building_id ?? '');
    if (!id) continue;
    const list = out.get(c);
    if (list) list.push(id);
    else out.set(c, [id]);
  }
  return out;
}

/** the colour a theme result gives a building as drawn, for repainted(): `neutral` when it does not draw it (NONE, below 0) */
export function drawnColor(r: ThemeResult, i: number, off: ReadonlySet<number>, neutral: number): number {
  return r.colors[i] >= 0 && !off.has(r.rows[i]) ? r.colors[i] : neutral;
}

const MONTH_NAMES = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** 'YYYY-MM' in Dutch: 'maart 2025', or short: 'mrt 2025' */
export function monthLabel(m: string, short = false): string {
  const [y, mo] = m.split('-').map(Number);
  return `${(short ? SHORT : MONTH_NAMES)[mo - 1] ?? '?'} ${y}`;
}

/** the months a tile names ('2024-08,2025-03'), checked and sorted; [] for none */
export function parseMonths(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return [...new Set(text.split(',').filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)))].sort();
}

/** what the Tijdlijn shows (UiState.history) */
export interface HistoryUi {
  /** the reader gets the history and there are months to choose from */
  available: boolean;
  on: boolean;
  /** the months to choose from, 'YYYY-MM', oldest first */
  months: string[];
  /** the chosen month (index in months) */
  index: number;
  /** the chosen month in words */
  label: string;
  /** "N panden veranderden van klasse sinds <maand>" */
  line: string;
  /** why the Tijdlijn does not change this map now ('' when it does) */
  note: string;
}

export function initialHistory(): HistoryUi {
  return { available: false, on: false, months: [], index: 0, label: '', line: '', note: '' };
}

const nf = new Intl.NumberFormat('nl-NL');

/** the line under the slider */
export function changedLine(changed: number, absent: number, month: string): string {
  const since = monthLabel(month);
  const head = changed === 0 ? `Geen panden veranderden van klasse sinds ${since}` : `${nf.format(changed)} ${changed === 1 ? 'pand veranderde' : 'panden veranderden'} van klasse sinds ${since}`;
  return absent ? `${head} · ${nf.format(absent)} ${absent === 1 ? 'pand kwam' : 'panden kwamen'} er later bij` : head;
}
