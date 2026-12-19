// Quay walls and bridges of the BGT (Basisregistratie Grootschalige Topografie, PDOK, open data, CC0), from our tile
// server (source `public_space`, open like the trees): layer `quay_wall` (mostly thin areas along the canal edge, some
// lines) and layer `bridge` (its parts: deck, piers, abutments). Asked per map cell around the view, one tile per cell,
// and kept while it is near, as the trees are. The 3D engine raises them (engine/public-space.ts); this module only
// reads the tiles into plain arrays, so the map's own bundle needs no three.js.
//
// A third layer, `water`, holds the BGT's water near the quay walls. It is not drawn: it says which side of each wall
// is water (markWater). Older tiles have no such layer; then the base map's water decides, as before.
//
// The tiles are clipped at their border, so a shape that crosses it comes in two parts. An edge that lies on the border
// is where it was cut, not where a wall is: it is marked a seam and gets no wall, or every cut would show as one.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { TILESERVER } from '@/config';

/**
 * Web-mercator zoom of the cells (about 380 m across here), as for the trees. One step coarser would halve the requests,
 * but a tile's grid (4096 across) would then be some 18 cm, against quay areas that are often only 30 to 50 cm wide.
 */
const Z = 16;
/** at most this many cells are asked for per view, the nearest first, and this many are kept */
const MAX_WANTED = 20;
const MAX_KEPT = 60;
/** a quay wall given as a line is drawn this wide, metres */
const LINE_WIDTH = 0.4;

const tileX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const tileY = (lat: number) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z;
const lonOf = (x: number) => (x / 2 ** Z) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;
/** metres per degree of latitude; of longitude it is this times cos(latitude) */
const M_PER_DEG = 111320;

/** what is along an edge of a shape, which decides how deep its wall goes */
export const EDGE_WALL = 0; // not known: the wall goes down to the water line
export const EDGE_WATER = 1; // water on the outside: down to the water line
export const EDGE_LAND = 2; // the street on the outside: only what stands above it
export const EDGE_SEAM = 3; // the tile border cut the shape here: no wall

export type BridgePart = 'deck' | 'pier' | 'abutment';

export interface Shape {
  /** the outline, then its holes: lon/lat pairs, open (the last point is not the first one again) */
  rings: Float64Array[];
  /** per ring, per edge (from point i to point i + 1, the last one back to the first): EDGE_* */
  edges: Uint8Array[];
  /** BGT relatieve hoogteligging: 0 = at street level, 1 = one level up (a bridge deck over the water or a road), … */
  level: number;
}
export interface QuayShape extends Shape { line: boolean }
export interface BridgeShape extends Shape {
  part: BridgePart;
  /** the kind of crossing it is part of (brug, viaduct, …), when the BGT says */
  kind: string | null;
  movable: boolean;
}
/** an area of water: its outline and holes (lon/lat pairs, open) and the box around them [west, south, east, north] */
export interface WaterArea { rings: Float64Array[]; box: [number, number, number, number] }
export interface PublicSpaceCell {
  quays: QuayShape[];
  bridges: BridgeShape[];
  /** the BGT's water in the cell, or null when the tile has no water layer (none near a quay wall, or an older tile) */
  water: WaterArea[] | null;
}

interface Cell { key: string; x: number; y: number; state: 'loading' | 'ready' | 'error'; abort: AbortController; quays: number; bridges: number }

function partOf(v: unknown): BridgePart {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  if (s === '' || s === 'dek') return 'deck';
  if (s === 'landhoofd') return 'abutment';
  return 'pier';
}

const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

/** twice the signed area of a ring of tile points (y down): positive = an outline, negative = a hole (MVT 2.1) */
function area2(ring: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
  return s;
}

