// "Vraag de kaart": a user asks, the stand-in answers with actions (no model), the map runs them and counts itself.
//   node e2e/ask.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started, stubLog } from './lib.mjs'

const b = await browser()
await post('/__reset')

// a guest gets no chat
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat`)
  await accept(p, 15000)
  await p.waitForTimeout(2500)
  ok((await p.getByRole('button', { name: 'Vraag de kaart' }).count()) === 0, 'a guest gets no "Vraag de kaart"')
  await p.context().close()
}

const p = await page(b)
await login(p, '/map/eigen-kaart?view=flat&debug')
await accept(p, 3000)
await started(p)
await p.waitForFunction(() => window.__ctl.ui.legend.total !== '' && !window.__ctl.data.busy, null, { timeout: 20000 })
await p.waitForTimeout(800)
const nl = (n) => n.toLocaleString('nl-NL')
const text = async (sel) => ((await p.locator(sel).last().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
/** the legend's rows: name and count */
const legend = () => p.evaluate(() => [...document.querySelectorAll('.legend-card .row')].map((r) => ({
  name: r.querySelector('.name')?.textContent.trim() ?? '', count: Number((r.querySelector('.count')?.textContent ?? '').replace(/\D/g, '')) || 0, layer: r.tagName === 'BUTTON',
})))
const layerSum = (rows) => rows.filter((r) => r.layer).reduce((s, r) => s + r.count, 0)
const input = p.locator('#ask-input')
async function askIt(q) {
  const before = await p.locator('#ask-card .msg.bot, #ask-card .alert').count()
  await input.fill(q)
  await input.press('Enter')
  await p.waitForFunction((n) => document.querySelectorAll('#ask-card .msg.bot:not(.busy), #ask-card .alert').length > n && !window.__ctl.ui.ask.busy, before, { timeout: 30000 }).catch(() => {})
}

// opened with its key, the field ready to type in
await p.evaluate(() => (document.activeElement)?.blur())
await p.keyboard.press('v')
await p.locator('#ask-card').waitFor({ timeout: 5000 }).catch(() => {})
ok((await p.locator('#ask-card').count()) === 1 && (await p.evaluate(() => document.activeElement?.id)) === 'ask-input', '"V" opens the card, with the question field focused')
ok((await p.getByRole('log', { name: 'Gesprek met de kaart' }).count()) === 1, 'the conversation is a live log for a screen reader')

// a filter: a chip, the legend counts only what passes, the 2D map draws only that
const rows0 = await legend()
const total = await p.evaluate(() => window.__ctl.data.buildings.length)
await askIt('Laat alleen houten palen zien')
const wood = await p.evaluate(() => window.__ctl.data.buildings.filter((b) => String(b.foundation_type).startsWith('wood')).length)
const chips = await p.locator('.legend-card .chip').allInnerTexts()
ok(chips.length === 1 && chips[0].includes('Houten paal'), 'a chip under the legend\'s title says the filter', chips)
ok((await p.locator('#ask-card .chip').count()) === 1, '…and in the card')
const rows1 = await legend()
const out = rows1.find((r) => r.name === 'Buiten het filter')
ok(layerSum(rows1) < layerSum(rows0) && out?.count === total - wood, `the legend counts drop; "Buiten het filter" holds the other ${total - wood}`, { before: layerSum(rows0), after: layerSum(rows1), out })
// the filter reaches the drawn map one frame later: wait until the map has drawn it (a slow machine needs it)
await p.evaluate(() => new Promise((r) => { const m = window.__ctl.map; m.once('idle', r); m.triggerRepaint(); setTimeout(r, 5000) }))
const drawn = await p.evaluate(() => {
  const c = window.__ctl
  const layers = c.flatLayers.filter((l) => !l.endsWith('-context'))
  const ids = new Set(c.map.queryRenderedFeatures({ layers }).map((f) => String(f.properties.building_id).slice(-16)))
  let all = 0, notWood = 0
  for (const id of ids) { const b = c.data.index.get(id); if (b === undefined) continue; all++; if (!String(c.data.buildings[b].foundation_type).startsWith('wood')) notWood++ }
  return { all, notWood }
})
ok(drawn.all > 0 && drawn.notWood === 0, 'the 2D map colours only buildings that pass', drawn)
ok((await text('#ask-card .msg.bot .reply')) === 'Ik laat alleen de panden op houten palen zien.' && (await text('#ask-card .msg.bot .answer')).startsWith(`${nl(wood)} van ${nl(total)} panden in beeld`),
  'the model\'s short reply, and under it the map\'s own count', await text('#ask-card .msg.bot'))

// a count: the map counts, with the filter and the question's condition
await askIt('Hoeveel zijn er van voor 1930?')
const n1930 = await p.evaluate(() => window.__ctl.data.buildings.filter((b) => String(b.foundation_type).startsWith('wood') && b.construction_year < 1930).length)
const answer = await text('#ask-card .msg.bot .answer')
ok(answer === `${nl(n1930)} van ${nl(total)} panden in beeld voldoen: Houten paal (ook met oplanger) · Bouwjaar vóór 1930`, 'a count is answered by the map, in Dutch, with its number', { answer, n1930 })
const asked = (await stubLog()).ask
const ctx = asked[1]?.context
ok(ctx?.filter?.[0]?.field === 'foundation' && ctx.view?.is3d === false && ctx.layers?.length >= 2 && ctx.mapset === 'Gemeente Voorbeeld',
  'the question went with the map\'s state: mapset, layers, filter, view', ctx)
ok(ctx?.history?.length === 2 && ctx.history[1].role === 'assistant' && ctx.history[1].actions?.[0]?.name === 'set_filter' && /Houten paal/.test(ctx.history[1].result ?? ''),
  '…and the history, with the map\'s own result for the last answer', ctx?.history)
ok(!JSON.stringify(asked).includes('0344100000'), 'no building\'s data went with the question')

// a breakdown
await askIt('Hoeveel per funderingstype?')
const brows = await p.locator('#ask-card .msg.bot').last().locator('.brow').allInnerTexts()
ok(brows.length >= 1 && brows.every((r) => /Houten paal/.test(r)), 'a breakdown by a field, over the buildings that pass', brows)

// a number field split in the map's own classes, while the answer is on its way a busy line
await input.fill('Hoeveel per bouwjaar?')
await input.press('Enter')
await p.waitForTimeout(500)
ok((await text('#ask-card .busy')) === 'Even denken…', 'while the answer is on its way: "Even denken…"', await text('#ask-card .busy'))
await p.waitForFunction(() => !window.__ctl.ui.ask.busy, null, { timeout: 30000 }).catch(() => {})
const years = await p.locator('#ask-card .msg.bot').last().locator('.brow .name').allInnerTexts()
ok(years.length >= 3 && years.every((y) => /^(Vóór 1900|\d{4}–\d{4}|2000 en later)$/.test(y.trim())), 'building years per period', years)

// go to a building: the search finds it and selects it; the chat stays in front (the right side holds one of the two)
// and its answer offers the building panel; closing that panel brings the chat back
await askIt('Ga naar pand 0344100000000210')
await p.waitForFunction(() => !!window.__ctl.ui.info, null, { timeout: 20000 }).catch(() => {})
ok((await p.locator('#ask-card').isVisible()) && (await p.locator('aside.bp').count()) === 0, 'go_to selects the building, the chat stays in front')
await p.locator('#ask-card').getByRole('button', { name: 'Open het pandpaneel' }).click()
await p.locator('aside.bp > header').first().waitFor({ timeout: 20000 }).catch(() => {})
await p.waitForTimeout(400) // the chat slides out
ok((await text('aside.bp > header')).includes('Voorbeeldstraat 12') && (await p.locator('#ask-card').count()) === 0, '"Open het pandpaneel" shows the building in place of the chat', await text('aside.bp > header'))
await p.locator('aside.bp > header').getByRole('button', { name: 'Sluiten' }).click()
await p.locator('#ask-card').waitFor({ timeout: 5000 }).catch(() => {})
await p.waitForTimeout(400) // the building panel slides out
ok((await p.locator('#ask-card').isVisible()) && (await p.locator('aside.bp').count()) === 0, 'closing the building panel brings the chat back')

// a question back
await askIt('Welke kant op?')
ok((await text('#ask-card .msg.bot')) .includes('Bedoel je de panden in beeld'), 'a question back is shown as the map\'s question')

// "Wis filter": every building back in the legend
await p.locator('.legend-card').getByRole('button', { name: 'Wis filter' }).click()
await p.waitForTimeout(800)
ok((await p.locator('.chip').count()) === 0 && layerSum(await legend()) === layerSum(rows0) && !(await legend()).some((r) => r.name === 'Buiten het filter'), '"Wis filter" brings every building back', await legend())

// the limits and a failure, in Dutch; the question comes back into the field
await askIt('Nog een vraag, te veel?')
ok((await text('#ask-card .alert')) === 'Even geduld: je hebt het maximum aantal vragen per uur bereikt.', 'a 429 says so in Dutch', await text('#ask-card .alert'))
ok((await input.inputValue()) === 'Nog een vraag, te veel?', '…and the question is back in the field to try again')
await askIt('Is er een storing?')
ok((await text('#ask-card .alert')) === 'Vraag de kaart werkt op dit moment niet. De kaart zelf werkt gewoon.', 'a 503 says the chat does not work for the moment, and that the map does', await text('#ask-card .alert'))
const history = (await stubLog()).ask.at(-1)?.context?.history ?? []
ok(!history.some((h) => /te veel/.test(h.text)), 'a question without an answer is left out of the history', history)

// Escape closes, the focus goes back to the button
await input.press('Escape')
await p.waitForTimeout(400)
ok((await p.locator('#ask-card').count()) === 0 && (await p.evaluate(() => document.activeElement?.textContent?.includes('Vraag de kaart'))), 'Esc closes the card and puts the focus back on "Vraag de kaart"')
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('ask')
