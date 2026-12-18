// The map's filter: which buildings stay in the layer. A filter is a list of conditions on a few fields that the map
// derives from the data tiles it already has (the same per-building properties the layers colour by). Buildings that
// do not pass are drawn and counted as "not in this layer", as a legend row that is switched off.
//
// One rule, three uses: the matcher here (3D colours, the legend, counts), the same rule as a MapLibre expression for
// the 2D map (toExpression), and a Dutch label per condition for the chips.
import type { Props } from '@/data/building-data';
import { KIND_LABEL, kindOf, num } from '@/map/sim';
import * as L from '@/engine/labels';

export type Field =
  | 'foundation' | 'construction_year' | 'sinking_mm_per_year' | 'dry_wood_m'
  | 'risk_drystand' | 'risk_bio' | 'risk_dewatering' | 'risk_unclassified' | 'risk_worst'
  | 'recovered' | 'recovery_type' | 'researched' | 'restoration_costs_eur' | 'has_incident' | 'monitoring';
export type Op = 'eq' | 'ne' | 'in' | 'lt' | 'lte' | 'gt' | 'gte' | 'between' | 'exists';
export type Match = 'all' | 'any';
export interface Condition { field: Field; op: Op; value?: unknown }

export const FOUNDATIONS = ['wood', 'wood_charger', 'concrete', 'shallow', 'combined', 'other'] as const;
const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const RISK_KEY: Partial<Record<Field, string>> = {
  risk_drystand: 'drystand_risk', risk_bio: 'bio_infection_risk', risk_dewatering: 'dewatering_depth_risk', risk_unclassified: 'unclassified_risk',
};
const RISKS = ['risk_drystand', 'risk_bio', 'risk_dewatering', 'risk_unclassified'] as const;

type Kind = 'number' | 'set' | 'bool';
interface FieldSpec {
  kind: Kind;
  /** the field's name in a sentence ("Bouwjaar bekend", "uitgesplitst naar bouwjaar") */
  name: string;
  /** a set field's values, in order */
  values?: readonly string[];
}
export const FIELDS: Record<Field, FieldSpec> = {
  foundation: { kind: 'set', name: 'funderingstype', values: FOUNDATIONS },
  construction_year: { kind: 'number', name: 'bouwjaar' },
  sinking_mm_per_year: { kind: 'number', name: 'pandzakking' },
  dry_wood_m: { kind: 'number', name: 'droogstand' },
  risk_drystand: { kind: 'set', name: 'risico droogstand', values: LETTERS },
  risk_bio: { kind: 'set', name: 'risico bacteriële aantasting', values: LETTERS },
  risk_dewatering: { kind: 'set', name: 'risico ontwateringsdiepte', values: LETTERS },
  risk_unclassified: { kind: 'set', name: 'risico op basis van onderzoek', values: LETTERS },
  risk_worst: { kind: 'set', name: 'slechtste risico', values: LETTERS },
  recovered: { kind: 'bool', name: 'herstel' },
  recovery_type: { kind: 'set', name: 'type herstel', values: Object.keys(L.RECOVERY_TYPE) },
  researched: { kind: 'bool', name: 'onderzoek' },
  restoration_costs_eur: { kind: 'number', name: 'herstelkosten' },
  has_incident: { kind: 'bool', name: 'meldingen' },
  monitoring: { kind: 'bool', name: 'monitoring' },
};
export const isField = (f: unknown): f is Field => typeof f === 'string' && Object.hasOwn(FIELDS, f);

// ---- the fields, from a building's properties -------------------------------------------------------------------------
const text = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v));

/** the foundation group of a foundation_type code (map/sim.ts kindOf; "combined" is a group of its own here) */
function foundationOf(type: unknown): string | null {
  if (type === 'combined') return 'combined';
  const k = kindOf(type);
  return k === null ? null : k === 'charger' ? 'wood_charger' : k;
}
const letter = (v: unknown): string | null => { const t = text(v)?.toUpperCase() ?? null; return t && LETTERS.includes(t) ? t : null; };