/** a ring of tile points → lon/lat pairs without its closing point and repeats, and the seams along the tile border */
function ringOf(pts: { x: number; y: number }[], x: number, y: number, extent: number): { ring: Float64Array; edges: Uint8Array } | null {
  const kept: { x: number; y: number }[] = [];
  for (const p of pts) {
    const last = kept[kept.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) kept.push(p);
  }
  if (kept.length > 1 && kept[0].x === kept[kept.length - 1].x && kept[0].y === kept[kept.length - 1].y) kept.pop();
  if (kept.length < 3) return null;
  const n = kept.length;
  const ring = new Float64Array(n * 2), edges = new Uint8Array(n);
  const onBorder = (a: number, b: number) => (a <= 0 && b <= 0) || (a >= extent && b >= extent);
  for (let i = 0; i < n; i++) {
    const p = kept[i], q = kept[(i + 1) % n];
    ring[i * 2] = lonOf(x + p.x / extent);
    ring[i * 2 + 1] = latOf(y + p.y / extent);
    edges[i] = onBorder(p.x, q.x) || onBorder(p.y, q.y) ? EDGE_SEAM : EDGE_WALL;
  }
  return { ring, edges };
}

/** a quay wall given as a line → a thin strip around it; an end on the tile border gets no end wall */
function stripOf(pts: { x: number; y: number }[], x: number, y: number, extent: number): { ring: Float64Array; edges: Uint8Array } | null {
  const ll: [number, number][] = [];
  for (const p of pts) {
    const q: [number, number] = [lonOf(x + p.x / extent), latOf(y + p.y / extent)];
    const last = ll[ll.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) ll.push(q);
  }
  const n = ll.length;
  if (n < 2) return null;
  const kx = M_PER_DEG * Math.cos((ll[0][1] * Math.PI) / 180), ky = M_PER_DEG;
  const half = LINE_WIDTH / 2;
  // per point the offset to its left: along the mitre of the two segments that meet there, at most twice as far
  const left: [number, number][] = [];
  const dir = (i: number): [number, number] => {
    const dx = (ll[i + 1][0] - ll[i][0]) * kx, dy = (ll[i + 1][1] - ll[i][1]) * ky;
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  for (let i = 0; i < n; i++) {
    const a = dir(Math.max(0, i - 1)), b = dir(Math.min(n - 2, i));
    let mx = -(a[1] + b[1]), my = a[0] + b[0];
    const l = Math.hypot(mx, my);
    if (l < 1e-6) { mx = -b[1]; my = b[0]; } else { mx /= l; my /= l; }
    const scale = Math.min(2, 1 / Math.max(0.5, mx * -b[1] + my * b[0]));
    left.push([(mx * half * scale) / kx, (my * half * scale) / ky]);
  }
  const ring = new Float64Array(n * 4), edges = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    ring[i * 2] = ll[i][0] + left[i][0];
    ring[i * 2 + 1] = ll[i][1] + left[i][1];
    const j = 2 * n - 1 - i;
    ring[j * 2] = ll[i][0] - left[i][0];
    ring[j * 2 + 1] = ll[i][1] - left[i][1];
  }
  const border = (p: { x: number; y: number }) => p.x <= 0 || p.y <= 0 || p.x >= extent || p.y >= extent;
  // edges n - 1 (across the last point) and 2n - 1 (across the first) are the ends
  if (border(pts[pts.length - 1])) edges[n - 1] = EDGE_SEAM;
  if (border(pts[0])) edges[2 * n - 1] = EDGE_SEAM;
  return { ring, edges };
}

/** the polygons of a feature: each outline with the holes that follow it */
function polygonsOf(rings: { x: number; y: number }[][], x: number, y: number, extent: number): { rings: Float64Array[]; edges: Uint8Array[] }[] {
  const out: { rings: Float64Array[]; edges: Uint8Array[] }[] = [];
  for (const pts of rings) {
    const a = area2(pts);
    if (a === 0) continue;
    const r = ringOf(pts, x, y, extent);
    if (!r) continue;
    if (a > 0) out.push({ rings: [r.ring], edges: [r.edges] });
    else if (out.length) { out[out.length - 1].rings.push(r.ring); out[out.length - 1].edges.push(r.edges); }
  }
  return out;
}

