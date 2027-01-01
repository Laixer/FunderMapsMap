// "In het kort", the short summary in the building panel, under the key facts: three to four fixed sentences in plain Dutch. No model writes it
// and nothing is re-derived: every sentence words a value the API sent with this building, so it cannot disagree with the
// tiles or with "Waarom deze risico-indicatie?" (explanation.ts). What is not known, or could not be loaded, is said
// plainly or left out.
//
// How sure the foundation type is, by the reliability the model recorded, and nothing else:
//   established            "staat op …"                 "Dat is vastgesteld (met <the report>)."
//   cluster, supercluster  "staat waarschijnlijk op …"  "Dat is afgeleid van onderzochte panden in de buurt."
//   indicative             "staat vermoedelijk op …"    "Dat is geschat …"
//   any of these, set by hand   the same first words   "Dat is met de hand vastgesteld …" or "een inschatting …"
//   anything else, or none "staat volgens het model op …", without a sentence on what it rests on
//
// The API leaves out a report the user may not see, without saying so. So this never says that a building has not been
// researched, only what is in this map for this user; and a source "research on this building" is named only next to a
// report the user can open. Where the analysis itself rests on a record that is not in the user's list, the summary says
// nothing about research on it: it neither tells that there is some nor denies it. Herstel the panel shows without a
// record in the list is "Dit pand is hersteld", no more. The text never denies what stands beside it (`tile`, `layer`).
//
// The PDF report prints the same text from a copy of this file (FunderMapsStudio api/src/lib/report-pdf/map-summary/).
// After a change here, or of an enum label it uses (labels.json): run api/scripts/map-summary.ts there, which copies it.
import type { OwnAssessment } from '@/api/assessment';
import type { RiskKey } from './explanation';
import { enumLabel, raw, type Row } from './fields';

export interface SummaryInput {
  analysis: Row | null;
  inquiries: Row[]; inquirySamples: Row[]; recoveries: Row[]; recoverySamples: Row[];
  /** the reports could not be loaded: an empty list then says nothing */
  reportsFailed: boolean;
  assessments: OwnAssessment[];
  /** what the map shows of the building beside this text: its own values, and the layer whose class it is shown in */
  tile?: Row; layer?: string | null;
}

/**
 * What FunderMaps set by hand for this building, in place of the model's value (`explanation.override`); null when there is
 * nothing, or when the API does not send it. Here, not in explanation.ts, because the PDF report takes this file alone.
 */