/** a field of one building: a number, a code, a letter, true/false; null = not known */
export function valueOf(field: Field, p: Props): number | string | boolean | null {
  switch (field) {
    case 'foundation': return foundationOf(p.foundation_type);
    case 'construction_year': return num(p.construction_year);
    case 'sinking_mm_per_year': { const v = num(p.velocity); return v === null ? null : -v; }
    case 'dry_wood_m': return num(p.drystand);
    case 'risk_worst': {
      let worst = -1;
      for (const r of RISKS) worst = Math.max(worst, LETTERS.indexOf(letter(p[RISK_KEY[r]!]) ?? ''));
      return worst < 0 ? null : LETTERS[worst];
    }
    case 'recovered': return text(p.recovery_type) !== null;
    case 'recovery_type': return text(p.recovery_type);
    case 'researched': return text(p.inquiry_type) !== null;
    case 'restoration_costs_eur': return num(p.restoration_costs);
    case 'has_incident': return p.incident === true;
    case 'monitoring': return p.monitoring === true || p.monitoring === 'true';
    default: return letter(p[RISK_KEY[field]!]);
  }
}

// ---- conditions, made plain ---------------------------------------------------------------------------------------------
/** what a condition tests, in one of four shapes */
type Test =
  | { t: 'range'; field: Field; lo: number; hi: number; loIn: boolean; hiIn: boolean }
  | { t: 'not'; field: Field; value: number }
  | { t: 'set'; field: Field; values: string[]; negate: boolean }
  | { t: 'known'; field: Field; known: boolean }
  | { t: 'bool'; field: Field; value: boolean };

const number = (v: unknown): number | null => (typeof v === 'string' ? num(v.trim().replace(',', '.')) : num(v));
function bool(v: unknown): boolean | null {
  if (v === undefined || v === null || v === true || v === 'true' || v === 1) return true;
  if (v === false || v === 'false' || v === 0) return false;
  return null;
}

/** a set field's value as given (a code, a letter, a foundation group), checked against the field's values */
function code(field: Field, v: unknown): string | null {
  const values = FIELDS[field].values!;
  const t = text(v);
  if (t === null) return null;
  const c = values === LETTERS ? t.toUpperCase() : t.toLowerCase();
  return values.includes(c) ? c : null;
}

