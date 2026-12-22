// What a link keeps besides the mapset, the building (route.ts) and the camera (the hash): the layers on the map, the
// filter and "Wat als". Query parameters, readable and short:
//   ?layer=foundation-recovery,foundation-type-established   the chosen layer first, then the layers shown with it
//   &f=foundation:in:wood,wood_charger;construction_year:lt:1930   conditions (field:op[:value,value…]) split by ";"
//   &match=any                                                any one condition (all of them when left out)
//   &sim=under:-40 | sim=sink:2051 | sim=flood:30             "Wat als": its mode and its slider
//   &sim=flood:t100                                           …or a rain event, by its return period in years (flood.ts)
// A value is percent-encoded on its own, so ":", "," and ";" in it never split it. Whatever does not make sense is left
// out on reading; reading never throws. A link without these parameters opens as before.
import { FIELDS, isField, validConditions, type Condition, type Match } from '@/map/filter';
import { LAST_YEAR, NOW_YEAR, type SimMode, type SimUi } from '@/map/sim';
import { everyYears, isRain, rainOf, type RainId } from '@/map/flood';
import { readable } from '@/map/route';

export type SimKey = 'water' | 'year' | 'flood';
/** `rain`: the event a "Hoosbui" link names; its value is null then */
export interface LinkSim { mode: Exclude<SimMode, 'off'>; value: number | null; rain: RainId | null }
export interface Link {
  /** layer ids: the chosen one first, then the ones shown along with it; null = not in the address */
  layers: string[] | null;
  /** null = no filter in the address */
  filter: { conditions: Condition[]; match: Match } | null;
  sim: LinkSim | null;
}

/** the slider of each mode (SimCard's sliders run over these) */
export const SIM_SLIDER: Record<LinkSim['mode'], { key: SimKey; min: number; max: number; step: number }> = {
  under: { key: 'water', min: -100, max: 50, step: 5 },
  sink: { key: 'year', min: NOW_YEAR, max: LAST_YEAR, step: 1 },
  flood: { key: 'flood', min: 0, max: 80, step: 5 },
};

/** a mode with its slider in a few Dutch words: "Bodemdaling, 2051", "Grondwater, −40 cm" */
export function simLabel(mode: LinkSim['mode'], sim: Pick<SimUi, SimKey | 'rain'>): string {
  const value = sim[SIM_SLIDER[mode].key];
  if (mode === 'sink') return `Bodemdaling, ${value}`;
  if (mode === 'flood') { const r = rainOf(sim.rain); return `Hoosbui, ${r ? everyYears(r) : `${value} cm water`}`; }
  return `Grondwater, ${value === 0 ? 'zoals nu' : `${value > 0 ? '+' : '−'}${Math.abs(value)} cm`}`;
}

const MAX_CONDITIONS = 20;
const MAX_LAYERS = 20;
const MAX_PARAM = 2000;

const decode = (s: string): string | null => { try { return decodeURIComponent(s); } catch { return null; } };
const isSimMode = (m: unknown): m is LinkSim['mode'] => m === 'under' || m === 'sink' || m === 'flood';

/** one value as the field expects it: a number for a number field, true/false for a yes/no, else the text */
function typed(field: Condition['field'], op: string, raw: string): unknown {
  if (op === 'exists' || FIELDS[field].kind === 'bool') return raw === 'true' ? true : raw === 'false' ? false : raw;
  if (FIELDS[field].kind === 'number') { const n = Number(raw); return raw.trim() !== '' && Number.isFinite(n) ? n : raw; }
  return raw;
}

function parseCondition(token: string): Condition | null {
  const parts = token.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const [field, op, list] = parts;
  if (!isField(field)) return null;
  if (list === undefined) return { field, op: op as Condition['op'] };
  const values = list.split(',').map(decode);
  if (values.some((v) => v === null)) return null;
  const vals = (values as string[]).map((v) => typed(field, op, v));
  const value = op === 'in' || op === 'between' || vals.length > 1 ? vals : vals[0];
  return { field, op: op as Condition['op'], value };
}

/** the conditions of `f` (one parameter or several), the ones that make sense */
export function parseFilter(params: string[]): Condition[] {
  const tokens = params.filter((p) => p.length <= MAX_PARAM).flatMap((p) => p.split(';')).filter(Boolean).slice(0, MAX_CONDITIONS);
  return validConditions(tokens.map(parseCondition).filter((c): c is Condition => c !== null));
}

export function formatFilter(conditions: Condition[]): string {
  return conditions.map((c) => {
    const head = `${c.field}:${c.op}`;
    if (c.value === undefined) return head;
    const list = (Array.isArray(c.value) ? c.value : [c.value]).map((v) => encodeURIComponent(String(v)));
    return `${head}:${list.join(',')}`;
  }).join(';');
}

export function parseSim(raw: string | null): LinkSim | null {
  if (!raw) return null;
  const [mode, v] = raw.split(':');
  if (!isSimMode(mode)) return null;
  if (mode === 'flood' && isRain(v)) return { mode, value: null, rain: v };
  const s = SIM_SLIDER[mode];
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  const value = Number.isFinite(n) ? Math.min(s.max, Math.max(s.min, Math.round(n / s.step) * s.step)) : null;
  return { mode, value, rain: null };
}

/** what the address says (location.search) */
export function parseLink(search: string = location.search): Link {
  try {
    const q = new URLSearchParams(search);
    const layer = q.get('layer');
    const layers = layer && layer.length <= MAX_PARAM
      ? layer.split(',').map(decode).filter((x): x is string => !!x).slice(0, MAX_LAYERS) : [];
    const conditions = parseFilter(q.getAll('f'));
    return {
      layers: layers.length ? layers : null,
      filter: conditions.length ? { conditions, match: q.get('match') === 'any' ? 'any' : 'all' } : null,
      sim: parseSim(q.get('sim')),
    };
  } catch {
    return { layers: null, filter: null, sim: null };
  }
}

/** the address with these parameters, in place (no history entry): the rest of the query, the path and the hash stay */
export function writeLink(l: { layers: string[]; conditions: Condition[]; match: Match; sim: { mode: SimMode; value: number | string } | null }) {
  const q = new URLSearchParams(location.search);
  const set = (k: string, v: string) => { if (v) q.set(k, v); else q.delete(k); };
  set('layer', l.layers.map(encodeURIComponent).join(','));
  set('f', formatFilter(l.conditions));
  set('match', l.conditions.length && l.match === 'any' ? 'any' : '');
  set('sim', l.sim && l.sim.mode !== 'off' ? `${l.sim.mode}:${l.sim.value}` : '');
  const search = readable(q.toString());
  const next = `${location.pathname}${search ? `?${search}` : ''}${location.hash}`;
  if (next !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', next);
}
