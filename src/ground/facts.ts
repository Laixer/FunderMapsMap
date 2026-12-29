// What the ground under a building means, in words: its layers, the sand that piles would stand on, and the piles. Shown in the
// building panel's "Ondergrond" (panel/BuildingPanel.vue) and on the block in the 3D view (view.ts).
// GeoTOP is a national model in blocks of 100 x 100 m: it says what a neighbourhood stands on, not what lies under one
// house. So depths are rounded, the sand has the range that real soundings showed in that region (or the text says that
// it was not checked there), and a pile is only drawn as known when its depth is in a report this reader may see.
import { kindOf, num, type Kind } from '@/map/sim';
import { enumLabel, raw, type Row } from '@/panel/fields';
import type { Column, Margin, Soil } from './tiles';

/**
 * Earth colours: greys and browns with hardly any colour in them, told apart by how light they are, by their grain and by
 * the name on them. Every colour with a meaning on this map is far stronger: the piles in the block keep the colours of
 * the foundation types, and green, yellow, orange and red stay the risk's. So clay is a dark warm grey, not the green of
 * a soil map: that would read as "low risk".
 */
export const SOIL: Record<Soil, { name: string; light: string; dark: string }> = {
  fill: { name: 'Ophoging', light: '#BDB8B1', dark: '#9C9790' },
  peat: { name: 'Veen', light: '#463E37', dark: '#38312B' },
  clay: { name: 'Klei', light: '#736E69', dark: '#5E5A56' },
  loam: { name: 'Zandige klei', light: '#A3957F', dark: '#877A67' },
  sand: { name: 'Zand', light: '#E6D9B8', dark: '#C9BC9A' },
};

export interface GroundLayer { soil: Soil; /** metres under the street */ from: number; to: number }

/** what is known of the building itself, from the answers the panel already has */
export interface GroundBuilding {
  kind: Kind | null;
  /** the foundation type was established by research; otherwise the model worked it out */
  established: boolean;
  /** the foundation was repaired: how the piles stand now is not known */
  repaired: string | null;
  /** the street, m NAP */
  street: number | null;
  /** groundwater, metres under the street (negative: above it) */
  water: number | null;
  /** the pile's foot, m NAP, and the report that says so */
  foot: { nap: number; report: string; archive: boolean } | null;
}

export interface GroundFacts {
  headline: string;
  layers: GroundLayer[];
  /** the upper side of the firm sand, metres under the street, and the range it mostly lies in */
  sand: number | null;
  range: [number, number] | null;
  sandText: string;
  sure: string;
  /** the pile's foot, metres under the street */
  foot: number | null;
  footText: string;
  /** the piles are drawn as recorded, as they could be, or not at all */
  piles: 'known' | 'maybe' | 'none';
  pilesText: string;
}

const nf = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 });
const whole = (m: number) => String(Math.max(0, Math.round(m)));
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** a range wider than this (metres) is no depth any more: then only the range is said… */
const WIDE = 9;
/** …as with a range whose middle lies this far from the model's own depth… */
const BESIDE = 3;
/** …and wider than this it says nothing at all */
const USELESS = 15;
/** "ruim drie van de vier" for 77%: never more than was counted */
const often = (percent: number) => (percent >= 80 ? 'vier van de vijf' : percent >= 75 ? 'ruim drie van de vier' : percent >= 66 ? 'twee van de drie' : `${percent}% van de`);

/** the kinds of report that looked at the foundation itself; the others (archive, note) mostly hold the design */
const LOOKED = new Set(['foundation_research', 'additional_research', 'inspectionpit', 'demolition_research', 'monitoring', 'second_opinion', 'soil_investigation']);

/** the building as the panel's own answers have it: `samples` and `reports` are the ones this reader may see (the API leaves out the others) */
export function groundBuilding(analysis: Row | null, reports: Row[], samples: Row[]): GroundBuilding {
  const street = num(raw(analysis, 'groundLevel')), recovery = raw(analysis, 'recoveryType');
  const feet = samples.flatMap((s) => {
    const nap = num(raw(s, 'pileTipLevel')), report = reports.find((r) => r.id === s.inquiry_id);
    // 0 and the like are empty boxes of old forms; deeper than 60 m is a typing error
    if (nap === null || !report || street === null || street - nap < 3 || street - nap > 60) return [];
    const year = /^(19[1-9]\d|20\d\d)/.exec(String(report.document_date ?? ''))?.[1], type = String(raw(report, 'type') ?? '');
    const name = !type || type === 'unknown' ? 'rapport' : lower(enumLabel('InquiryType', type));
    return [{ nap, archive: !LOOKED.has(type), report: `een ${name}${year && !/^19(00|69|70)/.test(year) ? ` uit ${year}` : ''}`, date: String(report.document_date ?? '') }];
  });
  // who looked at the foundation goes before what the papers planned, then the newest
  feet.sort((a, b) => Number(a.archive) - Number(b.archive) || b.date.localeCompare(a.date));
  return {
    kind: kindOf(raw(analysis, 'foundationType')), established: raw(analysis, 'foundationTypeReliability') === 'established',
    repaired: recovery ? lower(enumLabel('RecoveryType', recovery)) : null, street, water: num(raw(analysis, 'groundWaterLevel')),
    foot: feet[0] ? { nap: feet[0].nap, report: feet[0].report, archive: feet[0].archive } : null,
  };
}

