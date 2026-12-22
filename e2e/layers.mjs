// "Kaartlagen" as one block with the legend: a layer that is on opens and shows its classes under its own name (the
// parts of a combined layer each under theirs), a layer that is off shows its name and colour strip only, no layer name
// is in the panel twice, the count, its area and the filter are said once at the head of the block, the closing rows
// stay under the classes, classes without buildings fold into one line, and "Tijdlijn", "Wat als" and "Gebiedscijfers"
// come after the block. A computer and a phone.   node e2e/layers.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

/** per layer of the list: its name, whether it is chosen, and the classes (and section titles) shown under it */
const items = (p) => p.locator('.legend-card .item').evaluateAll((els) => els.map((e) => ({
  name: e.querySelector('.layer span')?.textContent.trim() ?? '',
  chosen: e.querySelector('.layer')?.getAttribute('aria-checked') === 'true',
  open: !!e.querySelector('.classes'),
  rows: [...e.querySelectorAll('.classes .row .name')].map((r) => r.textContent.trim()),
  titles: [...e.querySelectorAll('.classes .section')].map((s) => s.textContent.trim()).filter(Boolean),
})))
/** how often a text stands in the panel as a layer name, a section title or a heading */
const times = (p, text) => p.locator('aside.panel').evaluate((panel, text) =>
  [...panel.querySelectorAll('.layer span:first-child, .section, .legend-head strong, h2, h3, .cap')].filter((e) => e.textContent.trim() === text).length, text)
const ready = (p) => p.waitForFunction(() => window.__ctl.ui.legend.total !== '' && !window.__ctl.data.busy, null, { timeout: 20000 }).catch(() => {})

