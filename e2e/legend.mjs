// The legend's rows are switches: one off hides its buildings, "Alles tonen" brings them back; another layer starts with
// every row on. A row under a pointer that moved there shows only its buildings; one that slid under a still pointer
// does not.   node e2e/legend.mjs (map + stub running)
import { Color, expression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec'
import RULES from '../src/engine/rules.json' with { type: 'json' }
import { evaluate } from '../src/engine/expression.ts'
import { MAP, accept, browser, done, ok, page, post, started } from './lib.mjs'

// ---- the drawing rules without a browser: our own evaluator (src/engine/expression.ts) against the style specification's,
// for every value a rule names, values it does not, and none ----
{
  const mix = (from, to, t) => ({ from, to, t })
  const spec = latest['paint_fill-extrusion']['fill-extrusion-color']
  const byte = (c) => [c.r, c.g, c.b].map((v) => Math.round((v / (c.a || 1)) * 255))
  const colour = (text) => byte(Color.parse(text))
  /** per property the values this expression compares it with; around each stop of a gradient a few */
  const named = (e, out = {}) => {
    if (!Array.isArray(e)) return out
    if (e[0] === 'get' || e[0] === 'has') out[e[1]] ??= new Set()
    if (e[0] === 'match') for (let i = 2; i < e.length - 1; i += 2) for (const v of [e[i]].flat()) (out[e[1][1]] ??= new Set()).add(v)
    if (e[0] === '==' || e[0] === '!=') (out[e[1][1]] ??= new Set()).add(e[2])
    if (e[0] === 'interpolate') for (let i = 3; i < e.length; i += 2) for (const d of [-0.4, 0, 0.3, 7]) (out[e[2][1]] ??= new Set()).add(e[i] + d)
    for (const x of e) named(x, out)
    return out
  }
  let seen = 0
  const wrong = []
  for (const [id, rule] of Object.entries(RULES)) {
    const theirs = expression.createPropertyExpression(rule.color, 'fill-extrusion-color', spec).value, passes = featureFilter(rule.filter, 'filter').filter
    // every combination of the first property's values with each value of the others
    let all = [{}]
    for (const [k, values] of Object.entries(named(['all', rule.filter, rule.color]))) all = all.flatMap((p) => [p, ...[...values, ...(rule.color[0] === 'interpolate' ? [] : ['onbekend'])].map((v) => ({ ...p, [k]: v }))])
    for (const p of all) {
      seen++
      const feature = { type: 'Polygon', properties: p }, drawn = passes({ zoom: 16 }, feature)
      if (drawn !== (evaluate(rule.filter, p, mix) === true)) { wrong.push([id, p, 'filter']); continue }
      if (!drawn) continue
      const c = evaluate(rule.color, p, mix), want = byte(theirs.evaluate({ zoom: 16 }, feature))
      const got = c?.from ? colour(c.from).map((v, i) => Math.round(v + (colour(c.to)[i] - v) * c.t)) : colour(c)
      if (got.some((v, i) => Math.abs(v - want[i]) > 1)) wrong.push([id, p, got, want])
    }
  }
  ok(seen > 1000 && !wrong.length, `every drawing rule gives the style specification's own answer (${seen} cases)`, wrong.slice(0, 3))
}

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
  // "Weergave" unfolded: with the filter's chips the panel is then longer than the window, for the scroll at the end
  await q.addInitScript(() => localStorage.setItem('fm-display', 'open'))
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
  const moved = await q.evaluate(() => { const l = document.querySelector('aside.panel .body'), was = l.scrollTop; l.scrollTop += 60; return l.scrollTop - was })
  await q.waitForTimeout(400)
  ok(moved > 0 && (await focus()).row === null, 'the list scrolls under the pointer: the focus goes')
  ok(q.errors.length === 0, 'no script errors', q.errors)
  await q.context().close()
}
await b.close()
done('legend')
