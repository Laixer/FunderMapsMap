// Where the block of ground is not drawn, because it would stutter: the panel's own drawing of the layers is enough there.
// Known beforehand (no GPU, very little memory, a visitor who saves data), or found out the first time it rises: then
// remembered in this browser for a month.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { softwareRenderer } from '@/engine/gpu';

const KEY = 'fm-ground-weak';
const MONTH = 30 * 86400_000;
/** a frame longer than this (ms) is a missed one: under 30 a second */
const LATE = 34;

export function weakDevice(): boolean {
  // (?ground=3d draws it anyway: the checks run without a GPU)
  if (new URLSearchParams(location.search).get('ground') === '3d') return false;
  try { if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < MONTH) return true; } catch { /* private mode */ }
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (n.connection?.saveData || (n.deviceMemory ?? 8) <= 2 || n.hardwareConcurrency <= 2) return true;
  const gl = document.createElement('canvas').getContext('webgl2');
  const none = !gl || softwareRenderer(gl);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return none;
}

export function rememberWeak() {
  try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private mode */ }
}

/** Is it slow? More than a third of a second's worth of frames late: `slow` is called once. The first ones, when the drawing is prepared, do not count. */
export function isSlow(frames: number[]): boolean {
  const seen = frames.slice(4);
  return seen.length >= 20 && seen.filter((t) => t > LATE).length > seen.length / 3;
}

/** watches the frames while the block rises and the camera moves */
export class FrameWatch {
  constructor(map: MapLibreMap, slow: () => void) {
    const frames: number[] = [];
    let last = 0;
    const step = (now: number) => {
      // a page in the background gets no frames: that says nothing about the device
      if (document.visibilityState !== 'visible' || new URLSearchParams(location.search).get('ground') === '3d') return;
      if (last) frames.push(now - last);
      last = now;
      if (map.isMoving() || frames.length < 8) requestAnimationFrame(step);
      else if (isSlow(frames)) slow();
    };
    requestAnimationFrame(step);
  }
}
