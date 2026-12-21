// "Gebiedscijfers": the figures of the Stand van het Land (fundermaps.com/stand-van-het-land.html) for an area of the
// user's own organisation: its whole area, a municipality, district or neighbourhood in it, or its own buildings
// there. The API counts (/api/map/statistics, a logged-in session only, not billed); it answers only for the
// organisations of the user that have a map, and only inside the area that organisation's map covers. A guest asks
// nothing: the country and the provinces are on the public page.
import { api } from './client';

/** the national page, and the same page for one province (?provincie=<name>) */
export const STAND_VAN_HET_LAND = 'https://fundermaps.com/stand-van-het-land.html';

export interface StatsOrganization {
  id: string;
  name: string;
  /** the organisation's map covers part of the country (else all of it) */
  fenced: boolean;
  /** buildings carry the organisation's name as their owner: "Alleen eigen bezit" can be chosen */
  portfolio: boolean;
}
export type AreaLevel = 'municipality' | 'district' | 'neighborhood';
export interface Area { code: string; name: string; partial: boolean }
export interface AreaList { level: AreaLevel; parent: { code: string; name: string; level: AreaLevel } | null; areas: Area[] }

export type Family = 'wood' | 'concrete' | 'shallow' | 'other';
export type RiskClass = 'A' | 'B' | 'C' | 'D' | 'E';
export interface AreaStatistics {
  organization: { id: string; name: string };
  area: { level: 'fence' | AreaLevel; code: string | null; name: string; partial: boolean };
  portfolio: boolean;
  model: { version: string | null; refreshed_at: string | null };
  coverage: { buildings: number; addresses: number };
  families: { family: Family; buildings: number; addresses: number }[];
  risk_table: { class: RiskClass; buildings: number; addresses: number }[];
  family_risk: { family: Family; class: RiskClass; buildings: number }[];
  decade_risk: { decade: number; class: RiskClass; buildings: number }[];
  decade_family: { decade: number; family: Family; buildings: number }[];
  costs: {
    de_with_cost: number; de_total: number | null;
    families: { family: Family; buildings: number; de_buildings: number; de_with_cost: number; de_avg: number | null; de_total: number | null }[];
  };
  cost_bands: { family: Family; band: number; buildings: number }[];
  hotspots: { buildings: number; addresses: number; d: number; e: number };
  research: { vfo_reports: number; vfo_buildings: number };
  /** the old meldportaal only; `feedback` has every source */
  incidents: number;
  /**
   * Terugmeldingen as the Stand van het Land counts them: the meldportaal, archiefonderzoek and melden.fundermaps.com,
   * and the meldingen after which the building's risk was recalculated. null: an API that does not send them yet.
   */
  feedback: { incident_portal: number; archive: number; melden: number; total: number; risk_recalculated: number } | null;
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const nOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const list = <T>(v: unknown, f: (x: any) => T): T[] => (Array.isArray(v) ? v.map(f) : []);

/** the organisations of the user whose map can show figures; [] for everybody else and for an API without the route */
export async function statsOrganizations(signal?: AbortSignal): Promise<StatsOrganization[]> {
  const raw = await api<unknown>('map/statistics/organizations', { signal });
  return list(raw, (o) => ({ id: String(o.id), name: String(o.name), fenced: o.fenced === true, portfolio: o.portfolio === true }))
    .filter((o) => o.id && o.name);
}

/** the municipalities (no parent), districts (a municipality) or neighbourhoods (a district) inside the organisation's area */
export async function statsAreas(org: string, parent: string | null, signal?: AbortSignal): Promise<AreaList> {
  const q = new URLSearchParams({ org });
  if (parent) q.set('parent', parent);
  const raw = await api<any>(`map/statistics/areas?${q}`, { signal });
  return {
    level: raw?.level ?? (parent?.startsWith('WK') ? 'neighborhood' : parent ? 'district' : 'municipality'),
    parent: raw?.parent ?? null,
    areas: list(raw?.areas, (a) => ({ code: String(a.code), name: String(a.name), partial: a.partial === true })),
  };
}

/** the figures for an area: 'fence' (the organisation's whole area) or a GM, WK or BU code; `portfolio`: only its own buildings */
export async function areaStatistics(org: string, area: string, portfolio: boolean, signal?: AbortSignal): Promise<AreaStatistics> {
  const q = new URLSearchParams({ org, area });
  if (portfolio) q.set('portfolio', '1');
  const r = await api<any>(`map/statistics?${q}`, { signal });
  return {
    organization: { id: String(r.organization?.id ?? org), name: String(r.organization?.name ?? '') },
    area: { level: r.area?.level ?? 'fence', code: r.area?.code ?? null, name: String(r.area?.name ?? ''), partial: r.area?.partial === true },
    portfolio: r.portfolio === true,
    model: { version: r.model?.version ?? null, refreshed_at: r.model?.refreshed_at ?? null },
    coverage: { buildings: n(r.coverage?.buildings), addresses: n(r.coverage?.addresses) },
    families: list(r.families, (x) => ({ family: x.family, buildings: n(x.buildings), addresses: n(x.addresses) })),
    risk_table: list(r.risk_table, (x) => ({ class: x.class, buildings: n(x.buildings), addresses: n(x.addresses) })),
    family_risk: list(r.family_risk, (x) => ({ family: x.family, class: x.class, buildings: n(x.buildings) })),
    decade_risk: list(r.decade_risk, (x) => ({ decade: n(x.decade), class: x.class, buildings: n(x.buildings) })),
    decade_family: list(r.decade_family, (x) => ({ decade: n(x.decade), family: x.family, buildings: n(x.buildings) })),
    costs: {
      de_with_cost: n(r.costs?.de_with_cost), de_total: nOrNull(r.costs?.de_total),
      families: list(r.costs?.families, (x) => ({ family: x.family, buildings: n(x.buildings), de_buildings: n(x.de_buildings), de_with_cost: n(x.de_with_cost), de_avg: nOrNull(x.de_avg), de_total: nOrNull(x.de_total) })),
    },
    cost_bands: list(r.cost_bands, (x) => ({ family: x.family, band: n(x.band), buildings: n(x.buildings) })),
    hotspots: { buildings: n(r.hotspots?.buildings), addresses: n(r.hotspots?.addresses), d: n(r.hotspots?.d), e: n(r.hotspots?.e) },
    research: { vfo_reports: n(r.research?.vfo_reports), vfo_buildings: n(r.research?.vfo_buildings) },
    incidents: n(r.incidents),
    feedback: r.feedback && typeof r.feedback === 'object'
      ? (() => {
          const f = { incident_portal: n(r.feedback.incident_portal), archive: n(r.feedback.archive), melden: n(r.feedback.melden) };
          return { ...f, total: f.incident_portal + f.archive + f.melden, risk_recalculated: n(r.feedback.risk_recalculated) };
        })()
      : null,
  };
}