// ---- a user's own mapset, the combined foundation layer chosen (as it opens) ----
{
  const p = await page(b)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await ready(p)
  await p.waitForTimeout(800)
  let it = await items(p)
  const combined = it.find((x) => x.chosen)
  ok(combined?.name === 'Funderingstype en hersteld' && it.length === 3, 'the mapset opens on its combined layer', it)
  const parts = it.filter((x) => !x.chosen)
  ok(parts.every((x) => x.open && x.rows.length > 0 && x.titles.length === 0), 'its classes stand under its parts, each under its own name, without a heading that repeats it', parts)
  const names = it.map((x) => x.name)
  const twice = []
  for (const n of names) if ((await times(p, n)) !== 1) twice.push([n, await times(p, n)])
  ok(twice.length === 0 && (await p.locator('.legend-head strong').count()) === 0, 'no layer name is in the panel twice', twice)

  // one layer chosen: its classes directly under its name, in sight without scrolling; the others closed
  await p.getByRole('radio', { name: 'Hersteld', exact: true }).click()
  await p.waitForTimeout(1200)
  it = await items(p)
  ok(it.filter((x) => x.open).map((x) => x.name).join() === 'Hersteld', 'one layer chosen: only it is open; a layer that is off shows its name and colour strip only', it)
  const geo = await p.evaluate(() => {
    const item = [...document.querySelectorAll('.legend-card .item')].find((e) => e.querySelector('.layer[aria-checked="true"]'))
    const name = item.querySelector('.layer').getBoundingClientRect()
    const rows = [...item.querySelectorAll('.classes button.row')].map((r) => r.getBoundingClientRect())
    const body = document.querySelector('aside.panel .body').getBoundingClientRect()
    return { gap: Math.round(rows[0].top - name.bottom), lastBottom: Math.round(rows.at(-1).bottom), bodyBottom: Math.round(body.bottom), scrolled: document.querySelector('aside.panel .body').scrollTop }
  })
  ok(geo.gap >= 0 && geo.gap <= 16 && geo.lastBottom <= geo.bodyBottom && geo.scrolled === 0, 'its classes start right under its name and are in sight without scrolling', geo)
  // the count, its area and the filter: once, at the head of the block, over the layers
  const total = await p.locator('.legend-card .legend-head .muted').innerText()
  ok(/^[\d.]+ panden in ± [\d.,]+ km² rond het beeld$/.test(total.trim()) && (await p.getByText(/panden in ± .* km² rond het beeld/).count()) === 1 && (await p.locator('aside.panel button.area').count()) === 1,
    'the count and "Telgebied tonen op de kaart" are said once, at the head of "Kaartlagen"', total)
  await p.evaluate(() => window.__ctl.setFilter([{ field: 'construction_year', op: 'lt', value: 1950 }]))
  await p.locator('.legend-card .chip').first().waitFor({ timeout: 10000 }).catch(() => {})
  await p.waitForTimeout(1200)
  const order = await p.evaluate(() => {
    const y = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? null
    return { chips: y('.legend-card .filtered'), layers: y('.legend-card .layers'), n: document.querySelectorAll('aside.panel .filtered').length }
  })
  ok(order.n === 1 && order.chips !== null && order.chips < order.layers, 'the filter is said once, at the head of the block, over the layers', order)
  it = await items(p)
  const own = it.find((x) => x.chosen)
  ok(own.rows.at(-1) === 'Buiten het filter' && own.rows.includes('Niet in deze laag'), '"Niet in deze laag" and "Buiten het filter" close the classes, under them', own.rows)
  await p.locator('.legend-card').getByRole('button', { name: 'Wis filter' }).click()
  await p.waitForTimeout(800)

  // two layers together: each open with its own classes, "Niet in deze lagen" and the note under the last one
  await p.getByRole('radio', { name: 'Funderingstype', exact: true }).click()
  await p.waitForTimeout(800)
  await p.getByRole('checkbox', { name: 'Hersteld samen met andere lagen tonen', exact: true }).check()
  await p.waitForTimeout(1200)
  it = await items(p)
  const open = it.filter((x) => x.open)
  ok(open.map((x) => x.name).sort().join() === 'Funderingstype,Hersteld' && open.every((x) => x.rows.length >= 3), 'two layers together: each opens with its own classes', open)
  const note = await p.locator('.legend-card .note').allInnerTexts()
  ok(note.length === 1 && note[0].includes('hoogst in de lijst'), '…and the note on overlaps is said once, under the classes', note)
  // the classes of a stacked layer are switches as before
  const before = await p.locator('.legend-card .classes button.row[aria-pressed="false"]').count()
  await p.locator('.legend-card .classes button.row').first().click()
  await p.waitForTimeout(800)
  ok(before === 0 && (await p.locator('.legend-card .classes button.row[aria-pressed="false"]').count()) === 1 && (await p.locator('.legend-card .all').count()) === 1, 'a class is a switch, "Alles tonen" comes', before)
  await p.locator('.legend-card .all').click()
  await p.waitForTimeout(600)

  // "Tijdlijn", "Wat als" and "Gebiedscijfers" come after the block
  const after = await p.evaluate(() => {
    const y = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? null
    return { block: document.querySelector('.legend-card').getBoundingClientRect().bottom, history: y('section.history'), figures: y('aside.panel .figures'), settings: y('aside.panel .settings') }
  })
  ok(after.history !== null && after.history > after.block && after.figures > after.block && after.settings > after.figures, '"Tijdlijn" and "Gebiedscijfers" come after the block, "Weergave" last', after)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- classes without buildings fold into one line, which opens them ----
await post('/__mapsets', { wide: true })
{
  const p = await page(b)
  await login(p, '/map/alle-onderwerpen?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await ready(p)
  await p.getByRole('tab', { name: 'Rapportage', exact: true }).click()
  await p.waitForTimeout(1200)
  const line = p.locator('.legend-card .empties')
  const all = await p.evaluate(() => window.__ctl.ui.legend.sections[0].rows.filter((r) => r.empty).length)
  ok((await line.count()) === 1 && (await line.innerText()).trim() === `${all} klassen zonder panden` && (await line.getAttribute('aria-expanded')) === 'false' && all >= 2,
    'a layer whose classes have no buildings here: one line says how many', { all, line: await line.innerText().catch(() => '') })
  ok((await p.locator('.legend-card .classes button.row').count()) === 0 && (await items(p)).find((x) => x.chosen).rows.includes('Niet in deze laag'), '…the classes are folded behind it, "Niet in deze laag" stays', await items(p))
  await line.click()
  await p.waitForTimeout(400)
  ok((await p.locator('.legend-card .classes button.row').count()) === all && (await line.getAttribute('aria-expanded')) === 'true' && (await line.innerText()).trim() === 'Klassen zonder panden verbergen', 'the line opens them, and folds them again', await line.innerText())
  await line.click()
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await post('/__mapsets', { wide: false })

// ---- "Uitvoerder": a class the map draws and the mapset's own legend lacks has its row, its buildings and its colour ----
await post('/__mapsets', { contractor: true })
{
  const p = await page(b)
  await login(p, '/map/uitvoerders?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await ready(p)
  const rows = await p.evaluate(() => window.__ctl.ui.legend.sections.flatMap((s) => s.rows).map((r) => ({ name: r.name, color: r.color, count: r.count })))
  const of = (name) => rows.filter((r) => r.name === name)
  const [gemeente, bureau, rest] = ['Gemeente Rotterdam', 'Ingenieursbureau Rotterdam', 'Overig'].map(of)
  ok(bureau.length === 1 && gemeente.length === 1 && rest.length === 1 && [bureau, gemeente, rest].every(([r]) => r.count && String(r.count) !== '0'), 'a contractor the mapset\'s legend lacks has one row with its buildings, and "Overig" is there once', rows)
  ok(new Set(rows.map((r) => r.color)).size === rows.length, '…every class in a colour of its own', rows)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await post('/__mapsets', { contractor: false })

// ---- a phone: the chosen layer's classes under its name, in the panel's own view ----
{
  const p = await page(b, PHONE)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await ready(p)
  if (await p.locator('aside.panel.collapsed').count()) await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(600)
  await p.getByRole('radio', { name: 'Hersteld', exact: true }).click()
  await p.waitForTimeout(1000)
  const geo = await p.evaluate(() => {
    const item = [...document.querySelectorAll('.legend-card .item')].find((e) => e.querySelector('.layer[aria-checked="true"]'))
    const name = item.querySelector('.layer').getBoundingClientRect()
    const row = item.querySelector('.classes button.row').getBoundingClientRect()
    return { gap: Math.round(row.top - name.bottom), h: Math.round(row.height), w: Math.round(row.width), right: Math.round(row.right), vw: innerWidth }
  })
  ok(geo.gap >= 0 && geo.gap <= 16 && geo.h >= 44 && geo.right <= geo.vw, 'a phone: the classes under the name, 44 px under a finger, inside the screen', geo)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('layers')
