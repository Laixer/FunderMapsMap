// "Rondkijken": the camera circles once around a point, at the pitch and zoom it has, and stops the moment the visitor
// touches the map. One full turn; nothing loops for ever, and a visitor who prefers reduced motion gets no movement.
import type { Map as MapLibreMap } from 'maplibre-gl';

export interface Orbit { stop(): void; readonly running: boolean }

const STOP_ON = ['dragstart', 'wheel', 'touchstart', 'mousedown', 'zoomstart', 'pitchstart'] as const;

/**
 * Turn the map once around `center` in `seconds`. `onEnd(finished)` is called once: true after the whole turn, false
 * when it was stopped. Programmatic movement does not stop it: only the visitor's own input does.
 */
export function startOrbit(map: MapLibreMap, center: [number, number], seconds = 24, onEnd: (finished: boolean) => void = () => {},
  /** moves the map itself for so many degrees round, instead of turning it around `center` */
  move?: (degrees: number) => void): Orbit {
  let running = true;
  let frame = 0;
  const from = map.getBearing();
  const started = performance.now();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const byVisitor = (e: { originalEvent?: unknown }) => { if (e.originalEvent) end(false); };
  const onKey = () => end(false);
  function end(finished: boolean) {
    if (!running) return;
    running = false;
    cancelAnimationFrame(frame);
    for (const name of STOP_ON) map.off(name, byVisitor);
    window.removeEventListener('keydown', onKey);
    onEnd(finished);
  }
  function step(now: number) {
    if (!running) return;
    const t = Math.min(1, (now - started) / (seconds * 1000));
    if (move) move(360 * ease(t)); else map.jumpTo({ center, bearing: from + 360 * ease(t) });
    if (t >= 1) end(true); else frame = requestAnimationFrame(step);
  }
  if (reduced) { queueMicrotask(() => end(false)); return { stop: () => end(false), get running() { return running; } }; }
  for (const name of STOP_ON) map.on(name, byVisitor);
  // a tick later: the key that asked for this ("R") is still on its way to the window, and must not stop it
  window.setTimeout(() => { if (running) window.addEventListener('keydown', onKey); }, 0);
  frame = requestAnimationFrame(step);
  return { stop: () => end(false), get running() { return running; } };
}
