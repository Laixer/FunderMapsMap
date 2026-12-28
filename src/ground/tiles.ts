// The ground from TNO's GeoTOP, as small static files (tools/ground/make-tiles.py writes them and describes the format):
// blocks of 100 x 100 m and half a metre high, with per block the probability of each kind of soil. One file per square
// kilometre, some 4 kB. Plain arithmetic, no three.js: the drawing is engine/ground.ts, the words are facts.ts.

/** the kinds of soil in a file, in its order; sand (with gravel and shells) is what the four leave over */
export type Soil = 'fill' | 'peat' | 'clay' | 'loam' | 'sand';
export const SOILS: Soil[] = ['fill', 'peat', 'clay', 'loam', 'sand'];

/** metres, one block */
export const CELL = 100;
export const LAYER = 0.5;
const NONE = 255;

export interface GroundIndex {
  source: string;
  /** the square kilometres there are, south-west corner in RD kilometres */
  tiles: [number, number][];
  /** how far the deep sand of the model lay from the firm layer of soundings in this area, for this share (%) of them */
  margin?: { metres: number; share: number };
}

export interface GroundTile {
  /** the upper side of the first layer, m NAP */
  top: number;
  layers: number;
  /** per column: surface, first sand of 2 m, first such sand of the Pleistocene; layers under the top, 255 = none */
  heads: Uint8Array;
  /** fill, peat, clay, loam per column per layer, 0..15 */
  soil: Uint8Array;
}

/** one column of 100 x 100 m */
export interface Column {
  /** m NAP */
  surface: number;
  /** the upper side of the first sand of at least 2 m, and of the first such sand of the Pleistocene, m NAP */
  sand: number | null;
  deepSand: number | null;
  /** the upper side of `soils[0]`, m NAP; every layer is half a metre */
  top: number;
  /** metres per layer */
  step: number;
  soils: Soil[];
}

/** the columns around a place, as the 3D view needs them: four kinds of soil per block, 0..255 (sand is the rest) */
export interface Patch {
  /** RD of the south-west corner of the first column */
  x: number;
  y: number;
  nx: number;
  ny: number;
  nz: number;
  /** m NAP */
  top: number;
  rgba: Uint8Array;
}

/** longitude and latitude to RD New, metres (the usual polynomial, right to a metre or so: a block is a hundred) */
export function toRd(lon: number, lat: number): [number, number] {
  const f = 0.36 * (lat - 52.1551744), l = 0.36 * (lon - 5.38720621);
  return [
    155000 + 190094.945 * l - 11832.228 * f * l - 114.221 * f * f * l - 32.391 * l ** 3 - 0.705 * f - 2.34 * f ** 3 * l - 0.608 * f * l ** 3,
    463000 + 309056.544 * f + 3638.893 * l * l + 73.077 * f * f - 157.984 * f * l * l + 59.788 * f ** 3 + 0.433 * l - 6.439 * f * f * l * l,
  ];
}

export function parseTile(b: Uint8Array): GroundTile {
  if (b.length < 308 || String.fromCharCode(...b.subarray(0, 4)) !== 'GRD1') throw new Error('not a ground file');
  const layers = b[6];
  if (b.length !== 308 + 200 * layers) throw new Error('a ground file of the wrong length');
  const soil = new Uint8Array(400 * layers);
  for (let i = 0; i < soil.length; i++) { const v = b[308 + (i >> 1)]; soil[i] = i & 1 ? v & 15 : v >> 4; }
  return { top: (((b[4] | (b[5] << 8)) << 16) >> 16) / 2, layers, heads: b.slice(8, 308), soil };
}

