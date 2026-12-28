// Made-up ground for the stand-in's city (e2e/stub.mjs): the files the map reads for "Ondergrond" (src/ground/tiles.ts), a few
// square kilometres around the middle of Utrecht. From the street (0.5 m under NAP) down: 1 m fill, 2 m clay, 3 m peat, 8 m
// clay, then sand: 14 m in all. Rule A of the model finds that sand, rule B none.
import { toRd } from '../src/ground/tiles.ts'

export const CENTER = [5.1214, 52.0907]
const LAYERS = 40, RUNS = [[2, 0], [4, 2], [6, 1], [16, 2], [12, 4]]

/** one file; `holes`: columns without data */
export function groundFile(holes = []) {
  const b = new Uint8Array(308 + 200 * LAYERS)
  b.set([71, 82, 68, 49, 0xff, 0xff, LAYERS, 0]) // 'GRD1', top -1 (half metres)
  for (let c = 0; c < 100; c++) b.set(holes.includes(c) ? [255, 255, 255] : [0, 28, 255], 8 + c * 3)
  let k = 0
  for (const [n, soil] of RUNS) for (let i = 0; i < n; i++, k++) if (soil < 4) for (let c = 0; c < 100; c++) {
    const at = (soil * 100 + c) * LAYERS + k
    b[308 + (at >> 1)] |= 15 << (at & 1 ? 0 : 4)
  }
  return b
}

const [X, Y] = toRd(...CENTER).map((v) => Math.floor(v / 1000))
/** index.json of 3 x 3 square kilometres; `empty`: the model has none of them */
export const groundIndex = (over = {}, empty = false) => {
  const bits = Buffer.alloc(2)
  if (!empty) { bits[0] = 0xff; bits[1] = 1 }
  return { source: 'Een verzonnen ondergrond', x: X - 1, y: Y - 1, w: 3, h: 3, tiles: bits.toString('base64'), held: 77,
    squares: [[Math.floor(X / 10), Math.floor(Y / 10), -2, 3, 40, 0]], ...over }
}

/** what the map's host answers under /ground/, null for what is not there. The set's name says what is the matter with it */
export function groundAnswer(path, set) {
  const m = /^\/ground\/([\w-]+)\/(index\.json|\d+_\d+\.grd)$/.exec(path)
  if (!m || m[1] !== set.release || set.release === 'stuk') return null
  if (m[2] !== 'index.json') return { type: 'application/octet-stream', body: Buffer.from(groundFile()) }
  const square = groundIndex().squares[0], over = { wijd: { squares: [[...square.slice(0, 2), -1, 10, 25, 0]] }, zinloos: { squares: [[...square.slice(0, 2), -4, 25, 25, 0]] }, ongezien: { squares: [] } }[set.release]
  return { type: 'application/json', body: JSON.stringify(groundIndex(over, set.release === 'leeg')) }
}
