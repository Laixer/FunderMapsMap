// "Gebiedscijfers": a guest learns where the figures are and asks the API nothing; a user gets the figures of their
// organisation's area, can narrow them to a municipality, district and neighbourhood and to their own buildings, and can
// put the hotspots on the map. Made-up figures from the stand-in.
//   node e2e/area.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, stubLog } from './lib.mjs'

const b = await browser()
await post('/__reset')
const statsCalls = async () => (await stubLog()).stats

// a guest on the public map: the way in, the public page, and no call for figures
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat`)
  await accept(p, 15000)
  await p.getByRole('button', { name: /Gebiedscijfers/ }).click()
  const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
  await d.waitFor({ timeout: 10000 })
  const text = (await d.innerText()).replace(/\s+/g, ' ')
  ok(/abonnement/i.test(text) && (await d.getByRole('button', { name: 'Inloggen' }).count()) === 1, 'a guest: what the figures are for, and the way in', text.slice(0, 300))
  ok((await d.getByRole('link', { name: 'Stand van het Land' }).getAttribute('href')) === 'https://fundermaps.com/stand-van-het-land.html', '…and the public page for the country and the provinces')
  ok((await statsCalls()).length === 0, '…and nothing is asked of the API', await statsCalls())
  await p.keyboard.press('Escape')
  ok(!(await d.isVisible()), 'Escape closes it')
  ok(p.errors.length === 0, 'no script errors (guest)', p.errors)
  await p.context().close()
}

// a user on the organisation's own map
const p = await page(b)
await login(p, '/map/eigen-kaart?view=flat')
await accept(p, 3000)
await p.getByRole('button', { name: /Gebiedscijfers/ }).click()
const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
await d.waitFor({ timeout: 10000 })
await d.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
let text = (await d.innerText()).replace(/\s+/g, ' ')
ok(text.includes('Gemeente Voorbeeld') && text.includes('12.000') && text.includes('30.500 adressen'), 'the whole area of the map first: buildings and addresses', text.slice(0, 500))
ok(text.includes('model 2026.3') && text.includes('20 december 2026'), 'the model and the day it was calculated', text.slice(0, 300))
ok(text.includes('Klasse E') && text.includes('Risicoklassen per bouwdecennium') && text.includes('Funderingstypen door de tijd') && text.includes('Bandbreedtes'), 'the blocks of the Stand van het Land', text.slice(0, 200))
ok(/1\.600\s*panden/.test(text) && text.includes('600 in E'), 'the hotspots, with E and D', text.match(/Hotspots.{0,200}/)?.[0])
ok((await statsCalls()).some((c) => c.includes('area=fence')), 'asked for the organisation\'s whole area', await statsCalls())

// narrow down: a municipality, then a district
await d.getByLabel('Gemeente', { exact: true }).selectOption('GM0344')
await d.getByLabel('Wijk', { exact: true }).waitFor({ timeout: 5000 })
ok((await d.getByLabel('Wijk', { exact: true }).locator('option').allInnerTexts()).join('|') === 'De hele gemeente|Centrum|Oost', 'the districts of the municipality', await d.getByLabel('Wijk', { exact: true }).locator('option').allInnerTexts())
await d.getByLabel('Wijk', { exact: true }).selectOption('WK034401')
await p.waitForFunction(() => document.querySelector('dialog .meta strong')?.textContent === 'Centrum', null, { timeout: 10000 }).catch(() => {})
text = (await d.innerText()).replace(/\s+/g, ' ')
ok(text.includes('Centrum') && text.includes('4.800'), 'a district: its own figures', text.slice(0, 400))
ok((await statsCalls()).some((c) => c.includes('area=WK034401')), '…asked by its code', await statsCalls())
// only the organisation's own buildings
await d.getByText('Alleen eigen bezit').click()
await p.waitForFunction(() => /eigen bezit/.test(document.querySelector('dialog .meta')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {})
ok((await statsCalls()).some((c) => c.includes('area=WK034401') && c.includes('portfolio=1')), '"Alleen eigen bezit" asks for the own buildings', await statsCalls())
ok(/eigen bezit/.test(await d.locator('.meta').innerText()), '…and says so')

// the hotspots on the map: this map has no hotspot layer, so a filter (chips under the legend's title)
await d.getByRole('button', { name: 'Toon op de kaart' }).click()
await p.waitForTimeout(500)
ok(!(await d.isVisible()), 'the dialog closes')
const chips = (await p.locator('.legend-card .filtered').innerText().catch(() => '')).replace(/\s+/g, ' ')
ok(/droogstand/i.test(chips) && /ontwatering/i.test(chips), 'the hotspots are the filter on the map', chips)

// opened again: the choice is remembered
await p.getByRole('button', { name: /Gebiedscijfers/ }).click()
await d.waitFor({ timeout: 10000 })
await p.waitForFunction(() => document.querySelector('dialog .meta strong')?.textContent === 'Centrum', null, { timeout: 10000 }).catch(() => {})
ok((await d.locator('.meta').innerText()).includes('Centrum'), 'opened again: the same choice', await d.locator('.meta').innerText().catch(() => ''))
ok(p.errors.length === 0, 'no script errors (user)', p.errors)
await b.close()
done('area')
