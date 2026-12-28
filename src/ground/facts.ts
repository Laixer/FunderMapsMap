// What the ground under a building means, in words: its layers, the sand piles would stand on, the water and the piles.
// GeoTOP is a national model in blocks of 100 x 100 m: it says what a neighbourhood stands on, not what lies under one
// house. So nothing here is said as a fact about the building, depths are rounded and the sand has a range.
import type { Kind } from '@/map/sim';
import type { Column, GroundIndex, Soil } from './tiles';

export const SOIL: Record<Soil, { name: string; color: string }> = {
  fill: { name: 'Ophoging', color: '#A79C90' },
  peat: { name: 'Veen', color: '#6E4B38' },
  clay: { name: 'Klei', color: '#93A189' },
  loam: { name: 'Zandige klei', color: '#B6B28C' },
  sand: { name: 'Zand', color: '#E4C688' },
};

export interface GroundLayer { soil: Soil; /** metres under the street */ from: number; to: number }

/** what is known of the building itself; everything null for a visitor who may not see it */
export interface GroundBuilding {
  kind: Kind | null;
  /** metres under the street */
  water: number | null;
  /** metres under the street of the pile's foot, only when it was recorded: never worked out */
  tip: number | null;
}

export interface GroundFacts {
  headline: string;
  layers: GroundLayer[];
  /** the upper side of the deep sand, metres under the street, and the range it mostly lies in */
  sand: number | null;
  range: [number, number] | null;
  share: number | null;
  sandText: string;
  waterText: string;
  pilesText: string;
  /** the piles are drawn: as recorded, or as they could be */
  piles: 'known' | 'maybe' | 'none' | 'unknown';
  source: string;
}

export interface GroundUi {
  /** the chosen building stands on ground we have */
  can: boolean;
  on: boolean;
  busy: boolean;
  facts: GroundFacts | null;
  demo: boolean;
}
export const initialGround = (): GroundUi => ({ can: false, on: false, busy: false, facts: null, demo: false });

const nf = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 });
const whole = (m: number) => String(Math.round(m));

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
    const thin = runs[i].to - runs[i].from;
    if (thin >= 1 && runs.length <= 5) break;
    merge(i);
  }
  if (runs.length) runs[0].from = 0;
  if (sand !== null) {
    const last = runs[runs.length - 1];
    if (last?.soil === 'sand') last.to = sand + 8; else runs.push({ soil: 'sand', from: Math.max(0, sand), to: sand + 8 });
  }
  return runs.filter((r) => r.to > 0);
}

function pilesOf(b: GroundBuilding, sand: number | null): Pick<GroundFacts, 'piles' | 'pilesText'> {
  if (b.kind === null || b.kind === 'other') return { piles: 'unknown', pilesText: 'We weten niet waar dit pand op staat. Daarom tekenen we geen palen.' };
  if (b.kind === 'shallow') return { piles: 'none', pilesText: 'Geen palen: dit pand rust op de bovenste grond.' };
  const what = b.kind === 'concrete' ? 'Betonnen of stalen palen' : b.kind === 'charger' ? 'Houten palen met betonnen oplanger' : 'Houten palen';
  if (b.tip !== null) return { piles: 'known', pilesText: `${what}, ${nf.format(b.tip)} m diep volgens het onderzoek.` };
  if (sand === null) return { piles: 'unknown', pilesText: `${what}. Hoe diep ze gaan weten we niet.` };
  return { piles: 'maybe', pilesText: `${what}. Hoe diep ze gaan weten we niet. Getekend tot in het zand: zo zou het kunnen zijn.` };
}

/** `street`: the ground level at the building, m NAP */
export function factsOf(c: Column, street: number, b: GroundBuilding, about: GroundIndex): GroundFacts {
  const sand = c.deepSand === null ? null : Math.max(0, street - c.deepSand);
  const layers = layersOf(c, street, sand);
  const soft = layers.filter((l) => l.soil === 'peat' || l.soil === 'clay' || l.soil === 'loam').reduce((s, l) => s + l.to - l.from, 0);
  const has = (s: Soil) => layers.some((l) => l.soil === s && l.to - l.from >= 1);
  const softName = has('peat') && (has('clay') || has('loam')) ? 'veen en klei' : has('peat') ? 'veen' : 'klei';
  const m = about.margin;
  const range: [number, number] | null = sand !== null && m ? [Math.max(0, sand - m.metres), sand + m.metres] : null;
  return {
    headline: sand === null ? 'Geen dikke zandlaag gevonden' : sand < 3 ? 'Zand, bijna meteen onder de straat'
      : soft > sand * 0.6 ? `Eerst ${whole(sand)} meter ${softName}, dan pas zand` : `Dik zand vanaf ongeveer ${whole(sand)} meter`,
    layers, sand, range, share: m?.share ?? null,
    sandText: sand === null ? 'Het model heeft hier geen dikke zandlaag.' : range ? `rond ${whole(sand)} m, meestal tussen ${whole(range[0])} en ${whole(range[1])} m` : `rond ${whole(sand)} m`,
    waterText: b.water === null ? 'niet bekend' : `${nf.format(b.water)} m onder de straat`,
    ...pilesOf(b, sand),
    source: about.source,
  };
}
