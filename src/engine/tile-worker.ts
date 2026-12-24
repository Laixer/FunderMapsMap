// Web Worker: fetches and converts 3D BAG tiles off the main thread, so panning never stalls on a big tile.
import { loadTile, transferables } from './tiles';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (msg: unknown, transfer?: Transferable[]) => void };

scope.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  try {
    const tile = await loadTile(msg.url, msg.frame, undefined, msg.transform ?? null);
    scope.postMessage({ id: msg.id, tile }, transferables(tile));
  } catch (err) {
    scope.postMessage({ id: msg.id, error: String(err) });
  }
};
