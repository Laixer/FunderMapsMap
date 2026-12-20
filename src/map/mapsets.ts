// Mapsets: the API's named collections of layers (application.mapset_collection). Without a login only a public mapset
// can be opened, by id or slug (/map/<slug>): GET /api/mapset/:idOrSlug gives its layer set (names and legends, in its
// own order), note, disclaimer, centre and fence at runtime. The private mapsets of an organisation come with the login.
import { API } from '@/config';
import { api } from '@/api/client';
import type { Props } from '@/data/building-data';

export interface MapsetLayer { id: string; name: string; order: number; fields: { name: string; color: string }[] }
export interface Fence { municipality: string[]; district: string[]; neighborhood: string[] }
export interface Mapset {
  id: string;
  name: string;
  slug: string;
  public: boolean;
  /** markdown */
  note: string | null;
  /** markdown; shown before the map until accepted (again after 7 days) */
  consent: string | null;
  /** [lon, lat] */
  center: [number, number] | null;
  layers: MapsetLayer[];
  /** only buildings inside it carry data on this mapset; null = the whole country */
  fence: Fence | null;
  /** the token the mapset's data tiles are asked with (data/tile-token.ts), and when it ends (ms); null = none sent */
  tileToken: string | null;
  tileTokenExpires: number | null;
}

/**
 * Fences the API does not return for public mapsets: the current map app adds them in the browser too (WebFront
 * store/mapsets.ts, "remove once the API returns the correct fencing values"). Kept the same until that is fixed.
 */
const PUBLIC_FENCES: Record<string, Partial<Fence>> = {
  'dordrecht-publiek': { municipality: ['GM0505'] },
  'oudewater-publiek': { municipality: ['GM0589'] },
  'schiedam-publiek': { municipality: ['GM0606'] },
  'woerden-publiek': { municipality: ['GM0632'] },
};

/** the mapsets of a logged-in user's organisation, public ones first (the order the current map app lists them in) */
export async function listMapsets(signal?: AbortSignal): Promise<Mapset[]> {
  const raw = await api<unknown[]>('mapset', { signal, quiet401: true });
  const list = (Array.isArray(raw) ? raw : []).map(fromApi);
  return [...list.filter((m) => m.public), ...list.filter((m) => !m.public)];
}

/**
 * A mapset by id or slug; null when there is none, or it is not this visitor's to see. With a login the cookie goes
 * along, so an organisation's own mapset opens too; a guest only gets public ones.
 */
