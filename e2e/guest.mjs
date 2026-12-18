// A visitor who is not logged in: every view is a mapset's view, a guest sees public mapsets only, with their own
// layers and legend, and nothing per building (no card, no panel).   node e2e/guest.mjs (map + stub running)
import { MAP, accept, browser, done, ok, page, post, started } from './lib.mjs'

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

await p.mouse.click(640, 410)
await p.waitForTimeout(1500)
ok((await p.locator('aside.info, aside.bp').count()) === 0, 'a guest\'s click on a building opens no card and no panel')

await p.goto(`${MAP}/`)
await p.waitForTimeout(4000)
ok(new URL(p.url()).pathname === '/map/voorbeeld-publiek', 'next time, without a map in the address: the public map looked at last', p.url())
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('guest')
