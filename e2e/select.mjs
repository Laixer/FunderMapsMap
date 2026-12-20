// Choosing a building on the 2D map: the map brings it where no panel covers it (a computer and a phone, a user and a
// guest), and a search keeps a 2D map flat. The search lists an address once, and a hit outside the open map's area
// under the others, marked so; choosing it anyway offers the way back.   node e2e/select.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

/** where a building's middle is on the screen (its shape on the 2D map), with the map's tilt */
const centre = (p, pand) => p.evaluate((pand) => {
  const m = window.__ctl.map
  const fs = m.querySourceFeatures('fm', { sourceLayer: 'buildings' }).filter((f) => String(f.properties.building_id).endsWith(pand))
  if (!fs.length) return null
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const f of fs) for (const ring of f.geometry.coordinates) for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
  const pt = m.project([(w + e) / 2, (s + n) / 2])
  return { x: Math.round(pt.x), y: Math.round(pt.y), pitch: m.getPitch() }
}, pand)
const box = (p, sel) => p.evaluate((s) => {
  const r = document.querySelector(s)?.getBoundingClientRect()
  return r?.width ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null
}, sel)
/** in the window (16 px in from its edges) and under none of these boxes */
const clear = (pt, size, boxes) => !!pt && pt.x > 16 && pt.x < size.width - 16 && pt.y > 16 && pt.y < size.height - 16 &&
  boxes.every((r) => !r || pt.x < r.left || pt.x > r.right || pt.y < r.top || pt.y > r.bottom)
const settle = (p) => p.evaluate(() => window.__ctl.settled(15000))
async function search(p, q) {
  await p.locator('.search input').fill(q)
  await p.locator('#search-results li[role="option"]:not(.empty)').first().waitFor({ timeout: 8000 }).catch(() => {})
  await p.locator('.search input').press('Enter')
}
/** a building whose middle is inside this part of the screen */
const buildingIn = (p, x0, y0, x1, y1) => p.evaluate(({ x0, y0, x1, y1 }) => {
  const c = window.__ctl
  for (const f of c.map.queryRenderedFeatures([[x0, y0], [x1, y1]], { layers: c.flatLayers })) {
    const g = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : null
    if (!g) continue
    const xs = g.map((q) => q[0]), ys = g.map((q) => q[1])
    const pt = c.map.project([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2])
    if (pt.x > x0 && pt.x < x1 && pt.y > y0 && pt.y < y1) return { pand: String(f.properties.building_id).slice(-16), x: pt.x, y: pt.y }
  }
  return null
}, { x0, y0, x1, y1 })