export async function loadMapset(idOrSlug: string, withLogin: boolean, signal?: AbortSignal): Promise<Mapset | null> {
  const res = await fetch(`${API}/api/mapset/${encodeURIComponent(idOrSlug)}`, { signal, credentials: withLogin ? 'include' : 'omit' });
  if (res.status === 401 || res.status === 403) return null;
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mapset ${idOrSlug}: ${res.status}`);
  return fromApi(await res.json());
}

function fromApi(raw: any): Mapset {
  const extra = PUBLIC_FENCES[raw.slug] ?? {};
  const fence: Fence = {
    municipality: raw.fence_municipality ?? extra.municipality ?? [],
    district: raw.fence_district ?? extra.district ?? [],
    neighborhood: raw.fence_neighborhood ?? extra.neighborhood ?? [],
  };
  const center = raw.metadata?.center;
  return {
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    public: raw.public === true,
    note: raw.note || null,
    consent: raw.consent || null,
    center: Array.isArray(center) && center.length === 2 ? [Number(center[0]), Number(center[1])] : null,
    layers: [...(raw.layerset ?? [])]
      .map((l: any) => ({ id: l.id, name: l.name ?? l.id, order: Number(l.order ?? 0), fields: l.fields ?? [] }))
      .sort((a, b) => a.order - b.order),
    fence: fence.municipality.length || fence.district.length || fence.neighborhood.length ? fence : null,
    tileToken: typeof raw.tile_token === 'string' && raw.tile_token ? raw.tile_token : null,
    tileTokenExpires: Number.isFinite(Date.parse(raw.tile_token_expires)) ? Date.parse(raw.tile_token_expires) : null,
  };
}

/**
 * The same mapset asked again, for its fresh tile token: a user's own mapset comes with their list, any other by its
 * slug. Null when it is no longer there for this visitor. `onList` gets the user's whole list (every mapset in it with
 * a fresh token), so the others they can switch to are fresh too.
 */
export async function renewMapset(m: Mapset, withLogin: boolean, signal?: AbortSignal, onList?: (all: Mapset[]) => void): Promise<Mapset | null> {
  if (withLogin) {
    const all = await listMapsets(signal).catch(() => [] as Mapset[]);
    if (all.length) onList?.(all);
    const own = all.find((x) => x.id === m.id);
    if (own) return own;
  }
  return loadMapset(m.slug, withLogin, signal);
}

const LEVELS = [['municipality', 'municipality_id'], ['district', 'district_id'], ['neighborhood', 'neighborhood_id']] as const;

/**
 * Inside the fence, as the current map app filters (useGeographyFilter.ts): a building is in when, at any fenced level,
 * its area is listed or it has no such field (a building merged in from the facade-scan or incident tiles only).
 */
export function fenceTest(fence: Fence | null): ((p: Props) => boolean) | null {
  if (!fence) return null;
  const levels = LEVELS.filter(([level]) => fence[level].length).map(([level, prop]) => ({ prop, ids: new Set(fence[level]) }));
  return (p) => levels.some(({ prop, ids }) => p[prop] === undefined || ids.has(String(p[prop])));
}

/** the CBS codes of the areas a place lies in (GM0599, WK059901, BU05990110), as far as they are known */
export type AreaCodes = Partial<Record<keyof Fence, string | null | undefined>>;

/**
 * Whether a place with these area codes lies inside the fence, by the same rule as fenceTest: true when one fenced level
 * lists its area, false when every fenced level knows its area and lists none of them, null when its codes cannot tell
 * (a postcode has no neighbourhood). No fence: inside.
 */
export function fenceHolds(fence: Fence | null, codes: AreaCodes): boolean | null {
  if (!fence) return true;
  let unknown = false;
  for (const [level] of LEVELS) {
    if (!fence[level].length) continue;
    const code = codes[level];
    if (!code) unknown = true;
    else if (fence[level].includes(code)) return true;
  }
  return unknown ? null : false;
}

/** the same test as a MapLibre filter expression, for flat mode */
export function fenceExpression(fence: Fence | null): unknown[] | null {
  if (!fence) return null;
  const parts = LEVELS.filter(([level]) => fence[level].length).map(([level, prop]) =>
    ['any', ['!', ['has', prop]], ['in', ['get', prop], ['literal', fence[level]]]]);
  return ['any', ...parts];
}

/**
 * A mapset that was renamed keeps its old address: its slug is its name in lower case, so the address changes with the
 * name. /map/<old slug> opens the renamed one and the address bar then shows the new slug (Laixer/FunderMapsStudio#219:
 * QuickScan became VFO). Only when no mapset carries the old slug itself, so nothing changes before the rename.
 */
export const RENAMED_SLUGS: Record<string, string> = { quickscan: 'vfo' };
/** Whether an address part (an id, a slug, or a slug from before a rename) names this mapset. */
export function namesMapset(m: { id: string; slug: string }, idOrSlug: string): boolean {
  return m.id === idOrSlug || m.slug === idOrSlug || RENAMED_SLUGS[idOrSlug] === m.slug;
}
/** The mapset an address part names: its own id or slug first, else the one that had that slug before it was renamed. */
export function findMapset<T extends { id: string; slug: string }>(list: T[], idOrSlug: string): T | undefined {
  const renamed = RENAMED_SLUGS[idOrSlug];
  return list.find((x) => x.id === idOrSlug || x.slug === idOrSlug) ?? (renamed ? list.find((x) => x.slug === renamed) : undefined);
}