async function gunzip(res: Response): Promise<Uint8Array> {
  const raw = new Uint8Array(await res.arrayBuffer());
  // a server that names the encoding has it unpacked by the browser already
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw;
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** the upper side of a layer, m NAP */
const level = (t: GroundTile, v: number) => (v === NONE ? null : t.top - v * LAYER);

export class GroundSource {
  private index: Promise<GroundIndex> | null = null;
  private tiles = new Map<string, Promise<GroundTile | null>>();
  /** bytes received, for the status line and the measurements */
  bytes = 0;
  private base: string;

  constructor(base: string) { this.base = base; }

  about(): Promise<GroundIndex> {
    return (this.index ??= fetch(`${this.base}/index.json`).then((r) => {
      if (!r.ok) throw new Error(`ground: ${r.status}`);
      return r.json() as Promise<GroundIndex>;
    }).catch((err) => { this.index = null; throw err; }));
  }

  /** is there a file for this place (RD metres)? */
  async covers(x: number, y: number): Promise<boolean> {
    const kx = Math.floor(x / 1000), ky = Math.floor(y / 1000);
    return this.about().then((a) => a.tiles.some((t) => t[0] === kx && t[1] === ky), () => false);
  }

  private async tile(kx: number, ky: number): Promise<GroundTile | null> {
    if (!(await this.covers(kx * 1000, ky * 1000))) return null;
    const key = `${kx}_${ky}`;
    let t = this.tiles.get(key);
    if (!t) {
      t = fetch(`${this.base}/${key}.grd`)
        .then(async (r) => {
          if (!r.ok) throw new Error(`ground: ${r.status}`);
          this.bytes += Number(r.headers.get('content-length') ?? 0);
          return parseTile(await gunzip(r));
        })
        .catch((err) => { console.error(err); this.tiles.delete(key); return null; });
      this.tiles.set(key, t);
    }
    return t;
  }

  /** the column a place stands on (RD metres), or null: not covered */
  async column(x: number, y: number): Promise<Column | null> {
    const kx = Math.floor(x / 1000), ky = Math.floor(y / 1000);
    const t = await this.tile(kx, ky);
    if (!t) return null;
    const c = Math.floor((y - ky * 1000) / CELL) * 10 + Math.floor((x - kx * 1000) / CELL);
    const surface = level(t, t.heads[c * 3]), soils: Soil[] = [];
    if (surface === null) return null;
    for (let k = t.heads[c * 3]; k < t.layers; k++) {
      let best = 4, most = 15;
      for (let s = 0; s < 4; s++) most -= t.soil[(s * 100 + c) * t.layers + k];
      for (let s = 0; s < 4; s++) { const v = t.soil[(s * 100 + c) * t.layers + k]; if (v > most) { most = v; best = s; } }
      soils.push(SOILS[best]);
    }
    return { surface, sand: level(t, t.heads[c * 3 + 1]), deepSand: level(t, t.heads[c * 3 + 2]), top: surface, step: LAYER, soils };
  }

  /** the columns that hold these corners (RD metres) and the ones next to them; a column without data repeats a neighbour */
  async patch(x0: number, y0: number, x1: number, y1: number): Promise<Patch | null> {
    const cx = Math.floor(x0 / CELL) - 1, cy = Math.floor(y0 / CELL) - 1;
    const nx = Math.floor(x1 / CELL) + 2 - cx, ny = Math.floor(y1 / CELL) + 2 - cy;
    const found: { i: number; j: number; t: GroundTile; c: number }[] = [];
    await Promise.all(Array.from({ length: nx * ny }, async (_, n) => {
      const i = n % nx, j = Math.floor(n / nx), kx = Math.floor((cx + i) / 10), ky = Math.floor((cy + j) / 10);
      const t = await this.tile(kx, ky), c = (cy + j - ky * 10) * 10 + (cx + i - kx * 10);
      if (t && t.heads[c * 3] !== NONE) found.push({ i, j, t, c });
    }));
    if (!found.length) return null;
    const top = Math.max(...found.map((f) => f.t.top)), bottom = Math.min(...found.map((f) => f.t.top - f.t.layers * LAYER));
    const nz = Math.round((top - bottom) / LAYER);
    const rgba = new Uint8Array(nx * ny * nz * 4);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const near = (f: { i: number; j: number }) => (f.i - i) ** 2 + (f.j - j) ** 2;
      const { t, c } = found.reduce((a, b) => (near(b) < near(a) ? b : a));
      const down = Math.round((top - t.top) / LAYER);
      for (let k = 0; k < nz; k++) {
        const from = Math.min(t.layers - 1, Math.max(0, k - down)), to = ((k * ny + j) * nx + i) * 4;
        for (let s = 0; s < 4; s++) rgba[to + s] = t.soil[(s * 100 + c) * t.layers + from] * 17;
      }
    }
    return { x: cx * CELL, y: cy * CELL, nx, ny, nz, top, rgba };
  }
}