/** a condition as a test, or null when it does not make sense (an unknown field, a value of the wrong kind) */
function testOf(c: Condition): Test | null {
  if (!c || !isField(c.field)) return null;
  const { field, op } = c;
  const spec = FIELDS[field];
  if (op === 'exists') {
    if (spec.kind === 'bool') return null;   // always known
    const known = bool(c.value);
    return known === null ? null : { t: 'known', field, known };
  }
  if (spec.kind === 'bool') {
    if (op !== 'eq' && op !== 'ne') return null;
    const v = bool(c.value);
    return v === null ? null : { t: 'bool', field, value: op === 'eq' ? v : !v };
  }
  if (spec.kind === 'number') {
    if (op === 'between') {
      const [a, b] = Array.isArray(c.value) ? c.value.map(number) : [null, null];
      if (a === null || b === null || a === undefined || b === undefined) return null;
      return { t: 'range', field, lo: Math.min(a, b), hi: Math.max(a, b), loIn: true, hiIn: true };
    }
    const v = number(c.value);
    if (v === null) return null;
    switch (op) {
      case 'eq': return { t: 'range', field, lo: v, hi: v, loIn: true, hiIn: true };
      case 'ne': return { t: 'not', field, value: v };
      case 'lt': return { t: 'range', field, lo: -Infinity, hi: v, loIn: false, hiIn: false };
      case 'lte': return { t: 'range', field, lo: -Infinity, hi: v, loIn: false, hiIn: true };
      case 'gt': return { t: 'range', field, lo: v, hi: Infinity, loIn: false, hiIn: false };
      case 'gte': return { t: 'range', field, lo: v, hi: Infinity, loIn: true, hiIn: false };
      default: return null;
    }
  }
  // a set: codes, or the letters A..E, which also have an order (A best)
  if (op === 'in') {
    const values = [...new Set((Array.isArray(c.value) ? c.value : [c.value]).map((v) => code(field, v)).filter((v): v is string => v !== null))];
    return values.length ? { t: 'set', field, values, negate: false } : null;
  }
  const ordered = spec.values === LETTERS;
  if (op === 'between' && ordered) {
    const [a, b] = Array.isArray(c.value) ? c.value.map((v) => LETTERS.indexOf(code(field, v) ?? '')) : [-1, -1];
    if (a === undefined || b === undefined || a < 0 || b < 0) return null;
    return { t: 'set', field, values: LETTERS.slice(Math.min(a, b), Math.max(a, b) + 1), negate: false };
  }
  const v = code(field, c.value);
  if (v === null) return null;
  if (op === 'eq') return { t: 'set', field, values: [v], negate: false };
  if (op === 'ne') return { t: 'set', field, values: [v], negate: true };
  if (!ordered) return null;
  const i = LETTERS.indexOf(v);
  const pick = op === 'lt' ? LETTERS.slice(0, i) : op === 'lte' ? LETTERS.slice(0, i + 1) : op === 'gt' ? LETTERS.slice(i + 1) : op === 'gte' ? LETTERS.slice(i) : null;
  return pick && pick.length ? { t: 'set', field, values: pick, negate: false } : null;
}

/** the conditions that make sense, as the map understood them; the rest is left out */
export function validConditions(list: unknown): Condition[] {
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is Condition => !!c && typeof c === 'object' && testOf(c as Condition) !== null)
    .map((c) => ({ field: c.field, op: c.op, ...(c.value !== undefined ? { value: c.value } : {}) }));
}

function passes(t: Test, p: Props): boolean {
  const v = valueOf(t.field, p);
  switch (t.t) {
    case 'known': return (v !== null) === t.known;
    case 'bool': return v === t.value;
    case 'set': return typeof v === 'string' && t.values.includes(v) !== t.negate;
    case 'not': return typeof v === 'number' && v !== t.value;
    case 'range': return typeof v === 'number' && (t.loIn ? v >= t.lo : v > t.lo) && (t.hiIn ? v <= t.hi : v < t.hi);
  }
}

/** a test per building for the conditions: all of them must hold, or any one ('any'). No conditions: every building. */
export function matcher(conditions: Condition[], match: Match = 'all'): (p: Props) => boolean {
  const tests = conditions.map(testOf).filter((t): t is Test => t !== null);
  if (!tests.length) return () => true;
  return match === 'any' ? (p) => tests.some((t) => passes(t, p)) : (p) => tests.every((t) => passes(t, p));
}

// ---- the same, as a MapLibre expression (the 2D map draws its layers from the tiles with it) -------------------------------
const get = (k: string) => ['get', k];
/** the last 16 characters of a pand id (the pand number), whatever the source calls it */
const PAND = ['let', 'i', ['to-string', ['coalesce', get('building_id'), get('external_id'), get('id')]], ['slice', ['var', 'i'], ['max', 0, ['-', ['length', ['var', 'i']], 16]]]];
/** true for the pand numbers in the list */
export const pandIn = (ids: Iterable<string>): unknown => {
  const list = [...new Set(ids)];
  return list.length ? ['match', PAND, list, true, false] : false;
};

