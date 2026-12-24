// Open data drawn in the 3D view from our tile server (the trees; the quay walls and bridges): asked per map cell around
// the view, one tile per cell, and kept while it is near.
import { mercatorX, mercatorY } from '@/engine/frame';
import { TILESERVER } from '@/config';

/**
 * Web-mercator zoom of the cells (about 380 m across here). One step coarser would halve the requests, but a tile's grid
 * (4096 across) would then be some 18 cm, against quay areas that are often only 30 to 50 cm wide.
 */
const Z = 16;
/** at most this many cells are asked for per view, the nearest first, and this many are kept */
const MAX_WANTED = 20;
const MAX_KEPT = 60;

export const cellX = (lon: number) => mercatorX(lon) * 2 ** Z;
export const cellY = (lat: number) => mercatorY(lat) * 2 ** Z;
export const lonOf = (x: number) => (x / 2 ** Z) * 360 - 180;
export const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;

interface Cell { key: string; x: number; y: number; abort: AbortController }

export class Cells<T> {
  private cells = new Map<string, Cell>();

  /**
   * `source`: the tile source; `read`: what a tile holds (an empty one has no bytes). onCell(key, what it holds) when a
   * cell arrives; onCell(key, null) when it is dropped.
   */
  constructor(private source: string, private read: (bytes: Uint8Array, x: number, y: number) => T, private onCell: (key: string, value: T | null) => void) {}

  /** ask for the cells that touch [west, south, east, north], the nearest to the centre first */
  update(view: [number, number, number, number], centre: [number, number]) {
    const x0 = Math.floor(cellX(view[0])), x1 = Math.floor(cellX(view[2]));
    const y0 = Math.floor(cellY(view[3])), y1 = Math.floor(cellY(view[1]));
    const cx = cellX(centre[0]), cy = cellY(centre[1]);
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
    this.cells.delete(c.key);
    this.onCell(c.key, null);
  }

  private async load(key: string, x: number, y: number) {
    const cell: Cell = { key, x, y, abort: new AbortController() };
    this.cells.set(key, cell);
    try {
      // the plain address: open data, the tile server asks no token for it
      const res = await fetch(`${TILESERVER}/${this.source}/${Z}/${x}/${y}`, { signal: cell.abort.signal });
      if (!res.ok) throw new Error(`${this.source} ${res.status}`);
      const value = this.read(new Uint8Array(await res.arrayBuffer()), x, y);
      if (this.cells.get(key) === cell) this.onCell(key, value);
    } catch (err) {
      if (this.cells.get(key) !== cell) return;
      if (!String(err).includes('abort')) console.error(err);
      // asked for again on a later view change
      setTimeout(() => { if (this.cells.get(key) === cell) this.cells.delete(key); }, 8000);
    }
  }
}
