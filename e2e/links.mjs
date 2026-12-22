// Links that keep the picture: the layers, the filter ("Vraag de kaart") and "Wat als" are in the address, follow every
// change in place, and a link opens with them. Old links still open.   node e2e/links.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const b = await browser()
await post('/__reset')
const p = await page(b)
await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: MAP })

const nl = (n) => n.toLocaleString('nl-NL')
const search = () => p.evaluate(() => location.search)
const param = async (k) => new URLSearchParams(await search()).get(k)
/** the address follows a moment after a change */
const settle = () => p.waitForTimeout(600)
async function ready() {
  await started(p)
  await p.waitForFunction(() => window.__ctl.ui.legend.total !== '' && !window.__ctl.data.busy, null, { timeout: 20000 })
  await p.waitForTimeout(800)
}
async function open(path) {
  // by way of an empty page: the same address with only its hash would not load the page again
  await p.goto('about:blank')
  await p.goto(`${MAP}${path}`)
  await accept(p, 3000)
  await ready()
}
const legend = () => p.evaluate(() => [...document.querySelectorAll('.legend-card .row')].map((r) => ({
  name: r.querySelector('.name')?.textContent.trim() ?? '', count: Number((r.querySelector('.count')?.textContent ?? '').replace(/\D/g, '')) || 0,
})))
const chips = async () => (await p.locator('.legend-card .chip').allInnerTexts()).map((t) => t.trim())
const state = () => p.evaluate(() => { const c = window.__ctl; return { themeId: c.ui.themeId, on: c.ui.layers.filter((l) => l.on).map((l) => l.id), filter: JSON.parse(JSON.stringify(c.ui.filter)), sim: { mode: c.ui.sim.mode, year: c.ui.sim.year, water: c.ui.sim.water, flood: c.ui.sim.flood, rain: c.ui.sim.rain }, notice: c.ui.notice } })

// ---- a link with a layer and a filter opens with them: the layer, the chips, the legend counted over what passes ----
const F = 'foundation:in:wood,wood_charger;construction_year:lt:1930'
await login(p, `/map/eigen-kaart?view=flat&debug&layer=foundation-recovery&f=${F}`)
await accept(p, 3000)
await ready()
let s = await state()
ok(s.themeId === 'foundation-recovery' && (await p.getByRole('radio', { name: 'Hersteld', exact: true }).isChecked()), 'the layer in the link is the one on the map', s.themeId)
const c0 = await chips()
ok(c0.length === 2 && c0[0].includes('Houten paal (ook met oplanger)') && c0[1].includes('Bouwjaar vóór 1930'), 'the filter in the link: a chip per condition', c0)
const counts = await p.evaluate(() => {
  const all = window.__ctl.data.buildings
  return { total: all.length, pass: all.filter((x) => String(x.foundation_type).startsWith('wood') && x.construction_year < 1930).length }
})
const out = (await legend()).find((r) => r.name === 'Buiten het filter')
ok(counts.pass > 0 && out?.count === counts.total - counts.pass && s.filter.summary === `${nl(counts.pass)} van ${nl(counts.total)} panden`,
  'the legend counts only the buildings that pass', { counts, out, summary: s.filter.summary })
ok(s.filter.conditions[1].value === 1930 && Array.isArray(s.filter.conditions[0].value), 'a number in the link is read as a number, a list as a list', s.filter.conditions)
await settle()
let q = await search()
ok(q.includes(`f=${F}`) && q.includes('layer=foundation-recovery') && !/%3A|%2C|%3B/i.test(q), 'the address keeps the link readable (no %3A, %2C, %3B)', q)