const NUMBER_KEY: Partial<Record<Field, string>> = { construction_year: 'construction_year', sinking_mm_per_year: 'velocity', dry_wood_m: 'drystand', restoration_costs_eur: 'restoration_costs' };
const FOUNDATION_EXPR = ['let', 't', ['to-string', get('foundation_type')], ['case',
  ['==', ['var', 't'], ''], '',
  ['==', ['var', 't'], 'combined'], 'combined',
  ['==', ['var', 't'], 'wood_charger'], 'wood_charger',
  ['==', ['slice', ['var', 't'], 0, 4], 'wood'], 'wood',
  ['in', ['var', 't'], ['literal', ['concrete', 'steel_pile', 'weighted_pile']]], 'concrete',
  ['==', ['slice', ['var', 't'], 0, 7], 'no_pile'], 'shallow',
  'other']];
const letterExpr = (k: string) => ['upcase', ['to-string', get(k)]];
/** the worst of the four risk letters, '' when none is known */
const WORST_EXPR = ['case', ...[...LETTERS].reverse().flatMap((x) => [['any', ...RISKS.map((r) => ['==', letterExpr(RISK_KEY[r]!), x])], x]), ''];

/** a set field's value as an expression: a string, '' when not known */
function setExpr(field: Field): unknown {
  if (field === 'foundation') return FOUNDATION_EXPR;
  if (field === 'risk_worst') return WORST_EXPR;
  if (field === 'recovery_type') return ['to-string', get('recovery_type')];
  return letterExpr(RISK_KEY[field]!);
}

function boolExpr(field: Field, incidents: unknown): unknown {
  if (field === 'recovered') return ['!=', ['to-string', get('recovery_type')], ''];
  if (field === 'researched') return ['!=', ['to-string', get('inquiry_type')], ''];
  if (field === 'monitoring') return ['==', get('monitoring'), true];
  return incidents;   // has_incident: the incident tiles are a source of their own, so by pand number
}

function testExpr(t: Test, incidents: unknown): unknown {
  const spec = FIELDS[t.field];
  if (spec.kind === 'bool') return t.t === 'bool' ? (t.value ? boolExpr(t.field, incidents) : ['!', boolExpr(t.field, incidents)]) : true;
  if (spec.kind === 'set') {
    const v = setExpr(t.field);
    if (t.t === 'known') return t.known ? ['!=', v, ''] : ['==', v, ''];
    if (t.t !== 'set') return false;
    const inList = ['in', v, ['literal', t.values]];
    return t.negate ? ['all', ['!=', v, ''], ['!', inList]] : inList;
  }
  const raw = get(NUMBER_KEY[t.field]!);
  const known = ['==', ['typeof', raw], 'number'];
  if (t.t === 'known') return t.known ? known : ['!', known];
  const v = t.field === 'sinking_mm_per_year' ? ['*', -1, ['to-number', raw]] : ['to-number', raw];
  if (t.t === 'not') return ['all', known, ['!=', v, t.value]];
  if (t.t !== 'range') return false;
  const parts: unknown[] = [known];
  if (t.lo > -Infinity) parts.push([t.loIn ? '>=' : '>', v, t.lo]);
  if (t.hi < Infinity) parts.push([t.hiIn ? '<=' : '<', v, t.hi]);
  return ['all', ...parts];
}

/**
 * The filter as a MapLibre filter on our `buildings` tiles: true for a building that passes. `incidents`: the pand
 * numbers with a melding among the loaded buildings (the melding is not on the building's own tile). Null: no filter.
 */
export function toExpression(conditions: Condition[], match: Match, incidents: Iterable<string>): unknown | null {
  const tests = conditions.map(testOf).filter((t): t is Test => t !== null);
  if (!tests.length) return null;
  const withIncidents = tests.some((t) => t.field === 'has_incident') ? pandIn(incidents) : false;
  const parts = tests.map((t) => testExpr(t, withIncidents));
  return parts.length === 1 ? parts[0] : [match === 'any' ? 'any' : 'all', ...parts];
}

