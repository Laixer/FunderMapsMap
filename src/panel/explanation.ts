// "Waarom deze risico-indicatie?": what each risk letter rests on, in a sentence. The source comes from the model's own
// record, sent with the analysis (`explanation`, FunderMapsStudio #87); this only words it, the same words as the
// Studio's Pand page. Nothing is re-derived here, so it cannot disagree with the letter. Always "risico-indicatie".
import { modelVersionOf } from './basis';
import type { Row } from './fields';
import { byHand, type ByHand } from './summary';

export type RiskKey = 'drystandRisk' | 'dewateringDepthRisk' | 'bioInfectionRisk' | 'unclassifiedRisk';

/** what the model's own estimate reads for a risk: the inputs, never a threshold (the rules live in the model) */
const MODEL_INPUTS: Partial<Record<RiskKey, string>> = {
  drystandRisk: 'het funderingstype, de grondwaterstand en de zakking van het bouwblok',
  dewateringDepthRisk: 'het funderingstype, de grondwaterstand en de zakking van het bouwblok',
  bioInfectionRisk: 'het funderingstype, de paallengte en de zakking',
};
/** model-2027.1 takes the bacterial letter of wood from the chance of pine piles and the age, no longer from the pile length */
const inputsOf = (key: RiskKey, version: string | null) => (key === 'bioInfectionRisk' && version === '2027.1' ? 'het funderingstype, de kans op grenen palen, de leeftijd en de zakking' : MODEL_INPUTS[key]);

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Two sources only model-2027.1 records: `research_bound`, a letter expired research on the building moved (a
 * calculated letter between its bounds, or the floor it puts on the letter on the basis of research), and
 * `skew_signal`, a calculated letter a skew measured on the building raised.
 */
function sourceLine(key: RiskKey, source: string | null, version: string | null, hand: ByHand | null): string {
  const inputs = inputsOf(key, version);
  switch (source) {
    case 'research_bound':
      return inputs
        ? `Geschat door het model uit ${inputs}, begrensd door verlopen onderzoek aan dit pand.`
        : 'Een ondergrens uit verlopen onderzoek aan dit pand.';
    case 'skew_signal':
      return inputs
        ? `Geschat door het model uit ${inputs}, verhoogd door de gemeten scheefstand van dit pand.`
        : 'Verhoogd door de gemeten scheefstand van dit pand.';
    // in place of the model's own letter, whatever that says
    case 'override': return `${upper(hand?.words ?? 'met de hand vastgesteld door FunderMaps')}.`;
    case 'quickscan': return 'Overgenomen uit het Verkennend Funderingsonderzoek van dit pand.';
    case 'research': return 'Uit onderzoek aan dit pand zelf.';
    case 'herstel': return 'Dit pand heeft funderingsherstel.';
    case 'cluster': return 'Uit onderzoek of herstel in hetzelfde bouwblok.';
    case 'model': return `Geschat door het model uit ${inputs ?? 'de gegevens van het pand'}.`;
    case 'build_year': return 'Geen andere gegevens: afgeleid van het bouwjaar.';
    case null: return 'Niet van toepassing op dit pand.';
    default: return 'De herkomst is niet vastgelegd.';
  }
}

/** `qs_replaced` and `herstel` only model-2027.1 records: a newer foundation research replaced the VFO, or herstel goes first */
const GATE_LINE: Record<string, string> = {
  qs_valid: 'Er is een geldig Verkennend Funderingsonderzoek: dat gaat voor op de schatting van het model.',
  qs_expired: 'Het Verkennend Funderingsonderzoek van dit pand is verlopen en telt niet meer mee.',
  fo_leading: 'Een recent funderingsonderzoek gaat voor op het Verkennend Funderingsonderzoek.',
  qs_replaced: 'Een nieuwer funderingsonderzoek vervangt het Verkennend Funderingsonderzoek van dit pand.',
  herstel: 'Dit pand heeft funderingsherstel: dat gaat voor op het Verkennend Funderingsonderzoek.',
};