// ---- the address follows the filter: a chip's ×, the chat, "any" ----
await p.locator('.legend-card .chip').filter({ hasText: 'Bouwjaar' }).getByRole('button').click()
await settle()
ok((await param('f')) === 'foundation:in:wood,wood_charger', 'a chip taken out: the address follows', await param('f'))
await p.evaluate(() => document.activeElement?.blur())
await p.keyboard.press('v')
await p.locator('#ask-input').waitFor({ timeout: 5000 })
await p.locator('#ask-input').fill('Toon risico droogstand D of slechter')
await p.locator('#ask-input').press('Enter')
await p.waitForFunction(() => window.__ctl.ui.filter.conditions[0]?.field === 'risk_drystand' && !window.__ctl.ui.ask.busy, null, { timeout: 30000 }).catch(() => {})
await settle()
ok((await param('f')) === 'risk_drystand:gte:D' && (await param('match')) === null, 'a filter set by "Vraag de kaart": the address follows', await search())
await p.locator('#ask-input').press('Escape')
await p.evaluate(() => window.__ctl.setFilter([{ field: 'construction_year', op: 'between', value: [1900, 1950] }, { field: 'monitoring', op: 'eq', value: false }, { field: 'sinking_mm_per_year', op: 'gt', value: 1.5 }], 'any'))
await settle()
ok((await param('f')) === 'construction_year:between:1900,1950;monitoring:eq:false;sinking_mm_per_year:gt:1.5' && (await param('match')) === 'any', '"any one of": match=any', await search())

// ---- the address follows the layers: another layer, two layers together ----
await p.getByRole('radio', { name: 'Funderingstype', exact: true }).click()
await settle()
ok((await param('layer')) === 'foundation-type-established', 'another layer: the address follows', await param('layer'))
await p.evaluate(() => window.__ctl.toggleLayer('foundation-recovery'))
await settle()
ok((await param('layer')) === 'foundation-type-established,foundation-recovery', 'a layer shown along with it: both in the address, the chosen one first', await param('layer'))

// ---- the link opens the same picture, also where this browser remembers another layer; "L" copies it ----
const before = await state()
const href = await p.evaluate(() => location.href)
await p.evaluate(() => { localStorage.setItem('fm-layer-eigen-1', 'foundation'); localStorage.setItem('fm-layers-also-eigen-1', '') })
await open(href.slice(MAP.length))
s = await state()
ok(s.themeId === before.themeId && JSON.stringify(s.on) === JSON.stringify(before.on), 'opened again: the same layers on (not the one this browser remembered)', { before: before.on, after: s.on })
ok(JSON.stringify(s.filter.conditions) === JSON.stringify(before.filter.conditions) && s.filter.match === 'any' && JSON.stringify(s.filter.chips) === JSON.stringify(before.filter.chips),
  '…the same filter, "any one of" too', { before: before.filter, after: s.filter })
await p.evaluate(() => document.activeElement?.blur())
await p.keyboard.press('l')
await p.waitForTimeout(300)
const copied = await p.evaluate(() => navigator.clipboard.readText().catch(() => ''))
ok(copied === (await p.evaluate(() => location.href)) && copied.includes('f=construction_year:between:1900,1950') && copied.includes('layer='), '"L" copies the link with all of it', copied)

// ---- "Wis filter" takes it out of the address; the layers stay ----
await p.locator('.legend-card').getByRole('button', { name: 'Wis filter' }).click()
await settle()
ok((await param('f')) === null && (await param('match')) === null && (await param('layer')) === 'foundation-type-established,foundation-recovery', '"Wis filter": no filter in the address any more', await search())

// ---- what makes no sense is left out, without an error ----
const bad = 'f=bogus:in:x;foundation:in:;construction_year:lt:abc;construction_year:between:1900;foundation:in:%25ZZ;risk_drystand:gte:Z;monitoring:lt:true;a:b:c:d;;:&match=maybe&layer=nope&sim=boom:3'
await open(`/map/eigen-kaart?view=flat&debug&${bad}`)
await settle()
s = await state()
q = await search()
ok((await chips()).length === 0 && s.filter.conditions.length === 0 && s.sim.mode === 'off' && !s.notice, 'an invalid filter, layer and "Wat als" are ignored', s)
ok(!/[?&](f|match|sim)=/.test(q) && (await param('layer')) !== 'nope' && s.on.length > 0, '…and taken out of the address; the layer is a real one', q)
await open('/map/eigen-kaart?view=flat&debug&f=bogus;construction_year:gte:1950;foundation:eq:wood')
await settle()
ok(JSON.stringify(await chips()) === JSON.stringify(['Bouwjaar vanaf 1950', 'Houten paal']) && (await param('f')) === 'construction_year:gte:1950;foundation:eq:wood', 'the conditions that make sense are kept', { chips: await chips(), f: await param('f') })

