// "Waarom deze risico-indicatie?": what each risk letter rests on, in a sentence. The source comes from the model's own
// record, sent with the analysis (`explanation`, FunderMapsStudio #87); this only words it, the same words as the
// Studio's Pand page. Nothing is re-derived here, so it cannot disagree with the letter. Always "risico-indicatie".
import { modelVersionOf } from './basis';
import type { Row } from './fields';

export type RiskKey = 'drystandRisk' | 'dewateringDepthRisk' | 'bioInfectionRisk' | 'unclassifiedRisk';

/** what the model's own estimate reads for a risk: the inputs, never a threshold (the rules live in the model) */
const MODEL_INPUTS: Partial<Record<RiskKey, string>> = {
  drystandRisk: 'het funderingstype, de grondwaterstand en de zakking van het bouwblok',
  dewateringDepthRisk: 'het funderingstype, de grondwaterstand en de zakking van het bouwblok',
  bioInfectionRisk: 'het funderingstype, de paallengte en de zakking',
};
/** model-2027.1 takes the bacterial letter of wood from the chance of pine piles and the age, no longer from the pile length */
const inputsOf = (key: RiskKey, version: string | null) => (key === 'bioInfectionRisk' && version === '2027.1' ? 'het funderingstype, de kans op grenen palen, de leeftijd en de zakking' : MODEL_INPUTS[key]);

/**
 * Two sources only model-2027.1 records: `research_bound`, a letter expired research on the building moved (a
 * calculated letter between its bounds, or the floor it puts on the letter on the basis of research), and
 * `skew_signal`, a calculated letter a skew measured on the building raised.
 */
function sourceLine(key: RiskKey, source: string | null, version: string | null): string {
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

/** null when the analysis carries no explanation (an API before it, or a model that recorded no sources) */
export function explanationOf(analysis: Row | null): Explanation | null {
  const e = analysis?.explanation as { quickscanGate?: string | null; leading?: { id?: unknown } | null; risks?: { key?: string; source?: string | null }[] } | null | undefined;
  if (!e || !Array.isArray(e.risks)) return null;
  const leading = typeof e.leading?.id === 'number' && Number.isSafeInteger(e.leading.id) ? e.leading.id : null;
  const why: Explanation['why'] = {};
  const behind: Explanation['behind'] = {};
  for (const r of e.risks) {
    if (r.key === 'drystandRisk' || r.key === 'dewateringDepthRisk' || r.key === 'bioInfectionRisk' || r.key === 'unclassifiedRisk') {
      why[r.key] = sourceLine(r.key, r.source ?? null, modelVersionOf(analysis));
      if ((r.source === 'research' || r.source === 'research_bound') && leading !== null) behind[r.key] = { kind: 'inquiry', id: leading };
      else if (r.source === 'herstel') behind[r.key] = { kind: 'recovery' };
    }
  }
  return { gate: e.quickscanGate ? GATE_LINE[e.quickscanGate] ?? null : null, why, behind };
}
