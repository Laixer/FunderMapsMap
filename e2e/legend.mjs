// The legend's rows are switches: one off hides its buildings, "Alles tonen" brings them back; another layer starts with
// every row on.   node e2e/legend.mjs (map + stub running)
import { MAP, accept, browser, done, ok, page, post, started } from './lib.mjs'

const b = await browser()
const p = await page(b)
await post('/__reset')
await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
await accept(p, 15000)
await started(p)
await p.getByRole('radio', { name: 'Hersteld', exact: true }).click()
await p.waitForTimeout(2500)
const rows = () => p.evaluate(() => [...document.querySelectorAll('.legend-card button.row')].map((r) => ({ name: r.querySelector('.name')?.textContent.trim() ?? '', pressed: r.getAttribute('aria-pressed'), off: r.classList.contains('off') })))
// the coloured buildings on the 2D map, and how many of them lie in the legend row named
const drawn = (name) => p.evaluate((name) => {
  const c = window.__ctl
  const key = c.ui.legend.sections.flatMap((s) => s.rows).find((r) => r.name === name)?.key ?? null
  const layers = c.flatLayers.filter((l) => !l.endsWith('-context'))
  const ids = new Set(c.map.queryRenderedFeatures({ layers }).map((f) => String(f.properties.building_id).slice(-16)))
  let total = 0, inRow = 0
  for (const id of ids) { const b = c.data.index.get(id); if (b === undefined) continue; total++; if (c.result.rows[b] === key) inRow++ }
  return { total, inRow }
}, name)
const r0 = await rows()
ok(r0.length >= 4 && r0.every((r) => r.pressed === 'true') && (await p.locator('.legend-card .all').count()) === 0, 'every legend row is a switch, all on, and nothing asks to show all', r0)
const ROW = r0[0]?.name
const before = await drawn(ROW)
await p.locator('.legend-card button.row').first().click()
await p.waitForTimeout(2000)
const r1 = await rows()
const after = await drawn(ROW)
ok(r1[0].pressed === 'false' && r1[0].off && r1.slice(1).every((r) => r.pressed === 'true'), 'a click switches that row off, only that one', r1)
ok(before.inRow > 0 && after.inRow === 0 && after.total > 0, `its buildings ("${ROW}") lose their colour, the others keep theirs`, { before, after })
ok((await p.locator('.legend-card .all').count()) === 1, '"Alles tonen" appears')
await p.locator('.legend-card .all').click()
await p.waitForTimeout(2000)
ok((await rows()).every((r) => !r.off) && (await drawn(ROW)).inRow === before.inRow && (await p.locator('.legend-card .all').count()) === 0, '"Alles tonen" brings every row back, on the legend and on the map')
await p.locator('.legend-card button.row').first().click()
await p.waitForTimeout(800)
await p.getByRole('radio').first().click()
await p.waitForTimeout(1200)
await p.getByRole('radio', { name: 'Hersteld', exact: true }).click()
await p.waitForTimeout(1500)
ok((await rows()).every((r) => !r.off), 'another layer and back: every row on again', await rows())
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('legend')