/** the quay walls, bridge parts and water of one tile. An empty tile has no bytes. */
export function publicSpaceOfTile(bytes: Uint8Array, x: number, y: number): PublicSpaceCell {
  const cell: PublicSpaceCell = { quays: [], bridges: [], water: null };
  if (!bytes.length) return cell;
  const tile = new VectorTile(new PbfReader(bytes));
  const quays = tile.layers.quay_wall, bridges = tile.layers.bridge, water = tile.layers.water;
  for (let i = 0; quays && i < quays.length; i++) {
    const f = quays.feature(i);
    const level = int(f.properties.level);
    if (f.type === 3) for (const p of polygonsOf(f.loadGeometry(), x, y, f.extent)) cell.quays.push({ ...p, level, line: false });
    else if (f.type === 2) {
      for (const line of f.loadGeometry()) {
        const s = stripOf(line, x, y, f.extent);
        if (s) cell.quays.push({ rings: [s.ring], edges: [s.edges], level, line: true });
      }
    }
  }
  for (let i = 0; bridges && i < bridges.length; i++) {
    const f = bridges.feature(i);
    if (f.type !== 3) continue;
    const p = f.properties;
    const kind = typeof p.kind === 'string' && p.kind ? p.kind.toLowerCase() : null;
    for (const poly of polygonsOf(f.loadGeometry(), x, y, f.extent)) {
      cell.bridges.push({ ...poly, level: int(p.level), part: partOf(p.part), kind, movable: p.movable === true });
    }
  }
  if (water) {
    cell.water = [];
    for (let i = 0; i < water.length; i++) {
      const f = water.feature(i);
      if (f.type !== 3) continue;
      for (const { rings } of polygonsOf(f.loadGeometry(), x, y, f.extent)) {
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        const o = rings[0];
        for (let k = 0; k < o.length; k += 2) {
          box[0] = Math.min(box[0], o[k]); box[1] = Math.min(box[1], o[k + 1]); box[2] = Math.max(box[2], o[k]); box[3] = Math.max(box[3], o[k + 1]);
        }
        cell.water.push({ rings, box });
      }
    }
  }
  return cell;
}

// ---- which side of a wall is water ----
/** true where there is water, false where there is none, null where it is not known */
export type WaterTest = (lon: number, lat: number) => boolean | null;

type Ring = number[][];
interface WaterPolygon { rings: Ring[]; box: [number, number, number, number] }

function inRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** the same for a ring of lon/lat pairs in one array */
function inFlatRing(ring: Float64Array, lon: number, lat: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inWaterAreas(areas: WaterArea[], lon: number, lat: number): boolean {
  return areas.some((a) => lon >= a.box[0] && lon <= a.box[2] && lat >= a.box[1] && lat <= a.box[3]
    && a.rings.reduce((inside, r) => (inFlatRing(r, lon, lat) ? !inside : inside), false));
}

/**
 * A water test over the base map's water areas (GeoJSON features as MapLibre gives them, from the tiles it has
 * loaded) near a box [west, south, east, north]; null when there are none. A feature may come once per base-map tile,
 * each piece cut at that tile's edge: a point is in the water when it is inside any one of them.
 */
export function waterTest(features: { geometry: { type: string; coordinates?: unknown } }[], box: [number, number, number, number]): WaterTest | null {
  const polygons: WaterPolygon[] = [];
  const add = (rings: Ring[]) => {
    if (!rings.length) return;
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lon, lat] of rings[0]) { b[0] = Math.min(b[0], lon); b[1] = Math.min(b[1], lat); b[2] = Math.max(b[2], lon); b[3] = Math.max(b[3], lat); }
    if (b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) return;
    polygons.push({ rings, box: b });
  };
  for (const f of features) {
    if (f.geometry.type === 'Polygon') add(f.geometry.coordinates as Ring[]);
    else if (f.geometry.type === 'MultiPolygon') for (const p of f.geometry.coordinates as Ring[][]) add(p);
  }
  if (!polygons.length) return null;
  return (lon, lat) => polygons.some((p) => lon >= p.box[0] && lon <= p.box[2] && lat >= p.box[1] && lat <= p.box[3]
    && p.rings.reduce((inside, r) => (inRing(r, lon, lat) ? !inside : inside), false));
}

/**
 * A water test over the BGT's water of the cells that are loaded (each cell's own tile, cut at its edge, so a point
 * just past a cell's edge is looked up in the neighbouring cell). A cell that is not loaded is not known. A loaded cell
 * without a water layer has no water near a quay wall when the tile server gives water at all (`served`: some tile
 * had the layer); otherwise it is not known (older tiles).
 */
