// "Tijdlijn": a guest gets no history; a token that names it, or a logged-in user, gets the months to choose from. A
// month colours the buildings and the legend by that month's classes, a line counts the buildings that had another
// class then, and off is now again.   node e2e/history.mjs (map + stub running)
// With E2E_SHOTS=<folder> it also saves two screenshots there (made-up data only).
import { MAP, accept, browser, done, login, ok, page, post, started, stubLog } from './lib.mjs'

const SHOTS = process.env.E2E_SHOTS
const RISK = ['a', 'b', 'c', 'd', 'e']
const RECOVERY = ['table', 'pile_in_wall', 'pile_lowering', 'injection', 'unknown', null, null, null]
// the stub's made-up grid and history (e2e/stub.mjs): 400 buildings; every tenth had another drystand letter until
// 2025-08, every 25th from the second came in 2026-02, every 15th from the fourth was "indicative" until 2025-02
const N = 400
const absentIn = (n, m) => n % 25 === 1 && m < '2026-02'
const drystandIn = (n, m) => (n % 10 === 0 && m < '2025-08' ? RISK[(n + 2) % 5] : RISK[n % 5])
function drystandLegend(m) {
  const rows = Object.fromEntries(RISK.map((r) => [r.toUpperCase(), 0]))
  for (let n = 0; n < N; n++) if (!absentIn(n, m)) rows[drystandIn(n, m).toUpperCase()]++
  return rows
}
const changedDrystand = (m) => [...Array(N).keys()].filter((n) => !absentIn(n, m) && drystandIn(n, m) !== RISK[n % 5]).length
const absentCount = (m) => [...Array(N).keys()].filter((n) => absentIn(n, m)).length
// drawn by "Funderingstype" (established, not recovered) now, and not in 2024-08 (then "indicative")
const changedType = [...Array(N).keys()].filter((n) => n % 15 === 3 && RECOVERY[n % 8] === null).length

const historyAsked = async () => (await stubLog()).tiles.some((t) => t.source === 'building_history')
const data = (p) => p.waitForFunction(() => window.__ctl?.data?.buildings?.length === 400 && !window.__ctl.data.busy, null, { timeout: 30000 }).catch(() => {})

const b = await browser()

// ---- a guest: no history asked, no Tijdlijn ----
await post('/__reset')
let p = await page(b)
await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
await accept(p, 15000)
await started(p)
await data(p)
await p.waitForTimeout(1000)
ok(!(await historyAsked()) && (await p.locator('section.history').count()) === 0, 'a guest: the history is not asked for, no Tijdlijn')

// ---- a guest whose token names the history: asked, and the Tijdlijn is there ----
await post('/__src', { src: 'building_history' })
await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
await accept(p, 15000)
await started(p)
await data(p)
await p.locator('section.history').waitFor({ timeout: 15000 }).catch(() => {})
ok((await historyAsked()) && (await p.locator('section.history').count()) === 1, 'a token that names the history: asked with the token, and the Tijdlijn is offered')
await p.context().close()
await post('/__reset')

// ---- a logged-in user ----
p = await page(b)
await login(p, '/map/eigen-kaart?view=flat&debug')
await started(p)
await data(p)
await p.locator('section.history').waitFor({ timeout: 15000 }).catch(() => {})
ok((await historyAsked()) && (await p.locator('section.history').count()) === 1, 'a logged-in user: the history is asked for, the Tijdlijn is offered')
const tilesAsked = (await stubLog()).tiles.filter((t) => t.source === 'building_history')
ok(tilesAsked.length > 0 && tilesAsked.every((t) => t.token && t.status === 200), 'the history is asked with the mapset\'s tile token', tilesAsked.slice(0, 3))

