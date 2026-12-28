// Is the block of ground too much for this device? Judged by the frames while it rises (device.ts watches them).

/** a frame longer than this (ms) is a missed one: under 30 a second */
export const LATE = 34;

/** more than a third of the frames late; the first few, when the drawing is prepared, do not count, nor does a handful */
export function isSlow(frames: number[]): boolean {
  const seen = frames.slice(4);
  return seen.length >= 20 && seen.filter((t) => t > LATE).length > seen.length / 3;
}