// a user on a computer: a search hit, and a click on a building where the building panel opens
{
  const p = await page(b)
  const size = p.viewportSize()
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await started(p)
  await p.waitForTimeout(2500)
  await search(p, '0344100000000205')
  await p.locator('aside.bp').waitFor({ timeout: 15000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const at = await centre(p, '0344100000000205')
  ok(clear(at, size, [await box(p, 'aside.panel'), await box(p, 'aside.bp')]), 'a user\'s search hit in 2D: in sight, not under the layer panel or the building panel', at)
  ok(at?.pitch === 0, '…and the 2D map stays flat', at)
  await p.locator('aside.bp').getByRole('button', { name: 'Sluiten' }).click()
  await p.waitForTimeout(500)
  const right = await buildingIn(p, size.width - 360, 200, size.width - 120, 600)
  await p.mouse.click(right.x, right.y)
  await p.locator('aside.bp').waitFor({ timeout: 15000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const moved = await centre(p, right.pand)
  ok(clear(moved, size, [await box(p, 'aside.panel'), await box(p, 'aside.bp')]), 'a click on a building where the building panel opens: the map brings it out from under the panel', { right, moved, bp: await box(p, 'aside.bp') })
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a guest on a computer: a search hit and a click where the login card opens
{
  const p = await page(b)
  const size = p.viewportSize()
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2500)
  await search(p, '0344100000000205')
  await p.locator('.login-card').waitFor({ timeout: 15000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const at = await centre(p, '0344100000000205')
  ok(clear(at, size, [await box(p, 'aside.panel'), await box(p, '.login-card')]) && at.pitch === 0, 'a guest\'s search hit in 2D: in sight, not under the panel or the login card, the map flat', at)
  await p.locator('.login-card').getByRole('button', { name: 'Sluiten' }).click()
  const corner = await buildingIn(p, size.width - 360, 30, size.width - 100, 170)
  await p.mouse.click(corner.x, corner.y)
  await p.locator('.login-card').waitFor({ timeout: 8000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const moved = await centre(p, corner.pand)
  ok(clear(moved, size, [await box(p, 'aside.panel'), await box(p, '.login-card')]), 'a guest\'s click on a building where the login card opens: brought out from under it', { corner, moved, card: await box(p, '.login-card') })
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone: a user's search (the building panel as a sheet over the lower part), a guest's search with the layer panel
// open (it folds) and a tap low on the screen (the login card at the bottom)
{
  const p = await page(b, PHONE)
  const size = p.viewportSize()
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await started(p)
  await p.waitForTimeout(2500)
  await search(p, '0344100000000019')
  await p.locator('aside.bp').waitFor({ timeout: 15000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const at = await centre(p, '0344100000000019')
  ok(clear(at, size, [await box(p, 'aside.panel'), await box(p, 'aside.bp')]) && at.pitch === 0, 'a phone, a user\'s search hit: between the layer panel and the building sheet, the map flat', { at, panel: await box(p, 'aside.panel'), sheet: await box(p, 'aside.bp') })
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
{
  const p = await page(b, PHONE)
  const size = p.viewportSize()
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2000)
  await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(600)
  ok((await p.locator('aside.panel.collapsed').count()) === 0, 'a phone, a guest: the layer panel open')
  await search(p, '0344100000000205')
  await p.locator('.login-card').waitFor({ timeout: 15000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const at = await centre(p, '0344100000000205')
  ok((await p.locator('aside.panel.collapsed').count()) === 1, '…a choice in the search folds it')
  ok(clear(at, size, [await box(p, 'aside.panel'), await box(p, '.login-card')]) && at.pitch === 0, '…and the hit is in sight, not under the panel or the login card, the map flat', { at, panel: await box(p, 'aside.panel'), card: await box(p, '.login-card') })
  await p.locator('.login-card').getByRole('button', { name: 'Sluiten' }).click()
  const low = await buildingIn(p, 40, size.height - 150, size.width - 40, size.height - 40)
  await p.touchscreen.tap(low.x, low.y)
  await p.locator('.login-card').waitFor({ timeout: 8000 }).catch(() => {})
  await settle(p)
  await p.waitForTimeout(800)
  const moved = await centre(p, low.pand)
  ok(clear(moved, size, [await box(p, 'aside.panel'), await box(p, '.login-card')]), 'a tap on a building low on the screen: brought out from under the login card', { low, moved, card: await box(p, '.login-card') })
  ok(!/muis/i.test(await p.locator('.settings .hint').textContent()), 'the hint on a phone speaks of fingers, not of a mouse', await p.locator('.settings .hint').textContent())
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// the search list: one line per address, the hits outside the open map's area under the others and marked so (PDOK's
// answer made up here: the page reaches no other host)
{
  const p = await page(b)
  await p.route(/api\.pdok\.nl/, (r) => {
    const doc = (id, type, name, gm, wk, bu) => ({ id, type, weergavenaam: name, gemeentecode: gm, ...(wk ? { wijkcode: wk, buurtcode: bu } : {}) })
    return r.fulfill({ json: { response: { docs: [
      doc('adr-1', 'adres', 'Voorbeeldstraat 12, 3011AA Anderstad', '0599', 'WK059901', 'BU05990101'),
      doc('adr-2', 'adres', 'Voorbeeldstraat 12, 3511AB Voorbeeldstad', '0344', 'WK034401', 'BU03440101'),
      doc('adr-3', 'adres', 'Voorbeeldstraat 12, 3511AB Voorbeeldstad', '0344', 'WK034401', 'BU03440101'),
      doc('pcd-1', 'postcode', 'Voorbeeldstraat, 3511AB Voorbeeldstad', '0344'),
    ] } } })
  })
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.locator('.search input').fill('Voorbeeldstraat 12')
  await p.locator('#search-results li[role="option"]').first().waitFor({ timeout: 8000 }).catch(() => {})
  const hits = await p.locator('#search-results li[role="option"]').evaluateAll((els) => els.map((e) => ({ text: e.textContent.trim(), away: e.classList.contains('away') })))
  ok(hits.length === 3 && new Set(hits.map((h) => h.text)).size === 3, 'an address PDOK lists twice is in the list once', hits)
  ok(hits.map((h) => h.away).join() === 'false,false,true' && hits[2].text.includes('Anderstad') && hits[2].text.includes('Buiten deze kaart'),
    'a hit outside the map\'s area comes last, marked "Buiten deze kaart"', hits)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a building outside the map's area, chosen anyway: the map goes there and offers the way back
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2000)
  const before = await p.evaluate(() => { const c = window.__ctl.map.getCenter(); return { lng: c.lng, lat: c.lat, zoom: window.__ctl.map.getZoom() } })
  await p.locator('.search input').fill('0599100000000001')
  const hit = p.locator('#search-results li[role="option"]').first()
  await hit.waitFor({ timeout: 8000 }).catch(() => {})
  ok((await hit.getAttribute('class'))?.includes('away') && (await hit.textContent()).includes('Buiten deze kaart'), 'a BAG number outside the map\'s area: marked in the list', await hit.textContent())
  await p.locator('.search input').press('Enter')
  const back = p.getByRole('button', { name: 'Terug naar Voorbeeld publiek' })
  await back.waitFor({ timeout: 8000 }).catch(() => {})
  ok((await back.count()) === 1 && (await p.locator('.away').textContent()).includes('Buiten de kaart “Voorbeeld publiek”'), 'chosen anyway: a notice on the map, with "Terug naar Voorbeeld publiek"')
  await settle(p)
  const far = await p.evaluate(() => window.__ctl.map.getCenter().lng)
  await back.click()
  await p.waitForTimeout(500)
  await settle(p)
  const now = await p.evaluate(() => { const c = window.__ctl.map.getCenter(); return { lng: c.lng, lat: c.lat, zoom: window.__ctl.map.getZoom() } })
  ok(far - before.lng > 0.02 && Math.abs(now.lng - before.lng) < 1e-5 && Math.abs(now.lat - before.lat) < 1e-5 && Math.abs(now.zoom - before.zoom) < 0.01,
    '"Terug": the view from before the search, exactly', { before, far, now })
  ok((await p.locator('.away').count()) === 0 && (await p.locator('.login-card').count()) === 0, '…the notice gone, and the building out there no longer chosen')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('select')
