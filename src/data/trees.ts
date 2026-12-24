// The trees of the Netherlands as points: every standing tree of the BGT (Basisregistratie Grootschalige Topografie,
// PDOK, open data, CC0), from our tile server (source `trees`, one vector layer of points; the tile server keeps a
// copy of the BGT's trees up to date), per map cell (cells.ts). The BGT says where a tree stands, not how tall it is or
// what kind it is.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { latOf, lonOf } from './cells';

/**
 * The trees of one tile as lon/lat pairs. The tile server puts every tree in one tile only (a tree on the edge
 * between two belongs to one of them), so cells side by side never draw a tree twice. An empty tile has no bytes.
 */
export function treesOfTile(bytes: Uint8Array, x: number, y: number): Float64Array {
  if (!bytes.length) return new Float64Array(0);
  const layer = new VectorTile(new PbfReader(bytes)).layers.trees;
  if (!layer) return new Float64Array(0);
  const out: number[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    for (const part of f.loadGeometry()) for (const p of part) out.push(lonOf(x + p.x / f.extent), latOf(y + p.y / f.extent));
  }
  return new Float64Array(out);
}