export function bgtWaterTest(cells: Map<string, PublicSpaceCell>, served: boolean): WaterTest {
  return (lon, lat) => {
    const cell = cells.get(`${Math.floor(tileX(lon))}/${Math.floor(tileY(lat))}`);
    if (!cell) return null;
    if (cell.water) return inWaterAreas(cell.water, lon, lat);
    return served ? false : null;
  };
}

/** the box [west, south, east, north] of a cell, by its key */
export function cellBox(key: string): [number, number, number, number] {
  const [x, y] = key.split('/').map(Number);
  return [lonOf(x), latOf(y + 1), lonOf(x + 1), latOf(y)];
}

/** the keys of the eight cells around a cell */
export function neighbourKeys(key: string): string[] {
  const [x, y] = key.split('/').map(Number);
  const out: string[] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) out.push(`${x + dx}/${y + dy}`);
  return out;
}

/** an edge to test: its middle (lon/lat), its outward normal (metres, x east, y north), metres per degree */
interface Probe { mx: number; my: number; nx: number; ny: number; kx: number; ky: number }

/**
 * Which side of an edge is water, tried a little way out on both sides of its middle, then further out: EDGE_WATER
 * (the outside, or both sides) or EDGE_LAND (only the inside); null with `known` when there is no water either way,
 * null without when a point is not known.
 */
function sideOf(test: WaterTest, p: Probe): { side: number | null; known: boolean } {
  for (const d of [2, 5]) {
    const out = test(p.mx + (p.nx * d) / p.kx, p.my + (p.ny * d) / p.ky);
    const back = test(p.mx - (p.nx * d) / p.kx, p.my - (p.ny * d) / p.ky);
    if (out === null || back === null) return { side: null, known: false };
    if (out !== back) return { side: out ? EDGE_WATER : EDGE_LAND, known: true };
    if (out && back) return { side: EDGE_WATER, known: true };
  }
  return { side: null, known: true };
}

/**
 * Mark the side of each wall that is water: a wall goes down to the water only where the water is. Without it every
 * wall goes down on both sides, and one on the street side shows through the street.
 *
 * The BGT's water (`bgt`, from the tiles' water layer) decides first: the outside of an edge is water, or the inside
 * is, or both (a wall between two waters, as in a lock), or neither (the street on both sides). A shape with no BGT
 * water by any of its edges may stand in water the tile server leaves out (it keeps only the water near quay walls, so
 * a bridge over a ditch far from any quay has none): for such a shape, and for an edge the BGT cannot answer (a point
 * in a cell that is not loaded), the base map's water (`base`) decides, which is coarser and has gaps; where neither
 * knows, the wall goes down on both sides. Returns true when an edge could not be answered by the BGT because a
 * neighbouring cell was not loaded yet: marking the cell again later, with that neighbour, may change it.
 */
export function markWater(cell: PublicSpaceCell, bgt: WaterTest | null, base: WaterTest | null): boolean {
  let unsure = false;
  for (const shape of [...cell.quays, ...cell.bridges]) {
    // per edge: the outward normal in metres and the middle, or null for a seam or a point-like edge
    const probes: (Probe | null)[][] = shape.rings.map((ring, r) => {
      const edges = shape.edges[r];
      const n = ring.length / 2;
      const kx = M_PER_DEG * Math.cos((ring[1] * Math.PI) / 180), ky = M_PER_DEG;
      // the orientation of the ring: which side of an edge is outside the shape (for a hole: inside the hole)
      let a = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) a += (ring[j * 2] - ring[i * 2]) * (ring[j * 2 + 1] + ring[i * 2 + 1]);
      const outSign = (a > 0) === (r === 0) ? 1 : -1;
      const out: (Probe | null)[] = [];
      for (let i = 0; i < n; i++) {
        if (edges[i] === EDGE_SEAM) { out.push(null); continue; }
        edges[i] = EDGE_WALL;
        const j = (i + 1) % n;
        const dx = (ring[j * 2] - ring[i * 2]) * kx, dy = (ring[j * 2 + 1] - ring[i * 2 + 1]) * ky;
        const len = Math.hypot(dx, dy);
        if (len < 1e-3) { out.push(null); continue; }
        out.push({ mx: (ring[i * 2] + ring[j * 2]) / 2, my: (ring[i * 2 + 1] + ring[j * 2 + 1]) / 2, nx: (dy / len) * outSign, ny: (-dx / len) * outSign, kx, ky });
      }
      return out;
    });
    const sides = probes.map((ring) => ring.map((p) => (p && bgt ? sideOf(bgt, p) : { side: null, known: false })));
    const byBgt = sides.some((ring) => ring.some((s) => s.side === EDGE_WATER));
    probes.forEach((ring, r) => ring.forEach((p, i) => {
      if (!p) return;
      const s = sides[r][i];
      if (bgt && !s.known) unsure = true;
      // no water by this edge on either side, where the BGT knows: the street
      if (byBgt && s.known) { shape.edges[r][i] = s.side ?? EDGE_LAND; return; }
      const b = base ? sideOf(base, p).side : null;
      shape.edges[r][i] = b ?? (s.known ? EDGE_LAND : EDGE_WALL);
    }));
  }
  return unsure;
}