export interface ByHand { /** the columns set by hand, by their name in the analysis */ fields: string[]; /** "met de hand vastgesteld door FunderMaps op 22-12-2026" */ words: string; /** "op 22-12-2026", or '' */ on: string; /** only when the API sends one */ reason: string | null }
export function byHand(analysis: Row | null): ByHand | null {
  const o = (analysis?.explanation as { override?: { fields?: unknown; date?: unknown; reason?: unknown } | null } | null | undefined)?.override;
  const fields = Array.isArray(o?.fields) ? o.fields.filter((f): f is string => typeof f === 'string') : [];
  if (!fields.length) return null;
  const d = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(o?.date ?? ''));
  const on = d ? `op ${Number(d[3])}-${Number(d[2])}-${d[1]}` : '';
  return { fields, on, words: ['met de hand vastgesteld door FunderMaps', on].filter(Boolean).join(' '), reason: typeof o?.reason === 'string' && o.reason.trim() ? o.reason.trim() : null };
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "a", "a en b", "a, b en c" */
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} en ${items[items.length - 1]}`);
const unique = <T>(items: T[]) => [...new Set(items)];

/** the dates old records carry for "not known" */
const NO_DATE = /^(1900-01-01|1969-12-31|1970-01-01)/;
/** the years a date can be right for: `from` … `to`; one outside them is a typing error in an old record */
type Span = { from: number; to: number };
/** the year of a date as the API sends it; null for none, or one that cannot be right */
function yearOf(v: unknown, { from, to }: Span): number | null {
  const y = Number(/^(\d{4})/.exec(String(v ?? ''))?.[1]);
  return y >= from && y <= to && !NO_DATE.test(String(v)) ? y : null;
}

// ---- 1, 2: the building, its foundation, and what that rests on ----
/** the verb and the words after it; how sure it is comes between them */
const TYPE: Record<string, [string, string]> = {
  wood: ['staat', 'op houten palen'],
  wood_amsterdam: ['staat', 'op houten palen (Amsterdamse fundering)'],
  wood_amsterdam_arch: ['staat', 'op houten palen (Amsterdamse fundering met spaarboog)'],
  wood_rotterdam: ['staat', 'op houten palen (Rotterdamse fundering)'],
  wood_rotterdam_arch: ['staat', 'op houten palen (Rotterdamse fundering met spaarboog)'],
  wood_rotterdam_amsterdam: ['staat', 'op houten palen (Rotterdamse of Amsterdamse fundering)'],
  wood_charger: ['staat', 'op houten palen met betonoplangers'],
  concrete: ['staat', 'op betonpalen'],
  weighted_pile: ['staat', 'op verzwaarde puntpalen'],
  steel_pile: ['staat', 'op stalen buispalen'],
  combined: ['heeft', 'een gecombineerde fundering'],
  no_pile: ['heeft', 'een ondiepe fundering'],
  no_pile_masonry: ['heeft', 'een ondiepe, gemetselde fundering'],
  no_pile_strips: ['heeft', 'een ondiepe fundering op stroken'],
  no_pile_concrete_floor: ['heeft', 'een ondiepe fundering met een betonvloer'],
  no_pile_bearing_floor: ['heeft', 'een ondiepe plaatfundering'],
  no_pile_slit: ['heeft', 'een ondiepe fundering op slieten'],
  other: ['valt', 'onder het funderingstype ‘overig’'],
};
const SURE: Record<string, string> = { established: '', cluster: 'waarschijnlijk', supercluster: 'waarschijnlijk', indicative: 'vermoedelijk' };

const VFO = enumLabel('InquiryType', 'quickscan');
const isVfo = (r: Row) => r.type === 'quickscan' || r.type === 'facade_scan';
/** "een funderingsonderzoek uit 2019" */
function reportName(r: Row, span: Span): string {
  const type = raw(r, 'type');
  const name = !type || type === 'unknown' ? 'rapport' : isVfo(r) ? VFO : type === 'monitoring' ? 'monitoringsrapport' : lower(enumLabel('InquiryType', type));
  const year = yearOf(r.document_date, span);
  return `een ${name}${year ? ` uit ${year}` : ''}`;
}

/** the report the model took as leading; null when it names none */
function leadingId(analysis: Row | null): number | null {
  const id = (analysis?.explanation as { leading?: { id?: unknown } | null } | null | undefined)?.leading?.id;
  return id === null || id === undefined ? null : Number(id);
}

/** the report the type was read from: the leading one, when the user sees it and it says this type */
function typeReport(i: SummaryInput): Row | null {
  // a type set by hand was not read from a report
  if (byHand(i.analysis)?.fields.includes('foundation_type') || raw(i.analysis, 'foundationTypeReliability') !== 'established' || !raw(i.analysis, 'foundationType')) return null;
  const id = leadingId(i.analysis);
  const report = i.inquiries.find((r) => Number(r.id) === id);
  return report && i.inquirySamples.some((s) => Number(s.inquiry_id) === id && s.foundation_type === raw(i.analysis, 'foundationType')) ? report : null;
}

function foundation(i: SummaryInput, span: Span, named: Row | null, expired: boolean): string[] {
  const built = Number(raw(i.analysis, 'constructionYear'));
  // 1005 and before is how the BAG writes "not known"; a year still to come is a building under construction
  const year = Number.isInteger(built) && built > 1005 ? built : null;
  const pand = !year ? 'dit pand' : year > span.to ? `dit pand met bouwjaar ${year}` : `dit pand uit ${year}`;
  const type = raw(i.analysis, 'foundationType');
  if (!type) return [`Van ${pand} is het funderingstype niet bekend.`];
  const [verb, words] = TYPE[String(type)] ?? ['heeft', `het funderingstype ‘${lower(enumLabel('FoundationType', type))}’`];
  const reliability = String(raw(i.analysis, 'foundationTypeReliability') ?? '');
  const sure = SURE[reliability] ?? 'volgens het model';
  const first = [upper(pand), verb, sure, words].filter(Boolean).join(' ') + '.';
  const hand = byHand(i.analysis);
  if (hand?.fields.includes('foundation_type')) return [first, reliability === 'established' ? `Dat is ${hand.words}.` : `Dat is een inschatting die FunderMaps${hand.on && ` ${hand.on}`} met de hand heeft vastgelegd.`];
  if (reliability === 'established') {
    if (!named) return [first, 'Dat is vastgesteld.'];
    return [first, `Dat is vastgesteld met ${reportName(named, span)}${expired && isVfo(named) ? ', dat verlopen is en voor het risico niet meer meetelt' : ''}.`];
  }
  if (reliability === 'cluster' || reliability === 'supercluster') return [first, 'Dat is afgeleid van onderzochte panden in de buurt.'];
  if (reliability === 'indicative') return [first, year ? 'Dat is geschat uit onder meer het bouwjaar en de ondergrond.' : 'Dat is een schatting van het model.'];
  return [first];
}

// ---- what the panel shows of the building's own records, also where the user's lists are empty ----
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
type Explained = { leading?: unknown; quickscanGate?: string | null; risks?: { source?: string | null }[] } | null | undefined;
const sourcesOf = (a: Row | null) => { const r = (a?.explanation as Explained)?.risks; return Array.isArray(r) ? r.map((x) => x.source ?? null) : []; };

/** the building has herstel, by its analysis or its own value on the map */
function recovered(i: SummaryInput): boolean {
  return !!text(raw(i.analysis, 'recoveryType')) || !!text(i.tile?.recovery_type) || sourcesOf(i.analysis).includes('herstel')
    || (i.analysis?.explanation as Explained)?.quickscanGate === 'herstel';
}
/** something beside this text speaks of herstel: never "geen herstel" then. More than the above: the class of an earlier month (Tijdlijn), a damage cause */
const showsRecovery = (i: SummaryInput) => recovered(i) || i.layer === 'foundation-recovery'
  || [i.analysis?.damage_cause, i.tile?.damage_cause].includes('partial_foundation_recovery');

/** the layers that show a building because of a report on it */
const RESEARCH_LAYERS = ['foundation-type-established', 'inquiry-type', 'monitoring', 'contractor', 'facade-risk-established', 'facade-risk', 'facade-type', 'skewed-parallel', 'skewed-perpendicular'];
const RESEARCH_VALUES = ['inquiry_type', 'contractor', 'facade_scan_risk', 'facade_type', 'skewed_parallel_facade', 'skewed_perpendicular_facade'];
/** something beside this text speaks of research on the building itself: never "geen onderzoek" then */
function showsResearch(i: SummaryInput): boolean {
  const e = i.analysis?.explanation as Explained;
  return raw(i.analysis, 'foundationTypeReliability') === 'established' || !!text(i.analysis?.inquiry_type) || !!e?.leading || !!e?.quickscanGate
    || sourcesOf(i.analysis).some((s) => s === 'research' || s === 'quickscan' || s === 'research_bound')
    || i.tile?.foundation_type_reliability === 'established' || i.tile?.monitoring === true || RESEARCH_VALUES.some((f) => !!text(i.tile?.[f])) || RESEARCH_LAYERS.includes(i.layer ?? '');
}

// ---- herstel ----
/** what the records of the herstel say, as a clause: "er is funderingsherstel uitgevoerd in 2019"; null without one */
function repair(i: SummaryInput, span: Span): { clause: string; more?: string } | null {
  // known, but no record of it in the user's list: only what the panel shows anyway
  if (!i.recoveries.length) return recovered(i) ? { clause: 'dit pand is hersteld' } : null;
  const of = (status: string) => i.recoverySamples.filter((s) => s.status === status);
  const done = of('executed');
  const next = of('planned').length ? 'gepland' : of('requested').length ? 'aangevraagd' : null;
  if (done.length) {
    const facades = done.map((s) => (Array.isArray(s.facade) ? s.facade.map(String) : []));
    const at = ['front', 'rear', 'sidewall_left', 'sidewall_right'].filter((f) => facades.flat().includes(f));
    // a part of the building only when every record names its facades, and together they are not all four
    const part = facades.every((f) => f.length) && at.length > 0 && at.length < 4 ? ` aan de ${list(at.map((f) => lower(enumLabel('Facade', f))))}` : '';
    const years = done.map((s) => yearOf(s.recovery_date, { from: Math.max(span.from, 1950), to: span.to })).filter((y) => y !== null);
    const how = `uitgevoerd${part}${years.length ? ` in ${Math.max(...years)}` : ''}`;
    return { clause: next ? `het funderingsherstel is deels ${how} en deels ${next}` : `er is funderingsherstel ${how}` };
  }
  if (next && i.recoverySamples.every((s) => s.status)) return { clause: `er is funderingsherstel ${next}` };
  return { clause: 'er is funderingsherstel vastgelegd', more: 'Of dat is uitgevoerd, staat er niet bij.' };
}

// ---- 3: the highest risk indication and what it rests on ----
const RISK: [RiskKey, string][] = [['drystandRisk', 'droogstand'], ['dewateringDepthRisk', 'ontwateringsdiepte'], ['bioInfectionRisk', 'bacteriële aantasting'], ['unclassifiedRisk', '']];

/** what the model reads for an estimate, as "Waarom deze risico-indicatie?" names it (explanation.ts), in fewer words */
const INPUTS: [string, RiskKey[]][] = [
  ['fundering', ['drystandRisk', 'dewateringDepthRisk', 'bioInfectionRisk']],
  ['grondwater', ['drystandRisk', 'dewateringDepthRisk']],
  ['paallengte', ['bioInfectionRisk']],
  ['houtsoort', ['bioInfectionRisk']],
  ['leeftijd', ['bioInfectionRisk']],
  ['zakking', ['drystandRisk', 'dewateringDepthRisk', 'bioInfectionRisk']],
];

/** what letters with this source rest on, after the letter; '' when there is nothing to say to this user */
function restsOn(source: string | null, keys: RiskKey[], i: SummaryInput, short: boolean): string {
  // model-2027.1 reads the wood species and the age for bacterial decay, the models before it the pile length
  const left = (i.analysis?.explanation as { basis?: { modelVersion?: unknown } | null } | null | undefined)?.basis?.modelVersion === '2027.1' ? ['paallengte'] : ['houtsoort', 'leeftijd'];
  const inputs = INPUTS.filter(([input, of]) => !left.includes(input) && keys.some((k) => of.includes(k))).map(([input]) => input);
  const model = `geschat ${short || !inputs.length ? 'door het model' : `uit ${list(inputs)}`}`;
  const lead = leadingId(i.analysis);
  const own = lead === null ? i.inquiries.length > 0 : i.inquiries.some((r) => Number(r.id) === lead);
  switch (source) {
    case 'override': return byHand(i.analysis)?.words ?? 'met de hand vastgesteld door FunderMaps';
    case 'quickscan': return i.inquiries.some(isVfo) ? `overgenomen uit het ${VFO}` : '';
    case 'research': return own ? 'uit onderzoek aan dit pand zelf' : '';
    case 'cluster': return 'uit onderzoek of herstel in hetzelfde bouwblok';
    case 'model': return model;
    case 'build_year': return 'alleen afgeleid van het bouwjaar';
    case 'research_bound': return !inputs.length ? (own ? 'een ondergrens uit verlopen onderzoek aan dit pand' : '') : `${model}${own ? ' en begrensd door verlopen onderzoek aan dit pand' : ''}`;
    case 'skew_signal': return inputs.length ? `${model} en verhoogd door de gemeten scheefstand van dit pand` : 'verhoogd door de gemeten scheefstand van dit pand';
    default: return '';
  }
}

function risk(i: SummaryInput, herstel: string | undefined): { line: string; herstel: boolean } {
  const sources = (i.analysis?.explanation as { risks?: { key?: string; source?: string | null }[] } | null | undefined)?.risks;
  const letters = RISK.flatMap(([key, name]) => {
    const letter = String(raw(i.analysis, key) ?? '');
    return /^[a-e]$/.test(letter) ? [{ key, name, letter, source: (Array.isArray(sources) && sources.find((r) => r.key === key)?.source) || null }] : [];
  });
  if (!letters.length) return { line: 'Voor dit pand is er geen risico-indicatie.', herstel: false };
  const worst = letters.map((l) => l.letter).sort().at(-1)!;
  const top = letters.filter((l) => l.letter === worst);
  // "D (Hoog risico)" → "D (hoog risico)"
  const letter = enumLabel('FoundationRisk', worst).replace(/\((.)/, (_, c: string) => `(${c.toLowerCase()}`);
  const same = top.length === letters.length;
  const bySource = unique(top.map((l) => l.source)).map((source) => ({ source, of: top.filter((l) => l.source === source) }));

  if (bySource.length > 1) {
    const parts = bySource.map(({ source, of }) => {
      const names = of.map((l) => l.name).filter(Boolean);
      const why = restsOn(source, of.map((l) => l.key), i, true);
      if (names.length) return { why, text: `voor ${list(names)} ${why}` };
      return { why, text: source === 'cluster' || source === 'research' ? why.replace(/^uit/, 'op basis van') : `op basis van onderzoek, ${why}` };
    });
    // one of them has nothing to say to this user: then only the letter, so no risk gets another one's source
    if (parts.every((x) => x.why)) return { line: `De ${same ? '' : 'hoogste '}risico-indicatie is ${letter}: ${list(parts.map((x) => x.text))}.`, herstel: false };
  }
  const source = bySource.length === 1 ? bySource[0]!.source : null;
  const names = top.map((l) => l.name).filter(Boolean);
  const why = source === 'herstel' ? (herstel ? `want ${herstel}` : '') : restsOn(source, top.map((l) => l.key), i, false);
  // "Het hoogste risico is D (hoog), door droogstand: geschat uit …": only with its source behind it, so nobody reads an
  // estimate as a finding. It stays "risico-indicatie" where the plain word would claim more than the model does: A
  // ("geen risico"), a letter from the build year alone, and a letter whose source cannot be named.
  if (why && worst !== 'a' && source !== 'build_year' && source !== 'herstel' && !(letters.length === RISK.length && same)) {
    const by = names.length ? `, door ${list(names.map((n) => (n === 'ontwateringsdiepte' ? `de ${n}` : n)))}:` : ',';
    return { line: `Het ${same ? '' : 'hoogste '}risico is ${letter.replace(' risico)', ')')}${by} ${why}.`, herstel: false };
  }
  const what = letters.length === RISK.length && same ? `Alle risico-indicaties zijn ${letter}`
    // the letter on the basis of research alone: "uit onderzoek …" follows, or its own name says it
    : !names.length && why ? `De ${same ? '' : 'hoogste '}risico-indicatie is ${letter}`
    : `${names.length ? `Voor ${list(names)} is de risico-indicatie` : 'De risico-indicatie op basis van onderzoek is'}${same ? '' : ' het hoogst:'} ${letter}`;
  return { line: `${what}${why ? `, ${why}` : ''}.`, herstel: source === 'herstel' && !!herstel };
}

// ---- 4: what is in this map about the building itself ----
function records(i: SummaryInput, span: Span, named: Row | null, herstel: boolean): string[] {
  if (i.reportsFailed) return ['De rapporten over dit pand konden niet geladen worden.'];
  const n = i.inquiries.length;
  if (n > 1) {
    const newest = Math.max(...i.inquiries.map((r) => yearOf(r.document_date, span) ?? 0));
    const year = newest ? `, het nieuwste uit ${newest}` : '';
    return [`In deze kaart staan ${n} rapporten over dit pand${year}${herstel ? '' : `${year && ','} en geen herstel`}.`];
  }
  // the one report was named with the foundation type already
  if (n === 1 && !named) return [`In deze kaart staat één rapport over dit pand, ${reportName(i.inquiries[0]!, span).replace(/^een rapport uit/, 'uit')}${herstel ? '' : ', en geen herstel'}.`.replace(', een rapport,', '')];
  const none = [...(n || showsResearch(i) ? [] : ['onderzoek']), ...(herstel ? [] : ['herstel'])];
  return none.length ? [`In deze kaart staat geen ${none.join(' of ')} van dit pand.`] : [];
}

/** the summary's sentences, in the order they are read; [] without an analysis. `now`: the year it is */
export function summaryOf(i: SummaryInput, now = new Date().getFullYear()): string[] {
  if (!i.analysis) return [];
  const expired = (i.analysis.explanation as { quickscanGate?: string | null } | null | undefined)?.quickscanGate === 'qs_expired';
  const named = typeReport(i);
  // a report is not years older than the building it is about (the model holds the same five years)
  const span = { from: Math.max(1850, (Number(raw(i.analysis, 'constructionYear')) || 0) - 5), to: now };
  const herstel = repair(i, span);
  const r = risk(i, herstel?.clause);
  const own = i.assessments.flatMap((a) => (a.current ? [a.current.risk.toUpperCase()] : []));
  return [
    ...foundation(i, span, named, expired),
    r.line,
    ...(herstel && !r.herstel ? [`${upper(herstel.clause)}.`] : []),
    ...(herstel?.more ? [herstel.more] : []),
    ...records(i, span, named, showsRecovery(i) || !!herstel),
    ...(expired && i.inquiries.some(isVfo) && !(named && isVfo(named)) ? [`Het ${VFO} is verlopen en telt voor het risico niet meer mee.`] : []),
    ...(own.length ? [own.length === 1 ? `Het eigen oordeel van uw organisatie is ${own[0]}.` : `De eigen oordelen van uw organisaties zijn ${list(own)}.`] : []),
  ];
}

/**
 * The records the analysis points at, before the reports are in: only to keep the summary's place on the screen at
 * about its own height while they load. Never shown as text.
 */
export function placeholderOf(analysis: Row | null, tile?: Row, layer?: string | null): string {
  const leading = (analysis?.explanation as { leading?: { id?: unknown; type?: unknown } | null } | null | undefined)?.leading;
  const repaired = !!raw(analysis, 'recoveryType');
  return summaryOf({
    analysis, tile, layer, reportsFailed: false, assessments: [],
    inquiries: leading ? [{ id: leading.id, type: leading.type, document_date: `${new Date().getFullYear()}-01-01` }] : [],
    inquirySamples: leading ? [{ inquiry_id: leading.id, foundation_type: raw(analysis, 'foundationType') }] : [],
    recoveries: repaired ? [{}] : [], recoverySamples: repaired ? [{ status: 'executed', recovery_date: `${new Date().getFullYear()}-01-01` }] : [],
  }).join(' ');
}
