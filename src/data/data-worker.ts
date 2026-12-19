// Web Worker: for one zoom-14 tile, fetches our three per-building vector tile sources (Martin) and returns one property
// object per building, keyed by the 16-digit BAG pand number:
//   buildings    every building with every field of the model (building_id); read from the source the request names
//                (`buildings`): another model's buildings for a mapset that shows that model, the same vector layer
//   facade_scan  the latest facade scan of a building (external_id): risk, facade_scan_risk, facade_type, skewed_*, …
//   incident     buildings with a melding (id): adds incident = true
// and, only when the open mapset's tile token names it (a source for some readers only):
//   foundation_candidate  the candidate foundation-type model's answer for a building (building_id): adds
//                         candidate_type, candidate_grade and candidate_source (its own names would hide the building's)
// and, when it is in the list of sources asked (a logged-in reader, or a token that names it):
//   building_history      the months in which a building's classes changed (building_id): adds h_months and h_<field>
//                         (map/history.ts); its second layer says which months there are
// The geometry is not decoded: the shapes come from the 3D tiles. Running here keeps the decode off the main thread.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { HISTORY_SOURCE, historyProps } from '@/map/history';

export type Props = Record<string, string | number | boolean>;
export interface DataRequest { id: number; base: string; z: number; x: number; y: number; named?: string[]; buildings?: string }
export interface DataReply { id: number; buildings?: Props[]; error?: string; /** the months with a history ('YYYY-MM,…') */ months?: string }

const scope = self as unknown as { onmessage: ((e: MessageEvent<DataRequest>) => void) | null; postMessage: (msg: DataReply) => void };

/** facade scan fields taken over onto the building (the rest: ids and height, the building has its own) */
const FACADE = ['risk', 'facade_scan_risk', 'facade_type', 'skewed_parallel_facade', 'skewed_perpendicular_facade', 'settlement_speed', 'priority'];

/** `optional`: a source the tile server may not have (yet): its 404 is an empty tile, any other refusal still fails */
async function layer(url: string, name: string, optional = false): Promise<Props[]> {
  return (await layers(url, [name], optional))[0];
}

/** the features of several layers of one tile, per layer */
async function layers(url: string, names: string[], optional = false): Promise<Props[][]> {
  const res = await fetch(url);
  if (optional && res.status === 404) return names.map(() => []);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) return names.map(() => []);
  const tile = new VectorTile(new PbfReader(bytes));
  return names.map((name) => {
    const l = tile.layers[name];
    const out: Props[] = [];
    for (let i = 0; l && i < l.length; i++) out.push(l.feature(i).properties as Props);
    return out;
  });
}

scope.onmessage = async (e) => {
  const { id, base, z, x, y, named, buildings: buildingsAt } = e.data;
  try {
    const at = (source: string) => `${base}/${source}/${z}/${x}/${y}`;
    const [buildings, facades, incidents, candidates, [histories, months]] = await Promise.all([
      layer(at(buildingsAt ?? 'buildings'), 'buildings'),
      layer(at('facade_scan'), 'facade_scan'),
      layer(at('incident'), 'incident'),
      named?.includes('foundation_candidate') ? layer(at('foundation_candidate'), 'foundation_candidate', true) : [],
      named?.includes(HISTORY_SOURCE) ? layers(at(HISTORY_SOURCE), ['building_history', 'building_history_months'], true) : [[], []],
    ]);
    const byId = new Map<string, Props>();
    for (const p of buildings) {
      const full = String(p.building_id ?? '');
      if (!full) continue;
      p.id = full.slice(-16);
      byId.set(p.id, p);
    }
    const get = (full: unknown): Props | null => {
      const key = String(full ?? '').slice(-16);
      if (!key) return null;
      let p = byId.get(key);
      if (!p) { p = { id: key, building_id: String(full) }; byId.set(key, p); }
      return p;
    };
    for (const f of facades) {
      const p = get(f.external_id);
      if (p) for (const k of FACADE) if (f[k] !== undefined) p[k] = f[k];
    }
    for (const f of incidents) {
      const p = get(f.id);
      if (p) p.incident = true;
    }
    for (const f of candidates) {
      const p = get(f.building_id);
      if (!p) continue;
      if (f.foundation_type !== undefined) p.candidate_type = f.foundation_type;
      if (f.grade !== undefined) p.candidate_grade = f.grade;
      if (f.source !== undefined) p.candidate_source = f.source;
    }
    // a history belongs to a building of the buildings tile; one without it there is left out
    for (const f of histories) {
      const p = byId.get(String(f.building_id ?? '').slice(-16));
      if (p) Object.assign(p, historyProps(f));
    }
    scope.postMessage({ id, buildings: [...byId.values()], months: String(months[0]?.months ?? '') });
  } catch (err) {
    scope.postMessage({ id, error: String(err) });
  }
};