export class PublicSpaceData {
  private cells = new Map<string, Cell>();
  loading = 0;
  /** quay walls and bridge parts in the cells that are loaded now */
  quays = 0;
  bridges = 0;
  /** some tile had a water layer: the tile server gives the BGT's water (a cell without it has none near a quay) */
  water = false;

  /** onCell(key, cell) when a cell arrives; onCell(key, null) when it is dropped */
  constructor(private onCell: (key: string, cell: PublicSpaceCell | null) => void) {}

  /** ask for the cells that touch [west, south, east, north], the nearest to the centre first */
  update(view: [number, number, number, number], centre: [number, number]) {
    const x0 = Math.floor(tileX(view[0])), x1 = Math.floor(tileX(view[2]));
    const y0 = Math.floor(tileY(view[3])), y1 = Math.floor(tileY(view[1]));
    const cx = tileX(centre[0]), cy = tileY(centre[1]);
    const wanted: { x: number; y: number; d: number }[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) wanted.push({ x, y, d: Math.hypot(x + 0.5 - cx, y + 0.5 - cy) });
    wanted.sort((a, b) => a.d - b.d);
    const keep = new Set<string>();
    for (const t of wanted.slice(0, MAX_WANTED)) {
      const key = `${t.x}/${t.y}`;
      keep.add(key);
      if (!this.cells.has(key)) void this.load(key, t.x, t.y);
    }
    if (this.cells.size > MAX_KEPT) {
      const spare = [...this.cells.values()].filter((c) => !keep.has(c.key)).sort((a, b) => Math.hypot(b.x - cx, b.y - cy) - Math.hypot(a.x - cx, a.y - cy));
      for (const c of spare.slice(0, this.cells.size - MAX_KEPT)) this.drop(c);
    }
  }

  /** forget everything (switched off) */
  clear() {
    for (const c of [...this.cells.values()]) this.drop(c);
  }

  private drop(c: Cell) {
    c.abort.abort();
    this.quays -= c.quays;
    this.bridges -= c.bridges;
    this.cells.delete(c.key);
    this.onCell(c.key, null);
  }

  private async load(key: string, x: number, y: number) {
    const cell: Cell = { key, x, y, state: 'loading', abort: new AbortController(), quays: 0, bridges: 0 };
    this.cells.set(key, cell);
    this.loading++;
    try {
      // the plain address: open data, the tile server asks no token for it
      const res = await fetch(`${TILESERVER}/public_space/${Z}/${x}/${y}`, { signal: cell.abort.signal });
      if (!res.ok) throw new Error(`public_space ${res.status}`);
      const shapes = publicSpaceOfTile(new Uint8Array(await res.arrayBuffer()), x, y);
      if (this.cells.get(key) !== cell) return;
      cell.state = 'ready';
      if (shapes.water) this.water = true;
      cell.quays = shapes.quays.length;
      cell.bridges = shapes.bridges.length;
      this.quays += cell.quays;
      this.bridges += cell.bridges;
      this.onCell(key, shapes);
    } catch (err) {
      if (this.cells.get(key) !== cell) return;
      if (!String(err).includes('abort')) console.error(err);
      cell.state = 'error';
      // asked for again on a later view change
      setTimeout(() => { if (this.cells.get(key) === cell) this.cells.delete(key); }, 8000);
    } finally {
      this.loading--;
    }
  }
}
