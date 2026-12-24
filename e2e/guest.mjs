// A visitor who is not logged in: every view is a mapset's view, a guest sees public mapsets only, with their own
// layers and legend, and no data per building: a building a guest chooses is marked, with a card that says logging in
// shows its data and leads to the login page, back to this building.   node e2e/guest.mjs (map + stub running)
import { MAP, accept, browser, done, ok, page, post, started } from './lib.mjs'

const PAND = '0344100000000213'
/** where a building's middle is on the screen (its shape on the 2D map) */
const centre = (p, pand) => p.evaluate((pand) => {
  const m = window.__ctl.map
  const fs = m.querySourceFeatures('fm', { sourceLayer: 'buildings' }).filter((f) => String(f.properties.building_id).endsWith(pand))
  if (!fs.length) return null
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const f of fs) for (const ring of f.geometry.coordinates) for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
  const pt = m.project([(w + e) / 2, (s + n) / 2])
  return { x: pt.x, y: pt.y }
}, pand)
const marked = (p) => p.evaluate(() => JSON.stringify(window.__ctl.map.getFilter('fm-flat-selected')))

const b = await browser()
const p = await page(b)
const at = () => { const u = new URL(p.url()); return u.pathname + u.search }
await post('/__reset')

await p.goto(`${MAP}/`)
await p.waitForURL('**/login?redirect=**', { timeout: 20000 }).catch(() => {})
ok(at() === '/login?redirect=%2F', 'a first-time guest without a map in the address goes to the login page, and comes back here after', at())
await p.goto(`${MAP}/map/eigen-kaart`)
await p.waitForURL('**/login?redirect=**', { timeout: 20000 }).catch(() => {})
ok(at() === '/login?redirect=%2Fmap%2Feigen-kaart', '…so does a guest with an organisation\'s own map in the address', at())

await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
await p.getByRole('button', { name: 'Akkoord' }).first().waitFor({ timeout: 20000 }).catch(() => {})
ok((await p.getByRole('button', { name: 'Akkoord' }).count()) === 1, 'a public mapset opens for a guest, its disclaimer first')
await accept(p)
await started(p)
await p.waitForTimeout(3000)
const layers = await p.locator('.layers .layer span:first-child').allInnerTexts()
ok(layers.length >= 2 && layers.length <= 3 && layers.includes('Hersteld'), 'the layers are the mapset\'s own, no others', layers)
ok((await p.getByRole('button', { name: 'Inloggen' }).count()) === 1 && (await p.locator('.picker').count()) === 0 && (await p.getByText('Filter op eigendom').count()) === 0,
  '"Inloggen"; no mapset picker and no ownership switch for a guest')

await p.getByRole('radio', { name: 'Hersteld', exact: true }).click()
await p.waitForTimeout(2500)
const rows = await p.evaluate(() => [...document.querySelectorAll('.legend-card .row')].map((r) => ({ name: r.querySelector('.name')?.textContent.trim() ?? '', count: r.querySelector('.count')?.textContent.trim() ?? '' })))
ok(rows.length >= 4 && rows.some((r) => /[1-9]/.test(r.count)), 'the legend lists the layer\'s rows, with buildings counted from the tiles', rows)
const drawn = await p.evaluate(() => {
  const m = window.__ctl.map
  const ids = m.getStyle().layers.filter((l) => l.source === 'fm' && m.getLayoutProperty(l.id, 'visibility') !== 'none').map((l) => l.id)
  return m.queryRenderedFeatures({ layers: ids }).length
})
ok(drawn > 0, 'the made-up buildings are drawn in the layer\'s colours (2D)', drawn)

ok((await p.locator('.settings .hint.first').innerText()).startsWith('Log in om de gegevens per pand te zien · rechtermuisknop'), 'the panel\'s hint tells a guest what logging in gives', await p.locator('.settings .hint.first').innerText())
const c = await centre(p, PAND)
await p.mouse.click(c.x, c.y)
const card = p.locator('.login-card')
await card.waitFor({ timeout: 8000 }).catch(() => {})
ok((await card.count()) === 1 && (await p.locator('aside.info, aside.bp').count()) === 0 && (await card.innerText()).includes('Log in voor de gegevens van dit pand'),
  'a guest\'s click on a building: a card that says logging in shows its data, no building panel', await card.innerText().catch(() => ''))
ok((await marked(p)).includes(PAND) && new URL(p.url()).pathname === `/map/voorbeeld-publiek/building/NL.IMBAG.PAND.${PAND}`, '…the building is marked, and the address names it', { url: p.url() })
await card.getByRole('button', { name: 'Sluiten' }).click()
await p.waitForTimeout(400)
ok((await card.count()) === 0 && (await marked(p)).includes(PAND), 'closing the card keeps the building marked')
await p.mouse.click(c.x, c.y)
await card.waitFor({ timeout: 8000 }).catch(() => {})
ok((await card.count()) === 1, 'a click on it again: the card again')
await p.mouse.click(1180, 760)
await p.waitForTimeout(800)
ok((await card.count()) === 0 && !(await marked(p)).includes(PAND), 'a click beside the buildings takes the card and the mark away')
await p.mouse.click(c.x, c.y)
await card.getByRole('button', { name: 'Inloggen' }).click()
await p.waitForURL('**/login?**', { timeout: 10000 }).catch(() => {})
const back = new URL(p.url()).searchParams.get('redirect') ?? ''
ok(new URL(p.url()).pathname === '/login' && back.startsWith(`/map/voorbeeld-publiek/building/NL.IMBAG.PAND.${PAND}`), '"Inloggen" on the card: the login page, back to this building after', p.url())

await p.goto(`${MAP}/`)
await p.waitForTimeout(4000)
ok(new URL(p.url()).pathname === '/map/voorbeeld-publiek', 'next time, without a map in the address: the public map looked at last', p.url())
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('guest')