// ---- in words ---------------------------------------------------------------------------------------------------------
const nf = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 2 });
const FOUNDATION_LABEL: Record<string, string> = {
  wood: KIND_LABEL.wood, wood_charger: KIND_LABEL.charger, concrete: KIND_LABEL.concrete, shallow: KIND_LABEL.shallow,
  combined: 'Gecombineerde fundering', other: 'Overige fundering',
};
const RISK_NAME: Partial<Record<Field, string>> = {
  risk_drystand: 'Risico droogstand', risk_bio: 'Risico bacteriële aantasting', risk_dewatering: 'Risico ontwateringsdiepte',
  risk_unclassified: 'Risico op basis van onderzoek', risk_worst: 'Slechtste risico',
};
const BOOL_LABEL: Partial<Record<Field, [string, string]>> = {
  recovered: ['Hersteld', 'Niet hersteld'], researched: ['Onderzocht', 'Niet onderzocht'],
  has_incident: ['Met melding', 'Zonder melding'], monitoring: ['Met monitoring', 'Zonder monitoring'],
};
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const or = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} of ${list[list.length - 1]}`);

/** a set field's value in words */
export function valueLabel(field: Field, v: string): string {
  if (field === 'foundation') return FOUNDATION_LABEL[v] ?? v;
  if (field === 'recovery_type') return L.RECOVERY_TYPE[v] ?? v;
  return v;
}

function numberLabel(field: Field, n: number): string {
  if (field === 'construction_year') return String(Math.round(n));
  if (field === 'restoration_costs_eur') return `€ ${nf.format(n)}`;
  return nf.format(n);
}

/** one condition in a few Dutch words, for a chip: "Houten paal", "Bouwjaar vóór 1930", "Zakt > 2 mm/jaar" */
export function conditionLabel(c: Condition): string {
  const t = testOf(c);
  if (!t) return '';
  const f = t.field;
  if (t.t === 'bool') return BOOL_LABEL[f]![t.value ? 0 : 1];
  if (t.t === 'known') {
    const name = f === 'sinking_mm_per_year' ? 'pandzakking' : f === 'dry_wood_m' ? 'droogstand' : FIELDS[f].name;
    return `${capital(name)} ${t.known ? 'bekend' : 'onbekend'}`;
  }
  if (t.t === 'set') {
    if (f === 'foundation' || f === 'recovery_type') {
      // "houten palen": wood, with or without a concrete charger
      const allWood = f === 'foundation' && t.values.length === 2 && t.values.includes('wood') && t.values.includes('wood_charger');
      const names = allWood ? 'Houten paal (ook met oplanger)' : or(t.values.map((v) => valueLabel(f, v)));
      if (f === 'recovery_type') return t.negate ? `Herstel anders dan ${names.toLowerCase()}` : `Herstel: ${names.toLowerCase()}`;
      return t.negate ? (allWood ? 'Geen houten paal' : `Geen ${names.toLowerCase()}`) : names;
    }
    const name = RISK_NAME[f]!;
    if (t.negate) return `${name} niet ${t.values[0]}`;
    const i = LETTERS.indexOf(t.values[0]), j = LETTERS.indexOf(t.values[t.values.length - 1]);
    const contiguous = t.values.length === j - i + 1 && t.values.every((v, k) => v === LETTERS[i + k]);
    if (t.values.length === 1) return `${name} ${t.values[0]}`;
    if (contiguous && j === LETTERS.length - 1) return `${name} ${t.values[0]} of slechter`;
    if (contiguous && i === 0) return `${name} ${t.values[t.values.length - 1]} of beter`;
    if (contiguous && t.values.length > 2) return `${name} ${t.values[0]} t/m ${t.values[t.values.length - 1]}`;
    return `${name} ${or(t.values)}`;
  }
  const n = (x: number) => numberLabel(f, x);
  if (f === 'construction_year') {
    if (t.t === 'not') return `Bouwjaar niet ${n(t.value)}`;
    if (t.lo === t.hi) return `Bouwjaar ${n(t.lo)}`;
    if (t.lo === -Infinity) return t.hiIn ? `Bouwjaar t/m ${n(t.hi)}` : `Bouwjaar vóór ${n(t.hi)}`;
    if (t.hi === Infinity) return t.loIn ? `Bouwjaar vanaf ${n(t.lo)}` : `Bouwjaar na ${n(t.lo)}`;
    return `Bouwjaar ${n(t.lo)}–${n(t.hi)}`;
  }
  const [name, unit] = f === 'sinking_mm_per_year' ? ['Zakt', ' mm/jaar'] : f === 'dry_wood_m' ? ['Droogstand', ' m'] : ['Herstelkosten', ''];
  if (t.t === 'not') return `${name} ≠ ${n(t.value)}${unit}`;
  if (t.lo === t.hi) return `${name} ${n(t.lo)}${unit}`;
  if (t.lo === -Infinity) return `${name} ${t.hiIn ? '≤' : '<'} ${n(t.hi)}${unit}`;
  if (t.hi === Infinity) return `${name} ${t.loIn ? '≥' : '>'} ${n(t.lo)}${unit}`;
  return `${name} ${n(t.lo)}–${n(t.hi)}${unit}`;
}

// ---- a breakdown (count … group_by) ----------------------------------------------------------------------------------------
/** the classes a field is split into for a breakdown: a name per building's value, in their order */
const BINS: Partial<Record<Field, { names: string[]; of: (v: number) => number }>> = {
  construction_year: {
    names: ['vóór 1900', '1900–1929', '1930–1959', '1960–1979', '1980–1999', '2000 en later'],
    of: (v) => (v < 1900 ? 0 : v < 1930 ? 1 : v < 1960 ? 2 : v < 1980 ? 3 : v < 2000 ? 4 : 5),
  },
  // the classes of the subsidence layer's legend ("Pandzakking"), going down counted positive
  sinking_mm_per_year: {
    names: ['stijgt', '0–0,5 mm/jaar', '0,5–1 mm/jaar', '1–1,5 mm/jaar', '1,5–2 mm/jaar', '2–2,5 mm/jaar', '> 2,5 mm/jaar'],
    of: (v) => (v < 0 ? 0 : v <= 0.5 ? 1 : v <= 1 ? 2 : v <= 1.5 ? 3 : v <= 2 ? 4 : v <= 2.5 ? 5 : 6),
  },
  dry_wood_m: { names: ['geen (≤ 0 m)', '0–0,25 m', '0,25–0,5 m', '> 0,5 m'], of: (v) => (v <= 0 ? 0 : v <= 0.25 ? 1 : v <= 0.5 ? 2 : 3) },
  restoration_costs_eur: {
    names: ['< € 25.000', '€ 25.000–50.000', '€ 50.000–100.000', '€ 100.000–200.000', '≥ € 200.000'],
    of: (v) => (v < 25000 ? 0 : v < 50000 ? 1 : v < 100000 ? 2 : v < 200000 ? 3 : 4),
  },
};

/** the classes of a breakdown by `field`, and per building the index of its class (the last class: not known) */
export function groups(field: Field): { names: string[]; of: (p: Props) => number } {
  const spec = FIELDS[field];
  const unknown = 'onbekend';
  if (spec.kind === 'bool') {
    const [yes, no] = BOOL_LABEL[field]!;
    return { names: [yes, no], of: (p) => (valueOf(field, p) ? 0 : 1) };
  }
  if (spec.kind === 'set') {
    const values = spec.values!;
    const names = [...values.map((v) => (RISK_NAME[field] ? v : valueLabel(field, v))), field === 'recovery_type' ? 'niet hersteld' : unknown];
    return { names, of: (p) => { const v = valueOf(field, p); const i = typeof v === 'string' ? values.indexOf(v) : -1; return i < 0 ? values.length : i; } };
  }
  const bins = BINS[field]!;
  return { names: [...bins.names, unknown], of: (p) => { const v = valueOf(field, p); return typeof v === 'number' ? bins.of(v) : bins.names.length; } };
}
