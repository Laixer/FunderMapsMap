// The legend's rows are switches: one off hides its buildings, "Alles tonen" brings them back; another layer starts with
// every row on. A row under a pointer that moved there shows only its buildings; one that slid under a still pointer
// does not.   node e2e/legend.mjs (map + stub running)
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
await p.context().close()

// The pointer over a row shows only its buildings, but only when the pointer moved there: a row that slides under a
// pointer standing still (a filter comes over the layers and pushes their classes down) shows nothing. A window tall
// enough for the whole panel: nothing scrolls.
{
  const q = await page(b, { viewport: { width: 1280, height: 1100 } })
  await q.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(q, 15000)
  await started(q)
  await q.waitForTimeout(2500)
  const focus = () => q.evaluate(() => ({ row: window.__ctl.focusedRow, ui: window.__ctl.ui.legend.focus }))
  const row = await q.locator('.legend-card button.row').nth(1).boundingBox()
  await q.mouse.move(row.x + 40, row.y + row.height / 2, { steps: 4 })
  await q.waitForTimeout(600)
  ok((await focus()).row !== null, 'the pointer moved onto a row: only its buildings keep their colour', await focus())
  // at rest just under the classes, beside the layer list
  const last = await q.locator('.legend-card .classes').last().boundingBox()
  const at = { x: last.x + 60, y: last.y + last.height + 14 }
  await q.mouse.move(at.x, at.y, { steps: 4 })
  await q.waitForTimeout(600)
  ok((await focus()).row === null && !(await q.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.row'), at)), '…off the rows: every colour back')
  // a filter: its chips come over the layers, and a class slides under the still pointer
  await q.evaluate(() => window.__ctl.setFilter([{ field: 'construction_year', op: 'gte', value: 1900 }]))
  await q.locator('.legend-card .chip').first().waitFor({ timeout: 10000 }).catch(() => {})
  await q.waitForTimeout(1500)
  const under = await q.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('button.row'), at)
  const f = await focus()
  ok(under && f.row === null && f.ui === null, 'a filter set: its chips push the classes down, a class slides under the still pointer, which shows nothing', { under, f })
  await q.mouse.move(at.x + 2, at.y + 1)
  await q.waitForTimeout(600)
  ok((await focus()).row !== null, '…until the pointer moves over it')
  await q.evaluate(() => { document.querySelector('aside.panel .body').scrollTop += 60 })
  await q.waitForTimeout(400)
  ok((await focus()).row === null, 'the list scrolls under the pointer: the focus goes')
  ok(q.errors.length === 0, 'no script errors', q.errors)
  await q.context().close()
}
await b.close()
done('legend')
