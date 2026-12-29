// "Ondergrond" in the building panel (src/ground/): who gets it (a switch on the host: nobody, our own staff, every user;
// never a guest), what it says of a building from the answers the panel already has, the drawing of the layers without 3D,
// and the block of ground in the 3D view. The ground is made up (e2e/ground-files.mjs), the 3D buildings are
// e2e/city3d.mjs's.   node e2e/ground.mjs (map + stub running)
// First its arithmetic: reading a file, a place's column, the range, and when a device is too slow for the block.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { MAP, STUB, accept, browser, done, login, ok, page, post, started, stubLog } from './lib.mjs'
import { city3d } from './city3d.mjs'
import { CENTER, groundAnswer, groundFile } from './ground-files.mjs'
import { GroundSource, parseTile, toRd } from '../src/ground/tiles.ts'
import { isSlow } from '../src/ground/frames.ts'

const [ax, ay] = toRd(5.38720621, 52.1551744)
ok(Math.hypot(ax - 155000, ay - 463000) < 0.01, 'Amersfoort is the origin of RD', [ax, ay])
const [rx, ry] = toRd(4.47159504, 51.92258195)
ok(Math.hypot(rx - 92016, ry - 437519) < 1, 'a known point in Rotterdam, right to a metre', [rx, ry])
const t = parseTile(groundFile())
ok(t.top === -0.5 && t.layers === 40 && t.soil[0] === 15 && t.soil[1 * 100 * 40 + 6] === 15 && t.soil[1 * 100 * 40 + 5] === 0, 'a file is read back', [t.top, t.layers])
let refused = 0
for (const bad of [groundFile().subarray(0, 400), new Uint8Array(500)]) try { parseTile(bad) } catch { refused++ }
ok(refused === 2, 'a short or foreign file is refused')
{
  const real = globalThis.fetch, set = { for: 'staff', release: 'v1' }
  const host = (s, page = false) => { globalThis.fetch = async (u) => { const a = u.endsWith('switch.json') ? s && { type: 'application/json', body: JSON.stringify(s) } : groundAnswer(u, set); return a ? new Response(a.body, { headers: { 'content-type': a.type } }) : page ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 }) } }
  const off = async (s, page) => { host(s, page); return (await new GroundSource('/ground').switch()).for }
  ok((await off(null)) === 'off' && (await off(null, true)) === 'off' && (await off({ for: 'everybody', release: 'v1' })) === 'off' && (await off({ for: 'staff', release: '../x' })) === 'off' && (await off(set)) === 'staff',
    'no switch, the page instead of one, or one that makes no sense: off')
  host(set)
  const src = new GroundSource('/ground'), [x, y] = toRd(...CENTER), c = await src.column(x, y), m = await src.margin(x, y)
  ok(c.surface === -0.5 && c.sand[0] === -14.5 && c.sand[1] === null && c.soils[0] === 'fill' && c.soils[28] === 'sand', 'a column: its surface, the firm sand by both rules, its soils from the top', c)
  ok(m.from === -2 && m.to === 3 && m.rule === 0 && m.held === 77 && (await src.margin(x + 20000, y)) === null, 'the range of its region, none where nothing was checked', m)
  ok((await src.column(x + 5000, y)) === null, 'outside the model: no column')
  const p = await src.patch(x, y, x + 20, y + 20)
  ok(p.nx >= 3 && p.ny >= 3 && p.nz === 40 && p.rgba[0] === 255 && p.rgba.length === p.nx * p.ny * 40 * 4, 'the columns around a place, for the 3D view', [p.nx, p.ny, p.nz])
  globalThis.fetch = real
}
const frames = (...runs) => runs.flatMap(([n, ms]) => Array(n).fill(ms))
ok(!isSlow(frames([60, 17])) && !isSlow(frames([4, 300], [60, 17])) && !isSlow(frames([50, 17], [15, 60])) && isSlow(frames([30, 17], [30, 45])) && isSlow(frames([24, 90])) && !isSlow(frames([10, 200])),
  'too slow: more than a third of the frames under 30 a second, not the first ones and not a handful')

