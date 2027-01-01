// "Waarom dit label?" (FunderMapsStudio #432): which risk decides the highest letter, what it was calculated from, and
// which of those is the least reliable. The API sends all of it with the analysis (`explanation.basis`, its lib/risk-basis.ts):
// the letters, the sources and the reliabilities are the model's own. This only words them. It never says that evidence
// makes a letter better, only what would change it; and it names a report only when the API did (one this user may read).
import type { RiskKey } from './explanation';
import { date, enumLabel, raw, show, type Row } from './fields';
import { byHand } from './summary';

interface Input { key: string; value: number | string | null; source: string | null; report: { type: string; date: string | null } | null; reliability: string | null }
interface Basis {
  modelVersion: string | null; calculatedAt: string | null; letter: string; deciding: RiskKey[]; weakest: string | null;
  risks: { key: RiskKey; letter: string; source: string | null; inputs: Input[] }[];
}
export interface InputRow { key: string; label: string; value: string; from: string; reliability: string | null; weakest: boolean }
export interface WhyLabel {
  letter: string;
  /** the letter in words, as everywhere in the panel: "D (Hoog risico)" */
  name: string;
  /** which risk decides, and the least reliable input */
  sentences: string[];
  /** what would have to be different for another letter */
  other: string | null;
  /** "Model 2026.3, berekend op 22-12-2026"; null when it is not known */
  model: string | null;
  inputs: Partial<Record<RiskKey, InputRow[]>>;
}

const RISK: Record<RiskKey, string> = { drystandRisk: 'droogstand', dewateringDepthRisk: 'de ontwateringsdiepte', bioInfectionRisk: 'bacteriële aantasting', unclassifiedRisk: 'onderzoek of herstel' };
const LABEL: Record<string, string> = {
  foundationType: 'Funderingstype', groundwater: 'Grondwater', woodLevel: 'Bovenkant hout', footing: 'Onderkant fundering', pileLength: 'Paallengte',
  pineShare: 'Kans op grenen palen', constructionYear: 'Bouwjaar', subsidence: 'Zakking', verdict: 'Uitkomst van onderzoek', expiredResearch: 'Verlopen onderzoek',
  skew: 'Scheefstand', repair: 'Funderingsherstel', block: 'Bouwblok',
};
/** where a value comes from, when no report is named */
const FROM: Record<string, string> = {
  report: 'Vastgesteld aan dit pand', block: 'Onderzoek in het bouwblok', model: 'Door het model bepaald', map: 'Door het model bepaald, uit een landelijke kaart',
  assumption: 'Door het model bepaald, met een aanname', report_or_map: 'Uit een rapport over dit pand of de landelijke kaart', report_or_assumption: 'Uit een rapport over dit pand of een aanname',
  satellite: 'Satellietmeting', soil_map: 'Door het model bepaald, uit de diepte van de zandlaag', municipality: 'Door het model bepaald, uit onderzoek in de gemeente', bag: 'BAG', repair: 'Vastgelegd bij dit pand',
};
const WEAKEST: Record<string, string> = {
  pileLength: 'Het zwakste gegeven is de paallengte: die is afgeleid van de ondergrond, niet gemeten.',
  pineShare: 'Het zwakste gegeven is de houtsoort: die is afgeleid van onderzoek in de gemeente.',
  constructionYear: 'Er is alleen een bouwjaar: verder is er te weinig bekend om te rekenen.',
  block: 'Dit pand zelf bepaalt deze letter niet: hij komt van onderzoek of herstel in hetzelfde bouwblok.',
};
const TYPE_WEAKEST = (reliability: string | null) => reliability === 'indicative'
  ? 'Het zwakste gegeven is het funderingstype: dat is geschat, niet vastgesteld.'
  : 'Het zwakste gegeven is het funderingstype: dat is afgeleid van onderzochte panden in de buurt.';
/** The model of 2026 always reads the map; a later one also a level from a report, and the API says which, or that it does not know. */
const WATER_WEAKEST = (source: string | null | undefined) => source === 'map'
  ? 'Het zwakste gegeven is het grondwater: dat komt van een landelijke kaart en is niet bij dit pand gemeten.'
  : source === 'report'
    ? 'Het funderingstype en het grondwater komen uit een rapport over dit pand. Toch blijft de risico-indicatie een schatting.'
    : 'Het zwakste gegeven is het grondwater: dat komt van een landelijke kaart of uit een rapport over dit pand. Welke van de twee is hier niet bekend.';