/** the record of the building a letter rests on: the report the model read it from, or the building's herstel */
export type Behind = { kind: 'inquiry'; id: number } | { kind: 'recovery' };

export interface Explanation {
  /** a QuickScan or a recent foundation report took the lead; null when neither plays */
  gate: string | null;
  /** per risk, the sentence */
  why: Partial<Record<RiskKey, string>>;
  /**
   * per risk, the record behind the letter, where the model names one (FunderMapsStudio #168): the report it took as
   * leading for a letter read from the building's own report or bounded by it (model-2027.1 then names the report or
   * VFO that bounds), the herstel for a letter that rests on herstel. None
   * for a QuickScan (the model does not record which one), the bouwblok, the model's estimate or the build year.
   */
  behind: Partial<Record<RiskKey, Behind>>;
}

const COLUMN: Record<RiskKey, string> = { drystandRisk: 'drystand_risk', dewateringDepthRisk: 'dewatering_depth_risk', bioInfectionRisk: 'bio_infection_risk', unclassifiedRisk: 'unclassified_risk' };
/** the values beside the letters that can be set by hand, as the sentence names them */
const VALUES: [string, string][] = [
  ['foundation_type', 'het funderingstype'], ['construction_year', 'het bouwjaar'], ['ground_water_level', 'de grondwaterstand'], ['ground_level', 'het maaiveldniveau'],
  ['drystand', 'de droogstand in meters'], ['dewatering_depth', 'de ontwateringsdiepte in meters'],
];
/** the sentence for the values of a view that were set by hand; null when none was */
export function handLine(analysis: Row | null, ...columns: string[]): string | null {
  const hand = byHand(analysis);
  if (!hand) return null;
  const set = (c: string) => columns.includes(c) && hand.fields.includes(c);
  const names = VALUES.flatMap(([c, name]) => (set(c) ? [name] : []));
  const values = names.length ? `${upper(names.length > 1 ? `${names.slice(0, -1).join(', ')} en ${names.at(-1)}` : names[0]!)} ${names.length > 1 ? 'zijn' : 'is'} ${hand.words}.` : '';
  // the repair on record is served empty: it does not count
  const repair = set('recovery_type') && !analysis?.recovery_type ? `Vastgelegd herstel telt voor dit pand niet mee: dat is ${hand.words}.` : '';
  return [values, repair].filter(Boolean).join(' ') || null;
}

/** null when the analysis carries no explanation (an API before it, or a model that recorded no sources) */
export function explanationOf(analysis: Row | null): Explanation | null {
  const e = analysis?.explanation as { quickscanGate?: string | null; leading?: { id?: unknown } | null; risks?: { key?: string; source?: string | null }[] } | null | undefined;
  if (!e || !Array.isArray(e.risks)) return null;
  const leading = typeof e.leading?.id === 'number' && Number.isSafeInteger(e.leading.id) ? e.leading.id : null;
  const hand = byHand(analysis);
  const why: Explanation['why'] = {};
  const behind: Explanation['behind'] = {};
  for (const r of e.risks) {
    if (r.key === 'drystandRisk' || r.key === 'dewateringDepthRisk' || r.key === 'bioInfectionRisk' || r.key === 'unclassifiedRisk') {
      // "does not apply" can be set by hand too; the API records no source for a risk without a letter
      why[r.key] = r.source == null && hand?.fields.includes(COLUMN[r.key]) ? `Niet van toepassing op dit pand: ${hand.words}.` : sourceLine(r.key, r.source ?? null, modelVersionOf(analysis), hand);
      if ((r.source === 'research' || r.source === 'research_bound') && leading !== null) behind[r.key] = { kind: 'inquiry', id: leading };
      else if (r.source === 'herstel') behind[r.key] = { kind: 'recovery' };
    }
  }
  // letters that are all set by hand: nothing "goes before" anything, so no line about a VFO above them
  const letters = e.risks.filter((r) => r.source);
  const allByHand = letters.length > 0 && letters.every((r) => r.source === 'override');
  return { gate: e.quickscanGate && !allByHand ? GATE_LINE[e.quickscanGate] ?? null : null, why, behind };
}