const PAND = '0344100000000210', LINK = `/map/eigen-kaart/building/${PAND}`
const b = await browser()
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const text = async (p, sel = 'aside.bp .body') => ((await p.locator(sel).first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
const row = (p) => p.getByRole('button', { name: /^Ondergrond/ })
const calls = async () => (await stubLog()).api.filter((c) => /\/analysis$/.test(c)).length
const WOOD = { analysis: { foundation_type: 'wood', foundation_type_reliability: 'cluster', recovery_type: null } }
/** a user's page on the building, its main view shown */
async function user(link = LINK, opts = {}, view = 'flat') {
  const p = await page(b, opts)
  if (view !== 'flat') await city3d(p)
  await login(p, `${link}?view=${view.split('&')[0]}&debug${view.includes('&') ? view.slice(view.indexOf('&')) : ''}`)
  await p.locator('aside.bp .way, aside.bp h3').first().waitFor({ timeout: 40000 }).catch(() => {})
  await p.waitForTimeout(500)
  return p
}

// ---- who gets it ----
await post('/__reset')
{
  const p = await user(`${LINK}/ground`)
  ok((await row(p).count()) === 0 && (await p.locator('aside.bp .tiles').count()) === 1, 'without a switch on the host there is no "Ondergrond", and a link to it opens the building as before')
  ok((await stubLog()).ground.join() === '/ground/switch.json' && p.errors.length === 0, '…with one question to the host and no script errors', [(await stubLog()).ground, p.errors])
  await p.context().close()
  const seen = []
  for (const s of [{ for: 'off' }, { for: 'staff' }, { for: 'staff', staff: true }, { for: 'users' }]) {
    await post('/__ground', s)
    const q = await user()
    seen.push((await row(q).count()) ? (await row(q).innerText()).replace(/\s+/g, ' ') : '-')
    await q.context().close()
  }
  ok(seen.join() === '-,-,Ondergrond proef,Ondergrond', 'the switch: off, staff only (nobody else sees it), our own staff (called a trial), every user', seen)
  await post('/__reset'); await post('/__ground', { for: 'users' })
  const g = await page(b)
  await g.goto(`${MAP}/map/voorbeeld-publiek/building/${PAND}/ground?view=flat`)
  await accept(g, 15000); await g.waitForTimeout(3000)
  ok((await stubLog()).ground.length === 0 && (await g.locator('aside.bp').count()) === 0, 'a guest gets nothing of it, and nothing is asked')
  await g.context().close()
}

// ---- in words, without the 3D view (this browser has no GPU, as an old phone has none that will do) ----
await post('/__reset'); await post('/__ground', { for: 'staff', staff: true }); await post('/__panel', WOOD)
for (const [name, opts] of [['a computer', {}], ['a phone', PHONE]]) {
  await post('/__reset'); await post('/__ground', { for: 'staff', staff: true }); await post('/__panel', WOOD)
  const p = await user(LINK, opts)
  const scripts = []
  p.on('request', (r) => { if (/\/assets\/.*\.js/.test(r.url())) scripts.push(r.url()) })
  await row(p).click()
  await p.locator('aside.bp .words.lead').waitFor({ timeout: 15000 })
  const s = await text(p)
  ok(s.includes('Eerst ongeveer 14 meter, vooral veen en klei, dan pas zand.') && s.includes('Rond 14 m, meestal tussen 12 en 17 m'), `on ${name}: one sentence, and the sand with its range`, s)
  ok(/Ophoging 0–1 m Klei 1–3 m Veen 3–6 m Klei 6–14 m Zand vanaf 14 m/.test(s), '…the layers with their depths', s)
  ok(s.includes('1,62 m onder maaiveld') && s.includes('Houten paalfundering') && s.includes('Afgeleid') && s.includes('Paalpunt Niet bekend'), '…groundwater, foundation type and how sure that is, as in the other views', s)
  ok(s.includes('ruim drie van de vier openbare sonderingen') && s.includes('geen meting bij dit pand') && s.includes('Een verzonnen ondergrond'), '…how good the model is there, that it is no measurement, and the source', s)
  ok((await calls()) === 1, '…and the analysis, a billed call, is not asked again', await calls())
  await p.waitForTimeout(1500)
  ok(!scripts.some((u) => /three|engine3d/.test(u)) && (await p.evaluate(() => window.__ctl.flat && !window.__ctl.ui.ground.up)), '…the 3D engine is not fetched and the map stays 2D', scripts)
  ok((await p.evaluate(() => document.activeElement?.textContent)) === 'Ondergrond' && new URL(p.url()).pathname.endsWith('/ground'), '…the heading has the focus and the address names the view', [await p.evaluate(() => document.activeElement?.outerHTML?.slice(0, 80)), p.url()])
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'))
  for (const dark of [false, true]) {
    if (dark) await p.evaluate(() => window.__ctl.toggleMode())
    await p.waitForTimeout(500)
    const broken = await p.evaluate(async () => (await window.axe.run(document.querySelector('aside.bp'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } })).violations.map((v) => `${v.id}: ${v.nodes[0].target}`))
    ok(broken.length === 0, `…no accessibility rule broken (${dark ? 'the other look' : 'first look'})`, broken)
  }
  await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  ok((await p.locator('aside.bp .tiles').count()) === 1 && !new URL(p.url()).pathname.endsWith('/ground'), '…Escape goes back to the building')
  ok(p.errors.length === 0, '…no script errors', p.errors)
  await p.context().close()
}

// ---- what is said of the piles ----
{
  const sample = (type, year, nap) => ({ inquiries: [{ id: 5, document_name: 'x', type, document_date: `${year}-02-01` }], inquiry_samples: [{ id: 1, inquiry_id: 5, address: 'A1', pile_tip_level: nap }] })
  const none = { inquiries: [], inquiry_samples: [] }
  const is = (type, reliability, more = {}) => ({ foundation_type: type, foundation_type_reliability: reliability, recovery_type: null, ground_level: -0.4, ...more })
  const CASES = [
    ['a worked-out type is said to be one', { analysis: is('wood', 'indicative'), report: none }, 'Dat dit pand op palen staat is een inschatting. Hoe diep ze gaan is niet bekend. Ze zijn getekend tot in het zand: zo zou het kunnen zijn.'],
    ['an established type, the depth still a guess', { analysis: is('concrete', 'established'), report: none }, 'DE PALEN Hoe diep ze gaan is niet bekend. Ze zijn getekend tot in het zand: zo zou het kunnen zijn.'],
    ['a depth from archive papers is a design', { analysis: is('wood', 'established'), report: sample('archive_research', 1968, -16.4) }, 'Paalpunt 16 m onder de straat DE PALEN De diepte komt uit een archiefonderzoek uit 1968. Zulke stukken geven meestal het ontwerp, niet een meting.'],
    ['a depth from a foundation research', { analysis: is('wood', 'established'), report: sample('foundation_research', 2019, -17.6) }, 'Paalpunt 17,2 m onder de straat DE PALEN De diepte komt uit een funderingsonderzoek uit 2019. Hoeveel palen'],
    ['an empty box of an old form is no depth', { analysis: is('wood', 'established'), report: sample('archive_research', 1968, 0) }, 'Paalpunt Niet bekend'],
    ['no piles, probably', { analysis: is('no_pile', 'indicative'), report: none }, 'Dit pand staat waarschijnlijk niet op palen. Er zijn er dus geen getekend.'],
    ['a repaired foundation', { analysis: is('wood', 'established', { recovery_type: 'table' }), report: sample('foundation_research', 2019, -17.6) }, 'De fundering is hersteld (tafelfundering). Hoe de palen er nu bij staan is niet bekend, dus ze zijn niet getekend.'],
    ['an unknown foundation', { analysis: is(null, null), report: none }, 'Op wat voor palen dit pand staat is niet bekend. Er zijn er dus geen getekend.'],
  ]
  const p = await user()
  for (const [name, answers, want] of CASES) {
    await post('/__panel', answers)
    await p.goto(`${MAP}${LINK}/ground?view=flat&debug`)
    await p.locator('aside.bp .words.lead').waitFor({ timeout: 20000 }).catch(() => {})
    await p.waitForFunction(() => !document.querySelector('aside.bp .words.wait'), null, { timeout: 8000 }).catch(() => {})
    await p.waitForTimeout(500)
    const s = await text(p)
    ok(s.replace(/de palen/i, 'DE PALEN').includes(want), `the piles: ${name}`, s)
  }
  await post('/__panel', WOOD)
  for (const [set, name, want] of [
    ['leeg', 'a place the model does not have yet', 'Voor deze plek heeft het landelijke ondergrondmodel nog geen gegevens.'],
    ['wijd', 'a region with a wide range', 'Stevig zand begint hier ergens tussen 13 en 24 meter diep. Preciezer kan het model het hier niet zeggen.'],
    ['zinloos', 'a region where the model is no use', 'Waar stevig zand begint, kan het model hier niet zeggen.'],
    ['ongezien', 'a region that was not checked', 'is het model niet met sonderingen nagekeken'],
    ['stuk', 'files that are not there', 'De ondergrond kon niet geladen worden.'],
  ]) {
    await post('/__ground', { for: 'staff', staff: true, release: set })
    await p.goto(`${MAP}${LINK}/ground?view=flat&debug`)
    await p.getByText('Ondergrond', { exact: true }).waitFor({ timeout: 20000 }).catch(() => {})
    await p.waitForTimeout(1500)
    const s = await text(p)
    ok(s.includes(want), `the model: ${name}`, s)
    if (set === 'zinloos') ok(s.includes('Stevig zand Niet te zeggen') && s.includes('Ze zijn dus niet getekend.'), '…then no depth, and no piles', s)
  }
  await p.context().close()
}

// ---- the block of ground in the 3D view (?ground=3d: also without a GPU) ----
await post('/__reset'); await post('/__ground', { for: 'staff', staff: true }); await post('/__panel', WOOD)
const state = (p) => p.evaluate(() => { const c = window.__ctl, l = window.__layer; return { up: c.ui.ground.up, lift: Math.round(l?.sinkScale ?? 0), block: !!l?.guest, flat: c.flat, kept: localStorage.getItem('fm-view'), chosen: !!(c.selected || c.flatSelected), folded: document.querySelector('.panel').classList.contains('collapsed'),
  words: [...document.querySelectorAll('.gl')].map((e) => e.textContent).join('|'), names: c.map.getStyle().layers.filter((x) => x.type === 'symbol' && x.layout?.visibility === 'none').length } })
const risen = (p) => p.waitForFunction(() => { const c = window.__ctl; return c.ui.ground.up && !c.map.isMoving() && window.__layer.sinkScale > 20 }, null, { timeout: 90000 }).then(() => true, () => false)
{
  const p = await user(LINK, {}, '3d&ground=3d')
  await row(p).click()
  ok(await risen(p), 'in 3D the ground comes up under the building')
  const s = await state(p)
  ok(s.block && s.folded && s.words === 'Klei|Veen|Klei|Zand|Zand 12–17 m|Grondwater|Zo zou het kunnen zijn', '…with the names of its layers, the range of the sand, the water, and that the piles are a guess; the layer panel folds', s)
  ok(await p.evaluate(() => document.querySelector('.ground-labels').getAttribute('aria-hidden')) === 'true', '…its words are left out for a screen reader: the panel says the same')
  await p.mouse.click(300, 600); await p.waitForTimeout(400)
  ok((await state(p)).chosen, '…a click on the map does not choose another building meanwhile')
  const turned = await p.evaluate(async () => { const m = window.__ctl.map, b = m.getBearing(); document.querySelector('aside.bp [aria-label="Rondkijken"]').click(); await new Promise((r) => setTimeout(r, 6000))
    const l = window.__layer, a = (await window.__ctl.ground).lift, q = l.screenOf(a.x, a.y, 10), on = window.__ctl.ui.orbiting; document.querySelector('aside.bp [aria-label="Rondkijken"]').click(); return { turned: Math.abs(m.getBearing() - b) > 1, on, seen: !!q && q[0] > 0 && q[0] < 1280 && q[1] > 0 && q[1] < 820, off: window.__ctl.ui.orbiting } })
  ok(turned.turned && turned.on && turned.seen && !turned.off, '…"Rondkijken" goes around the block, and stops when asked', turned)
  if (process.env.E2E_SHOT) await p.screenshot({ path: process.env.E2E_SHOT })
  await p.getByRole('button', { name: 'Terug naar pandinformatie' }).click()
  await p.waitForFunction(() => !window.__layer.guest, null, { timeout: 60000 }).catch(() => {})
  const back = await state(p)
  ok(!back.up && !back.block && back.lift === 0 && !back.folded && back.words === '' && back.chosen, 'back in the panel: the block is gone, the houses stand where they stood, the layer panel is open again', back)
  ok((await calls()) === 1 && p.errors.length === 0, '…one analysis call in all, no script errors', [await calls(), p.errors])
  // closing the panel puts it away too
  await row(p).click(); await risen(p)
  await p.locator('aside.bp').getByRole('button', { name: 'Sluiten' }).click()
  await p.waitForFunction(() => !window.__layer.guest, null, { timeout: 60000 }).catch(() => {})
  const shut = await state(p)
  ok(!shut.up && !shut.block && !shut.chosen, 'closing the panel puts the block away', shut)
  await p.context().close()
}
{
  await post('/__reset'); await post('/__ground', { for: 'staff', staff: true }); await post('/__panel', WOOD)
  // a device that does not raise it by itself: only when asked in so many words
  const q = await page(b, PHONE)
  await city3d(q)
  await login(q, `${LINK}/ground?debug`)
  await q.locator('aside.bp .words.lead').waitFor({ timeout: 30000 }); await q.waitForTimeout(1500)
  const waits = await state(q)
  await q.getByRole('button', { name: 'Toon in 3D op de kaart' }).tap()
  ok(!waits.up && waits.flat && (await risen(q)) && (await q.getByRole('button', { name: 'Toon in 3D op de kaart' }).count()) === 0 && q.errors.length === 0, 'a device that is no good for it keeps to the drawing in the panel, until the visitor asks', [waits, q.errors])
  await q.context().close()
  await post('/__reset'); await post('/__ground', { for: 'staff', staff: true }); await post('/__panel', WOOD)
  const p = await page(b, { ...PHONE, reducedMotion: 'reduce' })
  await city3d(p)
  await login(p, `${LINK}?debug&ground=3d`)
  await started(p)
  await row(p).waitFor({ timeout: 30000 })
  ok((await state(p)).flat, 'a phone starts in 2D')
  await row(p).tap()
  const up = await risen(p)
  const s = await state(p)
  ok(up && !s.flat && s.kept === null && s.block, '…the 3D view is borrowed for the block, without keeping it as the visitor\'s choice', s)
  ok((await calls()) === 1 && (await p.locator('aside.bp').count()) === 1, '…the panel stays, and nothing is asked again', await calls())
  await p.getByRole('button', { name: 'Terug naar pandinformatie' }).tap()
  await p.waitForFunction(() => window.__ctl.flat && window.__ctl.flatSelected, null, { timeout: 60000 }).catch(() => {})
  const back = await state(p)
  ok(back.flat && back.chosen && back.kept === null && (await p.locator('aside.bp .tiles').count()) === 1 && (await calls()) === 1, '…and given back: 2D, the same building chosen, its panel open', [back, await calls()])
  ok(p.errors.length === 0, '…no script errors', p.errors)
  await p.context().close()
}
await post('/__reset')
await b.close()
done('ground')