/** the column as a few layers a person can take in: what is thinner than a metre joins its neighbour, five at most */
export function layersOf(c: Column, street: number, sand: number | null): GroundLayer[] {
  const runs: GroundLayer[] = [];
  const end = sand === null ? c.soils.length : Math.round((c.top - (street - sand)) / c.step);
  for (let k = 0; k < Math.min(end, c.soils.length); k++) {
    const from = street - (c.top - k * c.step), soil = c.soils[k], last = runs[runs.length - 1];
    if (last?.soil === soil) last.to = from + c.step; else runs.push({ soil, from, to: from + c.step });
  }
  const merge = (i: number) => {
    // into the thicker neighbour, and the two around it become one when they are the same
    const a = runs[i - 1], b = runs[i + 1], r = runs[i];
    if (!a || (b && b.to - b.from > a.to - a.from)) b.from = r.from; else a.to = r.to;
    runs.splice(i, 1);
    for (let k = runs.length - 1; k > 0; k--) if (runs[k].soil === runs[k - 1].soil) { runs[k - 1].to = runs[k].to; runs.splice(k, 1); }
  };
  while (runs.length > 1) {
    let i = 0;
    for (let k = 1; k < runs.length; k++) if (runs[k].to - runs[k].from < runs[i].to - runs[i].from) i = k;
    if (runs[i].to - runs[i].from >= 1 && runs.length <= 5) break;
    merge(i);
  }
  if (runs.length) runs[0].from = 0;
  if (sand !== null) {
    const last = runs[runs.length - 1];
    if (last?.soil === 'sand') last.to = sand + 8; else runs.push({ soil: 'sand', from: Math.max(0, sand), to: sand + 8 });
  }
  return runs.filter((r) => r.to > r.from && r.to > 0);
}

function pilesOf(b: GroundBuilding, foot: number | null, sand: number | null): Pick<GroundFacts, 'piles' | 'pilesText'> {
  const none = (pilesText: string) => ({ piles: 'none' as const, pilesText });
  if (b.kind === null || b.kind === 'other') return none('Op wat voor palen dit pand staat is niet bekend. Er zijn er dus geen getekend.');
  if (b.kind === 'shallow') return none(b.established ? 'Dit pand staat niet op palen.' : 'Dit pand staat waarschijnlijk niet op palen. Er zijn er dus geen getekend.');
  if (b.repaired) return none(`De fundering is hersteld${b.repaired === 'onbekend' ? '' : ` (${b.repaired})`}. Hoe de palen er nu bij staan is niet bekend, dus ze zijn niet getekend.`);
  if (foot !== null && b.foot) return { piles: 'known', pilesText: `De diepte komt uit ${b.foot.report}.${b.foot.archive ? ' Zulke stukken geven meestal het ontwerp, niet een meting.' : ''} Hoeveel palen er staan en waar is niet bekend.` };
  if (sand === null) return none('Hoe diep de palen gaan is niet bekend. Ze zijn dus niet getekend.');
  return { piles: 'maybe', pilesText: `${b.established ? '' : 'Dat dit pand op palen staat is een inschatting. '}Hoe diep ze gaan is niet bekend. Ze zijn getekend tot in het zand: zo zou het kunnen zijn.` };
}

export function factsOf(c: Column, b: GroundBuilding, m: Margin | null): GroundFacts {
  const street = b.street ?? c.surface;
  // where nothing was checked: the rule for the sand that piles stand on in the west
  const nap = c.sand[m?.rule ?? 1], drawn = nap === null ? null : Math.max(0, street - nap);
  const layers = layersOf(c, street, drawn);
  const thick = (...s: Soil[]) => layers.filter((l) => s.includes(l.soil)).reduce((n, l) => n + l.to - l.from, 0);
  const soft = thick('peat', 'clay', 'loam'), clay = thick('clay', 'loam') >= 1, peat = thick('peat') >= 1;
  const softName = peat && clay ? 'veen en klei' : peat ? 'veen' : 'klei';
  const spread = m ? m.to - m.from : 0, useless = spread > USELESS;
  // …and where they lie mostly deeper (or mostly shallower) than the model says, its own depth is not the one to name
  const wide = spread > WIDE || (!!m && Math.abs(m.from + m.to) / 2 > BESIDE);
  // where real soundings lay all over the place there is no depth to give: the layers are shown, the sand is not promised
  const sand = useless ? null : drawn;
  const range: [number, number] | null = sand !== null && m ? [Math.max(0, sand + m.from), Math.max(0, sand + m.to)] : null;
  const foot = b.foot ? street - b.foot.nap : null;
  const between = range ? `tussen ${whole(range[0])} en ${whole(range[1])}` : '';
  const national = 'Het is een landelijk model, geen meting bij dit pand.';
  return {
    headline: drawn === null ? 'Het model heeft hier geen dikke laag zand.'
      : useless ? 'Waar stevig zand begint, kan het model hier niet zeggen.'
      : wide ? `Stevig zand begint hier ergens ${between} meter diep. Preciezer kan het model het hier niet zeggen.`
      : drawn < 3 ? 'Zand, bijna meteen onder de straat.'
      : soft > drawn * 0.6 ? `Eerst ongeveer ${whole(drawn)} meter, vooral ${softName}, dan pas zand.` : `Een dikke laag zand vanaf ongeveer ${whole(drawn)} meter.`,
    layers, sand, range, foot,
    sandText: sand === null ? 'Niet te zeggen' : wide ? `Ergens ${between} m` : range ? `Rond ${whole(sand)} m, meestal ${between} m` : `Rond ${whole(sand)} m, niet nagekeken`,
    sure: !m ? `In deze streek is het model niet met sonderingen nagekeken. ${national}`
      : useless ? `In deze streek lagen openbare sonderingen en het model te ver uit elkaar (${m.soundings} nagekeken). ${national}`
      : `In deze streek begon stevig zand bij ${often(m.held)} openbare sonderingen in dat bereik (${m.soundings} nagekeken). ${national}`,
    footText: foot === null ? 'Niet bekend' : `${nf.format(foot)} m onder de straat`,
    ...pilesOf(b, foot, sand),
  };
}
