// "Wat als" is not in a public mapset (#97), for a guest and for a logged-in user: no part of the panel, a link's sim= is
// dropped, "Vraag de kaart" does not switch it on, and a simulation that is on ends when a public mapset opens. In the
// user's own mapset it is there.   node e2e/sim.mjs (map + stub running)
// The stand-in has no 3D models, so a mode is set by hand where one has to be on.
// First "Hoosbui"'s arithmetic (src/map/flood.ts) against examples worked out by hand; its panel comes last.
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'
import { city3d } from './city3d.mjs'
import { RAIN, REACH, WATER_CLASSES, fillLevel, netMm, rainIn, sewerMm, waterAt, waterClass, waterWords } from '../src/map/flood.ts'

const near = (a, b) => Math.abs(a - b) < 1e-9
ok(JSON.stringify(RAIN.map((r) => [r.mm, sewerMm(r), netMm(r)])) === '[[20,20,0],[30,20,10],[36,15,21],[70,40,30],[140,40,100]]', 'net rain per event: the rain minus 20 mm an hour', RAIN.map(netMm))
// flat ground: 30 mm stands 3 cm deep everywhere
ok(near(fillLevel([1, 1, 1, 1], 0.03), 1.03), 'flat ground: the level is the net rain itself')
// two halves, one a metre lower: 30 mm over both is 6 cm in the low one
ok(near(fillLevel([0, 1], 0.03), 0.06), 'half the ground a metre lower: twice as deep there')
// 0, 2 and 10 cm with 30 mm: 9 cm in all; 2 of them fill the first to 2 cm, the other 7 rise over two: 2 + 3.5 = 5.5 cm
ok(near(fillLevel([0, 0.02, 0.1], 0.03), 0.055), 'steps of 2 and 10 cm: 5.5 cm, below the third')
// the same ground with 100 mm: 30 cm + 12 cm of ground over three: 14 cm, over all of them
ok(near(fillLevel([0, 0.02, 0.1], 0.1), 0.14), '…and with 100 mm 14 cm, over all three')
ok(fillLevel([-1.2, 0, 3], 0) === -1.2, 'no net rain: the level stays at the lowest ground')
// 40 equal ones and a pit of 5 m: the pit counts as the lowest fifth percentile, so 30 mm is still 3 cm
ok(near(fillLevel([-5, ...Array(40).fill(0)], 0.03), 0.03), 'one wrong height does not drink all the water')
ok(waterClass(-0.46) === 0 && waterClass(-0.45) === 1 && waterClass(-0.051) === 1 && waterClass(-0.05) === 2 && waterClass(0) === 2 && waterClass(0.001) === 3 && waterClass(0.049) === 3 && waterClass(0.35 - 0.3) === 4,
  'the limits of the five classes, at a threshold of 5 cm')
ok(waterClass(0.05, 0.2) === 2 && waterClass(0.1, 0.2) === 3 && waterClass(0.2, 0.2) === 4 && waterClass(-0.31, 0.2) === 0, '…and at a measured threshold of 20 cm: water on the street more than 10 cm under it is class C')
{
  // four buildings close together at 0, 0.02, 0.10 and 0.60 m, and one far away on its own ground
  const all = [0, 0.02, 0.1, 0.6].map((g, i) => ({ x: i * 10, y: 0, g })).concat({ x: 40 + 2 * REACH, y: 0, g: -3 })
  const at = (net) => [...waterAt(all, 5, { net })]
  // bui 08, net 0: the level is 0, so 0, -2, -10 and -60 cm: C, C, B, A; the lone one at its own ground: C
  ok(at(0).map((w) => WATER_CLASSES[waterClass(w)].letter).join('') === 'CCBAC' && at(0).every((w) => w <= 0), 'bui 08: no net rain, nobody has water at the front', at(0))
  // 30 mm over four is 12 cm: 12 + 0 + 2 + 10 = 24 over three = 8 cm < 10, so two: (12 + 2) / 2 = 7 cm
  const w = at(0.03)
  ok(near(w[0], 0.07) && near(w[1], 0.05) && near(w[2], -0.03) && near(w[3], -0.53) && near(w[4], 0.03) && w.map((x) => WATER_CLASSES[waterClass(x)].letter).join('') === 'EECAD', 'the 100-year event: 7 cm of water in the low corner, by hand', w)
  ok([...waterAt(all, 1, { rise: 0.3 })][0] === 0.3, 'the own water level: that much above the lowest ground')
  const many = Array.from({ length: 5000 }, (_, i) => ({ x: (i % 71) * 17, y: Math.floor(i / 71) * 17, g: ((i * 7919) % 100) / 100 }))
  const t = performance.now(); waterAt(many, 3500, { net: 0.03 }); const ms = performance.now() - t
  console.log(`     3,500 buildings: ${Math.round(ms)} ms`)
  ok(ms < 1500, 'a city centre in a moment', ms)
}
ok(waterWords(0.034) === '3 cm water aan de gevel' && waterWords(0.004) === 'minder dan 1 cm water aan de gevel' && waterWords(-0.12) === 'gevel droog, waterpeil 12 cm onder het maaiveld' && waterWords(0) === 'gevel droog, waterpeil net op of onder het maaiveld', 'the water at a building in words')
ok(['een bui van eens per 100 jaar', 'bui 09', 'Bui 8 graag', '140 mm regen', 'de stresstest', '1x per 1.000 jaar', '30 cm water', 'eens per 50 jaar', '10 cm van een bui'].map(rainIn).join() === 't100,t5,t2,t1000,t100,t1000,,,',
  'the event a question names, and none when it names none')

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

