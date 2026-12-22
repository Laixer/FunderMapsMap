// The 3D view, on a made-up tile written as PDOK writes its own (e2e/city3d.mjs): every building's model is there, whole
// (its walls and roof face outward, also where the file winds them inward), where our own data says it stands, and with
// its facts.   node e2e/models.mjs (map + stub running)
import { MAP, accept, browser, done, ok, page, post, started } from './lib.mjs'
import { city3d } from './city3d.mjs'

const b = await browser()
await post('/__reset')
const p = await page(b)
await city3d(p)
await p.goto(`${MAP}/map/voorbeeld-publiek?view=3d&debug`)
await accept(p, 15000)
await started(p)
await p.waitForFunction(() => window.__layer?.views.size && !window.__ctl.ui.status.busy, null, { timeout: 40000 }).catch(() => {})
const seen = await p.evaluate(() => {
  const c = window.__ctl, [view] = window.__layer?.views ?? []
  if (!view) return null
  const { tile } = view, [part] = tile.parts
  // six times the volume, which only comes out right when every triangle faces outward (y points south: negative)
  const { position: q, index } = part
  let volume = 0
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3]
    volume += q[a] * (q[b + 1] * q[c + 2] - q[b + 2] * q[c + 1]) - q[a + 1] * (q[b] * q[c + 2] - q[b + 2] * q[c]) + q[a + 2] * (q[b] * q[c + 1] - q[b + 1] * q[c])
  }
  const f = tile.features[210], box = [...part.featureBoxes.subarray(210 * 6, 211 * 6)]
  return { flat: c.flat, buildings: tile.buildings, volume: -volume / 6, id: f.id, height: f.ridgeHeight - f.groundLevel, box, middle: window.__layer.toLngLat((box[0] + box[3]) / 2, (box[1] + box[4]) / 2) }
})
ok(seen && !seen.flat && seen.buildings === 400, 'the tile\'s 400 buildings are there as 3D models', seen)
ok(seen && Math.abs(seen.volume / (400 * 18 * 14 * 9) - 1) < 0.01, '…each whole: every wall and roof faces outward', seen?.volume)
ok(seen?.id === '0344100000000210' && Math.abs(seen.height - 9) < 1e-3 && Math.abs(seen.box[5] - 9) < 0.05 && Math.abs(seen.box[2]) < 1e-3, 'a building: its pand number, 9 m high, standing on the street', seen)
// the same house as in the data tiles: 10 rows north of the first, in the middle column
const [lon, lat] = [5.1214 + 9 / (111320 * Math.cos((52.0907 * Math.PI) / 180)), 52.0907 + 7 / 111320]
ok(seen && Math.hypot((seen.middle[0] - lon) * 68400, (seen.middle[1] - lat) * 111320) < 1, '…where our own data has it, within a metre', seen?.middle)
// from straight above, so the middle of a roof is under the middle of its box
await p.evaluate(({ lon, lat }) => window.__ctl.map.jumpTo({ center: [lon, lat], zoom: 18, pitch: 0 }), { lon, lat })
await p.waitForTimeout(1500)
const hit = await p.evaluate(() => { const c = window.__ctl.map.getContainer(), h = window.__pick(c.clientWidth / 2, c.clientHeight / 2); return h && h.view.tile.features[h.feature].id })
ok(hit === '0344100000000210', 'the pointer over its roof finds that building', hit)
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('models')