const CALCULATED = ['model', 'research_bound', 'skew_signal'];
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} en ${items[items.length - 1]}`);

/** the version of the model behind the analysis, "2026.3"; null when the API does not say */
export const modelVersionOf = (analysis: Row | null): string | null => (analysis?.explanation as { basis?: Basis | null } | null | undefined)?.basis?.modelVersion ?? null;

/** An estimate of the model shows no value, only that the model made it and that it is indicative (Don, 2026-12-22). A build year from BAG is no estimate. */
function valueOf(i: Input): string {
  if (i.reliability === 'indicative' && i.key !== 'constructionYear') return '';
  if (i.key === 'foundationType') return show('analysis', 'foundationType', i.value);
  if (i.key === 'subsidence') return i.value === null ? 'Niet gemeten' : show('analysis', 'velocity', i.value);
  if (i.key === 'footing') return i.value === null ? '' : 'Op maaiveldniveau';
  if (i.key === 'groundwater') return i.value === null ? '' : show('analysis', 'groundWaterLevel', i.value);
  if (i.key === 'woodLevel') return i.value === null ? '' : show('analysis', 'groundWaterLevel', i.value);
  return i.value === null ? '' : String(i.value);
}
function fromOf(i: Input): string {
  if (i.report) return [enumLabel('InquiryType', i.report.type), i.report.date && !/^(1900|1970)-01-01|^1969-12-31/.test(i.report.date) ? date(i.report.date) : null].filter(Boolean).join(', ');
  return i.source ? FROM[i.source] ?? '' : i.key === 'subsidence' ? 'Geen satellietmeting voor dit pand' : '';
}

function otherLetter(b: Basis, analysis: Row): string | null {
  const from = (...sources: string[]) => b.risks.find((r) => b.deciding.includes(r.key) && sources.includes(r.source ?? ''));
  if (from('override')) return 'Een nieuwe berekening van het model verandert deze letter niet. Dat kan alleen FunderMaps doen, bijvoorbeeld na nieuw onderzoek.';
  if (from('herstel')) return 'Nieuw onderzoek kan deze letter veranderen.';
  if (from('research', 'quickscan')) return 'Nieuw onderzoek of funderingsherstel kan deze letter veranderen, en ook het verlopen van dit onderzoek.';
  const c = from(...CALCULATED);
  if (c && c.key !== 'unclassifiedRisk') {
    // the inputs are not known for this model: then nothing is said about them
    if (!c.inputs.length) return null;
    const turn = c.inputs.filter((i) => ['groundwater', 'pileLength', 'pineShare'].includes(i.key)).map((i) => ({ groundwater: 'een andere grondwaterstand', pileLength: 'een andere paallengte', pineShare: 'een andere houtsoort' })[i.key]!);
    // only the type counts: a safe one
    if (!turn.length) return raw(analysis, 'foundationTypeReliability') === 'established'
      ? 'Bij dit funderingstype tellen grondwater en zakking niet mee. Alleen nieuw onderzoek dat iets anders vaststelt, verandert deze letter.'
      : 'Bij dit funderingstype tellen grondwater en zakking niet mee. Blijkt de fundering van een ander type, dan geldt een andere berekening en kan de letter hoger worden.';
    return `Een ander funderingstype, ${list([...turn, raw(analysis, 'velocity') == null ? 'een gemeten zakking' : 'een andere zakking'])} kan de letter hoger of lager maken. Onderzoek aan dit pand gaat voor op de berekening.`;
  }
  if (from('cluster', 'build_year', 'research_bound')) return 'Onderzoek aan dit pand zelf gaat voor op deze letter. Hij kan dan hoger of lager worden.';
  return null;
}

/** null when the API sends no basis (an older API, or no letters) */
export function whyLabel(analysis: Row | null): WhyLabel | null {
  const b = (analysis?.explanation as { basis?: Basis | null } | null | undefined)?.basis;
  if (!analysis || !b || !Array.isArray(b.risks) || !/^[a-e]$/.test(b.letter)) return null;
  // a letter this panel does not show beside it is never explained: the two would speak of different things
  if (!b.risks.every((r) => raw(analysis, r.key) === r.letter)) return null;
  const name = enumLabel('FoundationRisk', b.letter);
  // the letter on the basis of research is a letter beside the three risks: named only when it decides alone
  const risks = b.deciding.filter((k) => k !== 'unclassifiedRisk');
  const named = risks.length ? risks : b.deciding;
  const all = b.deciding.length === b.risks.length;
  const inputs: WhyLabel['inputs'] = {};
  for (const r of b.risks) {
    if (r.inputs.length) inputs[r.key] = r.inputs.map((i) => ({
      key: i.key, label: LABEL[i.key] ?? i.key, value: valueOf(i), from: fromOf(i), reliability: i.reliability ? enumLabel('Reliability', i.reliability) : null,
      weakest: i.key === b.weakest && b.deciding.includes(r.key),
    }));
  }
  const reliability = (raw(analysis, 'foundationTypeReliability') as string | null) ?? null;
  const water = b.risks.find((r) => b.deciding.includes(r.key) && r.inputs.some((i) => i.key === 'groundwater'))?.inputs.find((i) => i.key === 'groundwater');
  const weakest = !b.weakest ? null : b.weakest === 'foundationType' ? TYPE_WEAKEST(reliability) : b.weakest === 'groundwater' ? WATER_WEAKEST(water?.source) : WEAKEST[b.weakest] ?? null;
  // set by hand in place of the model's letter: said here, and the model is not named as its maker
  const byUs = b.risks.filter((r) => r.source === 'override').map((r) => r.key);
  const decides = b.deciding.filter((k) => byUs.includes(k));
  const words = byHand(analysis)?.words ?? 'met de hand vastgesteld door FunderMaps';
  const hand = !decides.length ? null : decides.length === b.deciding.length ? `Deze letter is ${words} en komt niet uit het model.` : `Voor ${list(decides.map((k) => RISK[k]))} is de letter ${words}.`;
  const calculatedAt = b.calculatedAt ? date(b.calculatedAt) : null;
  return {
    letter: b.letter, name,
    sentences: [
      `De ${all ? '' : 'hoogste '}risico-indicatie is ${name.replace(/\((.)/, (_, c: string) => `(${c.toLowerCase()}`)}, ${b.letter === 'a' ? 'voor' : 'door'} ${list(named.map((k) => RISK[k]))}.`,
      ...(hand ? [hand] : []),
      ...(weakest ? [weakest] : []),
    ],
    other: otherLetter(b, analysis),
    model: b.modelVersion && byUs.length < b.risks.length ? `Model ${b.modelVersion}${calculatedAt ? `, berekend op ${calculatedAt}` : ''}` : null,
    inputs,
  };
}
