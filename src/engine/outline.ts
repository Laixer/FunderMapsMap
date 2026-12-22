// The lines along one building: every edge where two of its faces meet at more than 20°, plus open edges. Only the
// selected and the hovered building have them, so they are made when a building becomes one (a fraction of a
// millisecond), not for every building of every tile.
import type { TilePart } from './tiles';

/** faces meeting at a sharper angle than this get a line (cos 20°) */
const CREASE = Math.cos((20 * Math.PI) / 180);

/** line segments (x, y, z per end), in the tile's local frame */
export function outlineOf(parts: TilePart[], feature: number): Float32Array {
  const out: number[] = [];
  for (const { position, index, featureTriStart, featureTris } of parts) {
    // per edge: its ends, the normal of its first face, how many faces it has, and whether two of them meet sharply.
    // A face has corners of its own (flat normals), so an edge is known by where it runs.
    const edges = new Map<string, { ends: [number, number]; normal: number[]; faces: number; sharp: boolean }>();
    const at = (v: number) => `${position[v * 3]},${position[v * 3 + 1]},${position[v * 3 + 2]}`;
    for (let k = featureTriStart[feature]; k < featureTriStart[feature + 1]; k++) {
      const t = featureTris[k] * 3;
      const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
      const ux = position[b * 3] - position[a * 3], uy = position[b * 3 + 1] - position[a * 3 + 1], uz = position[b * 3 + 2] - position[a * 3 + 2];
      const vx = position[c * 3] - position[a * 3], vy = position[c * 3 + 1] - position[a * 3 + 1], vz = position[c * 3 + 2] - position[a * 3 + 2];
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-9) continue;
      const normal = n.map((x) => x / len);
      for (const [p, q] of [[a, b], [b, c], [c, a]] as [number, number][]) {
        const from = at(p), to = at(q);
        if (from === to) continue;
        const key = from < to ? `${from} ${to}` : `${to} ${from}`;
        const e = edges.get(key);
        if (!e) edges.set(key, { ends: [p, q], normal, faces: 1, sharp: false });
        else {
          e.faces++;
          if (e.normal[0] * normal[0] + e.normal[1] * normal[1] + e.normal[2] * normal[2] < CREASE) e.sharp = true;
        }
      }
    }
    for (const { ends, faces, sharp } of edges.values()) if (faces === 1 || sharp) for (const v of ends) out.push(position[v * 3], position[v * 3 + 1], position[v * 3 + 2]);
  }
  return new Float32Array(out);
}