// the own mapset's drystand layer is under its subject "Risico" (a tab of the mapset)
await p.getByRole('tab', { name: 'Risico', exact: true }).click()
await p.getByRole('radio', { name: 'Droogstand', exact: true }).click()
await p.waitForTimeout(1500)
const legend = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.legend-card button.row')].map((r) => [r.querySelector('.name')?.textContent.trim() ?? '', Number((r.querySelector('.count')?.textContent ?? '').replace(/\D/g, '')) || 0])))
const line = () => p.locator('section.history .line').innerText().catch(() => '')
const hint = await p.locator('section.history .hint').innerText().catch(() => '')
const now = await legend()
ok(hint.includes('augustus 2024'), 'off: it says from when the history goes back', hint)
ok(JSON.stringify(now) === JSON.stringify(drystandLegend('2026-11')), 'off: the legend counts the classes of now', now)
if (SHOTS) await p.screenshot({ path: `${SHOTS}/history-off.png` })

// on: the first month
await p.locator('section.history .switch').click()
await p.waitForTimeout(1500)
const first = await legend()
ok(JSON.stringify(first) === JSON.stringify(drystandLegend('2024-08')), 'on, at the first month: the legend counts that month\'s classes', { got: first, want: drystandLegend('2024-08') })
const l1 = await line()
ok(l1 === `${changedDrystand('2024-08')} panden veranderden van klasse sinds augustus 2024 · ${absentCount('2024-08')} panden kwamen er later bij`, 'the line counts the buildings that changed class since then, and those that came later', l1)
ok((await p.locator('section.history .now').innerText()) === 'augustus 2024', 'the month in words beside the name')
// on the flat map: a building whose letter differed is painted over in that month's colour, its row the month's
const painted = await p.evaluate(() => {
  const c = window.__ctl
  const layer = c.flatLayers.find((l) => l.endsWith('-history'))
  const ids = layer ? new Set(c.map.getFilter(layer).flat(3).filter((v) => typeof v === 'string' && v.startsWith('NL.'))) : new Set()
  const id = 'NL.IMBAG.Pand.0344100000000010'
  const b = c.data.index.get(id.slice(-16))
  const row = c.result.rows[b]
  return { layer: !!layer, has: ids.has(id), count: ids.size, row: c.ui.legend.sections[0].rows[row & 255]?.name, rendered: layer ? c.map.queryRenderedFeatures({ layers: [layer] }).length : 0 }
})
ok(painted.layer && painted.has && painted.row === 'C' && painted.count === changedDrystand('2024-08') + absentCount('2024-08') && painted.rendered > 0,
  'the flat map paints the buildings of another colour then in that colour (building 10: C then, A now)', painted)
if (SHOTS) await p.screenshot({ path: `${SHOTS}/history-on.png` })

// the slider: the month the letters changed, and the last month
const setMonth = async (i) => {
  await p.evaluate((i) => { const r = document.querySelector('section.history input[type=range]'); r.value = String(i); r.dispatchEvent(new Event('input', { bubbles: true })) }, i)
  await p.waitForTimeout(1200)
}
await setMonth(2)
ok(JSON.stringify(await legend()) === JSON.stringify(drystandLegend('2025-08')) && (await line()) === `Geen panden veranderden van klasse sinds augustus 2025 · ${absentCount('2025-08')} panden kwamen er later bij`,
  'in 2025-08 the letters are those of now; the buildings that came later are not counted', { legend: await legend(), line: await line() })
await setMonth(5)
ok((await line()) === 'Geen panden veranderden van klasse sinds november 2026' && !(await p.evaluate(() => window.__ctl.flatLayers.some((l) => l.endsWith('-history')))),
  'the last month: nothing changed since, nothing painted over', await line())
await p.getByRole('tab', { name: 'Fundering', exact: true }).click()
await p.getByRole('radio', { name: 'Funderingstype', exact: true }).click()
await setMonth(0)
ok((await line()).startsWith(`${changedType} panden veranderden van klasse sinds augustus 2024`), 'another layer with a history follows the same month (Funderingstype: "indicative" then)', await line())

// off: now again
await p.getByRole('tab', { name: 'Risico', exact: true }).click()
await p.getByRole('radio', { name: 'Droogstand', exact: true }).click()
await p.locator('section.history .switch').click()
await p.waitForTimeout(1500)
ok(JSON.stringify(await legend()) === JSON.stringify(now) && !(await p.evaluate(() => window.__ctl.flatLayers.some((l) => l.endsWith('-history')))) && (await p.locator('section.history .line').count()) === 0,
  'off: the legend and the map are those of now again', await legend())
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('history')
