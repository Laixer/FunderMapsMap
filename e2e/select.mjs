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

// answers that come late: what the visitor did in the meantime stands
{
  const p = await page(b)
  let wait = 0
  const later = (ms) => new Promise((r) => setTimeout(r, ms))
  await p.route(/api\.pdok\.nl.*suggest/, async (r) => {
    await later(wait)
    await r.fulfill({ json: { response: { docs: [{ id: 'adr-1', type: 'adres', weergavenaam: 'Voorbeeldstraat 12, 3511AB Voorbeeldstad' }] } } }).catch(() => {})
  })
  // a chosen address: the first one asked for is answered last
  await p.route(/api\.pdok\.nl.*lookup/, async (r) => {
    const first = r.request().url().includes('adr-1')
    await later(first ? 1200 : 0)
    await r.fulfill({ json: { response: { docs: [{ id: 'x', type: 'postcode', weergavenaam: 'x', centroide_ll: first ? 'POINT(5.13 52.09)' : 'POINT(5.12 52.09)' }] } } })
  })
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await started(p)
  await p.waitForTimeout(2000)
  const input = p.locator('.search input'), list = p.locator('#search-results')
  wait = 700
  await input.fill('Voorbeeldstraat')
  await p.waitForTimeout(350)
  await input.fill('')
  await p.waitForTimeout(1000)
  ok((await list.count()) === 0, 'the search field emptied while PDOK is answering: no list over the map')
  await input.fill('Voorbeeldstraat')
  await p.waitForTimeout(350)
  await input.press('Escape')
  await p.waitForTimeout(1000)
  ok((await list.count()) === 0, '…nor after Escape')
  await input.fill('Voorbeeldstraat')
  await list.locator('li').first().waitFor()
  await input.fill('Voorbeeldstraat 12')
  await p.waitForTimeout(350)
  await input.press('Enter')
  await p.waitForTimeout(1000)
  ok((await list.count()) === 0, 'a hit chosen while a next question is out: the list stays closed')
  await p.waitForTimeout(1300)
  await p.evaluate(() => { const c = window.__ctl, f = c.goTo; window.__went = []; c.goTo = function (t, o) { window.__went.push(t.lon); return f.call(this, t, o) } })
  wait = 0
  await input.fill('Voorbeeldstraat 1')
  await list.locator('li').first().waitFor()
  await input.press('Enter')
  await p.route(/api\.pdok\.nl.*suggest/, (r) => r.fulfill({ json: { response: { docs: [{ id: 'pcd-2', type: 'postcode', weergavenaam: 'Elders, 3512XY Voorbeeldstad' }] } } }))
  await input.fill('Elders')
  await list.getByText('Elders').first().waitFor()
  await input.press('Enter')
  await p.waitForTimeout(1600)
  const went = await p.evaluate(() => window.__went)
  ok(went.join() === '5.12', 'two hits chosen quickly, the first looked up slowly: the map goes to the second only', went)
  await settle(p)

  // Back twice over two buildings: the first one's place comes in after the second Back
  for (const pand of ['0344100000000205', '0344100000000206']) {
    await p.evaluate((buildingId) => window.__ctl.goTo({ lon: 5.1214, lat: 52.0907, zoom: 17.4, buildingId }), pand)
    await p.waitForFunction((x) => location.pathname.includes(x), pand, { timeout: 15000 }).catch(() => {})
    await settle(p)
  }
  await p.route(/building-info/, async (r) => { await later(900); await r.continue() })
  await p.goBack()
  await p.goBack()
  await p.waitForTimeout(2500)
  await settle(p)
  ok(new URL(p.url()).pathname === '/map/eigen-kaart' && (await p.locator('aside.bp').count()) === 0, 'Back twice: no building chosen, also when the first one\'s place comes in late', p.url())
  await p.unroute(/building-info/)

  // the pointer over a building and off the map within one frame
  const at = await buildingIn(p, 500, 200, 900, 600)
  const tip = await p.evaluate(async ({ x, y }) => {
    const c = window.__ctl, el = c.map.getCanvasContainer(), r = el.getBoundingClientRect(), frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const fire = (type) => c.map.getCanvas().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: r.left + x, clientY: r.top + y }))
    fire('mousemove'); await frame()
    const over = !!c.ui.tooltip
    fire('mousemove'); fire('mouseout'); await frame()
    return { over, after: !!c.ui.tooltip }
  }, at)
  ok(tip.over && !tip.after, 'the pointer leaves the map: the hover card goes, also when it left within a frame', tip)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// 2D chosen while the 3D models' list is still on its way: the map is 2D and stays so when the list comes in
{
  const p = await page(b)
  let answer
  const asked = new Promise((r) => { answer = r })
  await p.route(/3d-basisvoorziening/, async (r) => { await asked; await r.fulfill({ json: { root: { boundingVolume: { region: [0, 0, 0.001, 0.001, 0, 10] } } } }) })
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=3d&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForFunction(() => window.__ctl.walking, null, { timeout: 15000 }).catch(() => {})
  await p.getByRole('button', { name: 'Weergave', exact: true }).click()
  await p.locator('label.switch', { hasText: '3D-panden' }).click()
  await p.waitForTimeout(2500)
  const flat = () => p.evaluate(() => { const c = window.__ctl; return { layers: c.flatLayers.length, busy: c.ui.status.busy } })
  const chosen = await flat()
  answer()
  await p.waitForTimeout(1500)
  const after = await flat()
  ok(chosen.layers > 0 && !chosen.busy && after.layers > 0 && !after.busy, '3D switched off while its models are on their way: the 2D buildings are there and stay, and nothing is "loading"', { chosen, after })
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('select')