// ---- "Wat als" in a link: kept, and in 2D said, not applied ----
await open('/map/eigen-kaart?view=flat&debug&sim=sink:2051')
s = await state()
ok(s.sim.mode === 'off' && s.sim.year === 2051, 'in 2D the link\'s "Wat als" is not applied; its year is kept', s.sim)
ok(s.notice === '“Wat als” (Bodemdaling, 2051) werkt in de 3D-weergave: zet 3D-panden aan.' && (await p.locator('p.notice', { hasText: 'zet 3D-panden aan' }).count()) === 1,
  '…and the map says so, as "Vraag de kaart" does', s.notice)
await p.evaluate(() => window.__ctl.setFilter([{ field: 'foundation', op: 'eq', value: 'wood' }]))
await settle()
ok((await param('sim')) === 'sink:2051' && (await param('f')) === 'foundation:eq:wood', '…and stays in the address while other things change', await search())
await open('/map/eigen-kaart?view=flat&debug&sim=flood:999')
await settle()
ok((await state()).sim.flood === 80 && (await param('sim')) === 'flood:80', 'a slider value out of range is brought within it', await search())
s = await state()
ok(s.sim.rain === 'own' && s.notice.includes('(Hoosbui, 80 cm water)'), '…a link with centimetres keeps meaning the own water level', s)
await open('/map/eigen-kaart?view=flat&debug&sim=flood:t10')
await settle()
s = await state()
ok(s.sim.rain === 't10' && (await param('sim')) === 'flood:t10' && s.notice.includes('(Hoosbui, eens per 10 jaar)'), 'a link with a rain event keeps the event', s)
await open('/map/eigen-kaart?view=flat&debug&sim=flood:t7')
await settle()
ok((await state()).sim.rain === 't100' && (await param('sim')) === 'flood:t100', 'an event that is not there: the usual one', await search())
await open('/map/eigen-kaart?view=flat&debug&sim=under:-42')
await settle()
ok((await state()).sim.water === -40 && (await param('sim')) === 'under:-40', '…and onto its steps', await search())
ok((await state()).notice === '“Wat als” (Grondwater, −40 cm) werkt in de 3D-weergave: zet 3D-panden aan.', 'the groundwater mode is called "Grondwater" in the notice', (await state()).notice)

// ---- old links keep working ----
await open('/kaart/eigen-kaart/gebouw/0344100000000210?view=flat&debug')
await settle()
ok(new URL(p.url()).pathname === '/map/eigen-kaart/building/NL.IMBAG.PAND.0344100000000210' && (await param('view')) === 'flat' && (await param('layer')) !== null && (await param('f')) === null,
  'an old /kaart/…/gebouw/… link opens, in the new form, with the layer added', p.url())
ok(p.errors.length === 0, 'no script errors', p.errors)
await p.context().close()

// ---- a guest opens a link to a public map with a filter ----
const g = await page(b)
await g.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug&f=foundation:eq:concrete&layer=foundation-recovery`)
await accept(g, 15000)
await started(g)
await g.waitForTimeout(2500)
const gc = await g.locator('.legend-card .chip').allInnerTexts()
ok(gc.length === 1 && gc[0].includes('Betonnen of stalen paal') && (await g.evaluate(() => window.__ctl.ui.themeId)) === 'foundation-recovery', 'a guest gets the layer and the filter of a public map\'s link', gc)
ok(g.errors.length === 0, 'no script errors (guest)', g.errors)
await b.close()
done('links')
