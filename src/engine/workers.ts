// A small pool of tile workers (tile-worker.ts, bundled by Vite); one request per tile.
import type { Frame } from './frame';
import type { LoadedTile } from './tiles';

interface Pending { resolve: (t: LoadedTile) => void; reject: (e: Error) => void }

export class TileWorkers {
  private workers: Worker[];
  private load: number[];
  private pending = new Map<number, Pending>();
  private next = 1;

  constructor(size: number) {
    this.workers = Array.from({ length: size }, () => new Worker(new URL('./tile-worker.ts', import.meta.url), { type: 'module' }));
    this.load = this.workers.map(() => 0);
    this.workers.forEach((w, i) => {
      w.onmessage = (e: MessageEvent) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        this.load[i]--;
        if (e.data.error) p.reject(new Error(e.data.error));
        else p.resolve(e.data.tile as LoadedTile);
      };
    });
  }

  request(url: string, frame: Frame, transform: number[] | null = null): Promise<LoadedTile> {
    const id = this.next++;
    const i = this.load.indexOf(Math.min(...this.load));
    this.load[i]++;
    this.workers[i].postMessage({ id, url, frame, transform });
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}
