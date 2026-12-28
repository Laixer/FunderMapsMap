// "Onder dit pand" (src/ground/), a trial that is off: a build without VITE_GROUND holds nothing of it. And its
// arithmetic, on a made-up square kilometre: reading a file, the layers in words, and that a pile is only a fact when its
// depth was recorded.   node e2e/ground.mjs (the build under test in dist-e2e; no browser)
import fs from 'node:fs'
import { done, ok } from './lib.mjs'
import { GroundSource, parseTile, toRd } from '../src/ground/tiles.ts'
import { factsOf, layersOf } from '../src/ground/facts.ts'

const dist = process.env.E2E_OUT ?? 'dist-e2e'
const scripts = fs.readdirSync(`${dist}/assets`).filter((f) => /\.m?js$/.test(f)).map((f) => fs.readFileSync(`${dist}/assets/${f}`, 'utf8'))
ok(scripts.length > 5 && !scripts.some((s) => s.includes('ground-pill') || s.includes('sampler3D uSoil') || s.includes('zo zou het kunnen zijn')), 'the build holds no code of the ground: the switch is off')

const [x, y] = toRd(5.38720621, 52.1551744)
ok(Math.hypot(x - 155000, y - 463000) < 0.01, 'Amersfoort is the origin of RD', [x, y])
const [rx, ry] = toRd(4.47159504, 51.92258195)
ok(Math.hypot(rx - 92016, ry - 437519) < 1, 'a known point in Rotterdam, right to a metre', [rx, ry])

// 40 layers of half a metre from NAP down: fill 1 m, clay 2 m with 0.5 m of peat in it, peat 3 m, clay 8 m, sand
const layers = 40, order = [[2, 0], [2, 2], [1, 1], [2, 2], [6, 1], [15, 2]]
const file = new Uint8Array(308 + 200 * layers)
file.set([...'GRD1'].map((c) => c.charCodeAt(0))); file.set([0, 0, layers, 0], 4)
for (let c = 0; c < 100; c++) file.set(c === 99 ? [255, 255, 255] : [0, 28, 28], 8 + c * 3)
let k = 0
for (const [n, soil] of order) for (let i = 0; i < n; i++, k++) for (let c = 0; c < 100; c++) {
  const at = (soil * 100 + c) * layers + k
  file[308 + (at >> 1)] |= 15 << (at & 1 ? 0 : 4)
}
const t = parseTile(file)
ok(t.top === 0 && t.layers === layers && t.soil[0] === 15 && t.soil[1 * 100 * layers + 4] === 15, 'a file is read back')
let refused = 0
for (const bad of [file.subarray(0, 400), new Uint8Array(500)]) try { parseTile(bad) } catch { refused++ }
ok(refused === 2, 'a short or foreign file is refused')

const index = { source: 'made up', tiles: [[92, 437]], margin: { metres: 2.7, share: 80 } }
globalThis.fetch = async (u) => (String(u).endsWith('index.json') ? Response.json(index) : new Response(file))
const src = new GroundSource('/ground')
ok((await src.covers(92016, 437519)) && !(await src.covers(93016, 437519)), 'covered inside its square kilometre only')
const col = await src.column(92016, 437519)
ok(col.surface === 0 && col.deepSand === -14 && col.soils[0] === 'fill' && col.soils[28] === 'sand', 'a column: surface, deep sand, soils from the top', col)
ok((await src.column(92950, 437950)) === null, 'a column without data is none')
const patch = await src.patch(92010, 437510, 92030, 437530)
ok(patch.nx === 3 && patch.ny === 3 && patch.nz === layers && patch.rgba[0] === 255, 'the columns around a place, past the edge a neighbour repeated', [patch.nx, patch.ny, patch.nz])

ok(JSON.stringify(layersOf(col, 0, 14).map((l) => [l.soil, l.from, l.to])) === '[["fill",0,1],["clay",1,3.5],["peat",3.5,6.5],["clay",6.5,14],["sand",14,22]]', 'the layers, half a metre of peat left out', layersOf(col, 0, 14))
const facts = (b) => factsOf(col, 0, b, index)
const wood = facts({ kind: 'wood', water: 1.4, tip: null })
ok(wood.headline === 'Eerst 14 meter veen en klei, dan pas zand' && wood.sandText === 'rond 14 m, meestal tussen 11 en 17 m', 'one sentence, and the sand with its range', wood)
ok(wood.piles === 'maybe' && wood.pilesText.includes('weten we niet') && wood.pilesText.includes('zo zou het kunnen zijn'), 'piles of an unknown length are said to be a guess')
ok(facts({ kind: 'wood', water: null, tip: 17.2 }).piles === 'known', 'a recorded depth is a fact')
ok(facts({ kind: null, water: null, tip: null }).piles === 'unknown' && facts({ kind: 'other', water: null, tip: null }).piles === 'unknown' && facts({ kind: 'shallow', water: null, tip: null }).piles === 'none', 'no piles are drawn when nobody knows, or when there are none')
done('ground')
