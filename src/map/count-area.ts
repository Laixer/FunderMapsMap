// The area the legend counts: the data tiles that are loaded around the view. The legend says "… panden", and this
// draws where those buildings are: the outline of the loaded tiles, as one GeoJSON feature for a line layer.
// The outline is exact: a tile edge belongs to it when the tile across that edge is not loaded.

export interface TileXY { x: number; y: number }

const lonOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) => {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};

/** the boundary of a set of tiles at zoom `z`: every edge that has a loaded tile on one side only */
export function countAreaOutline(tiles: TileXY[], z: number): GeoJSON.Feature<GeoJSON.MultiLineString> {
  const loaded = new Set(tiles.map((t) => `${t.x}/${t.y}`));
  const has = (x: number, y: number) => loaded.has(`${x}/${y}`);
  const lines: [number, number][][] = [];
  const edge = (x1: number, y1: number, x2: number, y2: number) => lines.push([[lonOf(x1, z), latOf(y1, z)], [lonOf(x2, z), latOf(y2, z)]]);
  for (const { x, y } of tiles) {
    if (!has(x, y - 1)) edge(x, y, x + 1, y);          // north
    if (!has(x, y + 1)) edge(x, y + 1, x + 1, y + 1);  // south
    if (!has(x - 1, y)) edge(x, y, x, y + 1);          // west
    if (!has(x + 1, y)) edge(x + 1, y, x + 1, y + 1);  // east
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: joinEdges(lines) } };
}

/** chain edges that share an end into longer lines, so a dashed line does not restart at every tile corner */
function joinEdges(edges: [number, number][][]): [number, number][][] {
  const key = (p: [number, number]) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const at = new Map<string, number[]>();
  edges.forEach((e, i) => { for (const p of [e[0], e[1]]) { const k = key(p); at.set(k, [...(at.get(k) ?? []), i]); } });
  const used = new Array(edges.length).fill(false);
  const out: [number, number][][] = [];
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const line = [edges[i][0], edges[i][1]];
    for (const forward of [true, false]) {
      for (;;) {
        const end = forward ? line[line.length - 1] : line[0];
        // continue only where exactly one unused edge meets this end: at a corner where four tiles meet, stop
        const next = (at.get(key(end)) ?? []).filter((j) => !used[j]);
        if (next.length !== 1) break;
        const e = edges[next[0]];
        used[next[0]] = true;
        const other = key(e[0]) === key(end) ? e[1] : e[0];
        if (forward) line.push(other); else line.unshift(other);
      }
    }
    out.push(line);
  }
  return out;
}

/** the outline's extent, for words about the area: its size in whole square kilometres (at least 1) */
export function countAreaKm2(tiles: TileXY[], z: number): number {
  let m2 = 0;
  for (const { x, y } of tiles) {
    const w = lonOf(x + 1, z) - lonOf(x, z), h = latOf(y, z) - latOf(y + 1, z);
    const mid = ((latOf(y, z) + latOf(y + 1, z)) / 2) * (Math.PI / 180);
    m2 += w * 111_320 * Math.cos(mid) * h * 110_574;
  }
  return Math.max(1, Math.round(m2 / 1e6));
}