const card = (p) => p.locator('section.sim').count()
const state = (p) => p.evaluate(() => { const c = window.__ctl; return { mode: c.ui.sim.mode, notice: c.ui.notice, flat: c.ui.flat, mapset: c.ui.mapset?.id, waiting: !!c.linkSim, sim: new URLSearchParams(location.search).get('sim') } })
const off = (s) => s.mode === 'off' && !s.waiting && s.sim === null && !s.notice

// ---- a guest: no "Wat als" in the panel or through a link, in 3D and 2D, on a computer and a phone ----
for (const [name, opts] of [['a computer', {}], ['a phone', PHONE]]) for (const view of ['3d', 'flat']) {
  const p = await page(b, opts)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=${view}&debug&sim=flood:30`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2000)
  const s = await state(p)
  ok((await card(p)) === 0 && !(await p.locator('aside.panel').innerText()).includes('Wat als') && s.flat === (view === 'flat'), `a guest, ${name}, ${view}: no "Wat als" in the panel`)
  ok(off(s), `…the link's simulation is not on, waits for nothing, and is out of the address`, s)
  await p.evaluate(() => window.__ctl.setSim('flood'))
  ok((await state(p)).mode === 'off', '…and nothing else switches it on')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user: in the own mapset, not in the public one ----
{
  const p = await page(b)
  await login(p, '/map/eigen-kaart?view=3d&debug')
  await accept(p, 3000)
  await started(p)
  await p.locator('section.sim').waitFor({ timeout: 10000 }).catch(() => {})
  ok((await card(p)) === 1 && (await p.locator('section.sim [role="radio"]').count()) === 4, 'a user in the own mapset: "Wat als" is there, with its four modes')
  await p.evaluate(() => { window.__ctl.ui.sim.mode = 'flood'; window.__ctl.scheduleLink() })
  await p.waitForTimeout(500)
  ok((await state(p)).sim?.startsWith('flood'), '…a simulation that is on is in the address', await state(p))
  await p.getByLabel('Kaartbundel', { exact: true }).selectOption({ label: 'Voorbeeld publiek' })
  await accept(p, 8000)
  await p.waitForTimeout(800)
  let s = await state(p)
  ok(s.mapset === 'voorbeeld-1' && off(s) && (await card(p)) === 0, 'on to a public mapset: the simulation is off, out of the address, and "Wat als" is gone', s)

  // the chat, in the public mapset
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press('v')
  await p.locator('#ask-input').fill('Laat een hoosbui zien')
  await p.locator('#ask-input').press('Enter')
  await p.waitForFunction(() => !window.__ctl.ui.ask.busy && window.__ctl.ui.ask.messages.length === 2, null, { timeout: 15000 }).catch(() => {})
  const said = await p.locator('#ask-card .msg.bot').last().innerText()
  s = await state(p)
  ok(off(s) && said.includes('“Wat als” is er niet in een openbare kaartbundel.') && !said.includes('Ik zet de hoosbui aan'), '"Vraag de kaart" does not switch it on, and says why', { said, s })
  await p.locator('#ask-input').press('Escape')

  await p.getByLabel('Kaartbundel', { exact: true }).selectOption({ label: 'Gemeente Voorbeeld' })
  await p.locator('section.sim').waitFor({ timeout: 8000 }).catch(() => {})
  ok((await card(p)) === 1 && (await p.getByRole('radio', { name: 'Nu', exact: true, checked: true }).count()) === 1, 'back in the own mapset: "Wat als" again, at "Nu"')

  // Back and Forward cross the mapsets too
  await p.evaluate(() => { window.__ctl.ui.sim.mode = 'sink' })
  await p.goBack()
  await p.waitForTimeout(1200)
  s = await state(p)
  ok(s.mapset === 'voorbeeld-1' && off(s) && (await card(p)) === 0, 'Back to the public mapset: the simulation ends too', s)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user opens a link with a simulation: the public mapset drops it, the own one keeps it ----
{
  const p = await page(b)
  await login(p, '/map/voorbeeld-publiek?view=flat&debug&sim=under:-40')
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(800)
  ok(off(await state(p)), 'a user on a public mapset\'s link with a simulation: not on, no note, out of the address', await state(p))
  await p.goto(`${MAP}/map/eigen-kaart?view=flat&debug&sim=under:-40`)
  await started(p)
  await p.waitForTimeout(800)
  const s = await state(p)
  ok(s.sim === 'under:-40' && s.notice.includes('zet 3D-panden aan'), 'in the own mapset the link works as before', s)
  await p.evaluate(() => window.__ctl.openMapset('voorbeeld-publiek'))
  await p.waitForTimeout(800)
  ok(off(await state(p)), '…and one still waiting for the 3D view is dropped by a public mapset', await state(p))
  await p.context().close()
}

// ---- "Hoosbui" in the own mapset: made-up ground in place of the 3D models ----
for (const [name, opts] of [['a computer', { viewport: { width: 1280, height: 1100 } }], ['a phone', PHONE]]) {
  const p = await page(b, opts)
  await login(p, '/map/eigen-kaart?view=3d&debug')
  await accept(p, 3000)
  await started(p)
  await p.waitForFunction(() => window.__ctl.layer && window.__ctl.data.buildings.length > 0, null, { timeout: 20000 })
  if (opts.isMobile) await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.evaluate(() => {
    const c = window.__ctl
    // the camera's move would ask for the 3D models again, and go back to blocks without them
    c.updateTiles = async () => {}
    c.flat = false
    c.ready3d = async () => true
    // 24 buildings of the stand-in close together: 12 at 0 m, 6 at 0.02 m, 6 at 1 m
    const features = c.data.buildings.slice(0, 24).map((x, i) => ({ id: String(x.id), groundLevel: i < 12 ? 0 : i < 18 ? 0.02 : 1 }))
    const entry = { view: { tile: { features } } }
    c.featuresNear = () => features.map((_, f) => ({ entry, f, x: f * 4, y: 0, d: f }))
  })
  await p.getByRole('radio', { name: 'Hoosbui', exact: true }).click()
  await p.waitForTimeout(900)
  const sim = () => p.evaluate(() => { const s = window.__ctl.ui.sim; return { rain: s.rain, classes: [...s.classes], stats: s.stats.map((x) => x.value), link: new URLSearchParams(location.search).get('sim') } })
  const card = p.locator('section.sim')
  // 30 mm over 24 is 72 cm: (72 + 6 × 2) / 18 = 4.67 cm, so all 18 low ones have 0 to 5 cm: D
  let s = await sim()
  ok(s.rain === 't100' && JSON.stringify(s.classes) === '[6,0,0,18,0]' && s.stats[0] === '18' && s.stats[1] === '5 cm' && s.link === 'flood:t100', `${name}: "Hoosbui" opens with the 100-year event, its classes counted`, s)
  const choice = p.getByLabel('Bui', { exact: true })
  ok((await choice.locator('option').count()) === 6 && (await card.getByRole('slider').count()) === 0, `${name}: five events and the own water level; no slider with an event`)
  await choice.selectOption('t2')
  await p.waitForTimeout(700)
  s = await sim()
  ok(JSON.stringify(s.classes) === '[6,0,18,0,0]' && s.stats.join() === '0,0 cm' && s.link === 'flood:t2' && (await card.innerText()).includes('er blijft geen water op straat'), `${name}: bui 08: the sewer takes it all, no building has water`, s)
  await choice.selectOption('t1000')
  await p.waitForTimeout(700)
  // 100 mm over 24 is 240 cm: (240 + 12) / 18 = 14 cm: E
  s = await sim()
  ok(JSON.stringify(s.classes) === '[6,0,0,0,18]' && s.stats[1] === '14 cm', `${name}: the 1,000-year event: 14 cm`, s)
  await choice.selectOption('own')
  await card.getByRole('slider', { name: 'Waterhoogte' }).fill('10')
  await p.waitForTimeout(900)
  s = await sim()
  ok(s.link === 'flood:10' && s.stats[1] === '10 cm' && JSON.stringify(s.classes) === '[6,0,0,0,18]', `${name}: the own water level with its slider`, s)
  await choice.selectOption('t100')
  await p.waitForTimeout(700)
  const text = (await card.innerText()).replace(/\s+/g, ' ')
  ok(['Kans op waterschade', 'Dit is niet het funderingsrisico', 'Nihil', 'Onvermijdelijk', 'geen voorspelling voor één pand', 'De dorpel is niet gemeten: aangenomen 5 cm', '20 mm per uur', 'stroomt niet weg'].every((t) => text.includes(t)), `${name}: it says what the classes are, what they are not, and what is assumed`, text)
  ok((await p.locator('.legend-card .notice.flood').innerText()).includes('Wat als, Hoosbui'), `${name}: the layer's own classes say they are not what the map shows`)
  ok(await p.evaluate(() => { const s = document.querySelector('#sim-rain'); return document.documentElement.scrollWidth <= innerWidth && s.getBoundingClientRect().right <= document.querySelector('section.sim').getBoundingClientRect().right }), `${name}: nothing runs out of the panel`)

  if (!opts.isMobile) {
    // the chat: a rain event the question names, else its centimetres
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('v')
    const asks = async (q) => {
      const n = await p.evaluate(() => window.__ctl.ui.ask.messages.length)
      await p.locator('#ask-input').fill(q)
      await p.locator('#ask-input').press('Enter')
      await p.waitForFunction((n) => !window.__ctl.ui.ask.busy && window.__ctl.ui.ask.messages.length === n + 2, n, { timeout: 15000 }).catch(() => {})
      return p.locator('#ask-card .msg.bot').last().innerText()
    }
    const one = await asks('Hoosbui van eens per 10 jaar')
    ok((await sim()).rain === 't10' && one.includes('Hoosbui, eens per 10 jaar') && !one.includes('30 cm'), 'the chat: an event that is named is the event chosen', one)
    const two = await asks('Een hoosbui met 30 cm water')
    ok((await sim()).rain === 'own' && two.includes('30 cm water'), '…and centimetres are the own water level', two)
    await p.locator('#ask-input').press('Escape')
    // a building chosen: its panel keeps the water apart from the foundation risk
    await p.evaluate(() => { const c = window.__ctl; c.setRain('t100'); c.pendingSelect = null; c.flatSelected = { id: String(c.data.buildings[0].id), props: {}, at: [5, 52] }; c.renderInfo() })
    await p.waitForTimeout(1200)
    const note = await p.locator('aside.bp .model-note').innerText().catch(() => '')
    ok(note.includes('kans op waterschade behoorlijk (5 cm water aan de gevel)') && note.includes('staat los van het funderingsrisico'), 'the building panel says its class, apart from the foundation risk', note)
    await p.evaluate(() => window.__ctl.setSim('off'))
    await p.waitForTimeout(400)
    ok((await p.locator('aside.bp .model-note').count()) === 0, '…and nothing of it once "Wat als" is off')
  }
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- the sun's shadows (a made-up 3D tile, e2e/city3d.mjs): made again when the map moves or a building changes, not
// for a turn or a tilt ----
{
  const p = await page(b)
  await city3d(p)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=3d&shadows=on&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForFunction(() => window.__layer?.views.size && !window.__ctl.ui.status.busy, null, { timeout: 40000 }).catch(() => {})
  // the opening sweep first
  await p.evaluate(() => window.__ctl.settled(15000))
  await p.waitForTimeout(1500)
  const made = (run) => p.evaluate(async (run) => {
    const c = window.__ctl, l = window.__layer, draw = l.renderer.render
    let n = 0
    const frame = () => { c.map.triggerRepaint(); return new Promise((r) => c.map.once('render', r)) }
    const go = async () => { for (let i = 1; i <= 4; i++) { new Function('c', 'i', run)(c, i); await frame() } }
    // once uncounted: what comes into view then has loaded, and faded in, before the count
    await go()
    await c.settled(15000)
    await new Promise((r) => setTimeout(r, 1500))
    await frame(); await frame()
    l.renderer.render = function (scene, camera) { if (camera !== l.camera) n++; return draw.call(this, scene, camera) }
    await go()
    l.renderer.render = draw
    return n
  }, run)
  const n = { turn: await made('c.map.jumpTo({ bearing: i * 5, pitch: 60 - i })'), move: await made('c.map.panBy([i * 40, 0], { duration: 0 })'), colour: await made('c.repaintAll(true)') }
  ok(n.turn === 0 && n.move === 4 && n.colour >= 1, 'the shadows are made again for a move and a new colour, not for a turn or a tilt', n)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('sim')
