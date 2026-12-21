// "Gebiedscijfers": a guest learns where the figures are and asks the API nothing; a user gets the figures of their
// organisation's area, can narrow them to a municipality, district and neighbourhood and, with "Eigendom", to their own
// buildings (never another organisation's), and can put the hotspots on the map: with "Eigen bezit" only their own,
// through the map's "Filter op eigendom". The terugmeldingen as the Stand van het Land counts them. From a building's
// panel the figures open on its neighbourhood; a building outside the organisation's map gets the own area and a note.
// Made-up figures from the stand-in.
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
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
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
await login(p, '/map/eigen-kaart?view=flat&debug')
await accept(p, 3000)
await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
await d.waitFor({ timeout: 10000 })
await d.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
let text = (await d.innerText()).replace(/\s+/g, ' ')
ok(text.includes('Gemeente Voorbeeld') && text.includes('12.000') && text.includes('30.500 adressen'), 'the whole area of the map first: buildings and addresses', text.slice(0, 500))
ok(text.includes('model 2026.3') && text.includes('20 december 2026'), 'the model and the day it was calculated', text.slice(0, 300))
ok(text.includes('Klasse E') && text.includes('Risicoklassen per bouwdecennium') && text.includes('Funderingstypen door de tijd') && text.includes('Bandbreedtes'), 'the blocks of the Stand van het Land', text.slice(0, 200))
ok(/1\.600\s*panden/.test(text) && text.includes('600 in E'), 'the hotspots, with E and D', text.match(/Hotspots.{0,200}/)?.[0])
ok(text.includes('Terugmeldingen 59') && text.includes('17 via het meldportaal · 30 uit archiefonderzoek · 12 via melden.fundermaps.com') && text.includes('Risico herberekend 9'),
  'the terugmeldingen as the Stand van het Land counts them: every source, and where the risk was recalculated', text.match(/Terugmeldingen.{0,300}/)?.[0])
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
// ownership: every building or the organisation's own, nothing else (no other organisation to pick)
const own = d.getByLabel('Eigendom', { exact: true })
ok((await own.locator('option').allInnerTexts()).join('|') === 'Alle panden|Eigen bezit' && (await own.inputValue()) === 'all', '"Eigendom": all buildings or own holdings, all first', await own.locator('option').allInnerTexts())
await own.selectOption('own')
await p.waitForFunction(() => /eigen bezit/.test(document.querySelector('dialog .meta')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {})
ok((await statsCalls()).some((c) => c.includes('area=WK034401') && c.includes('portfolio=1')), '"Eigen bezit" asks for the own buildings of the area chosen', await statsCalls())
text = (await d.innerText()).replace(/\s+/g, ' ')
ok(/eigen bezit/.test(await d.locator('.meta').innerText()) && text.includes('Panden met een adres 480 1.220 adressen') && /\b64\s*panden/.test(text), '…every block counts them, and the card says so', text.slice(0, 400))

// the hotspots on the map: this map has no hotspot layer, so a filter (chips under the legend's title); with "Eigen
// bezit" the map's "Filter op eigendom" goes on, for the organisation's own buildings
const ownerFilter = p.getByLabel('Filter op eigendom')
ok(!(await ownerFilter.isChecked()), 'the map\'s "Filter op eigendom" is off before')
await d.getByRole('button', { name: 'Toon op de kaart' }).click()
await p.waitForTimeout(500)
ok(!(await d.isVisible()), 'the dialog closes')
const chips = (await p.locator('.legend-card .filtered').innerText().catch(() => '')).replace(/\s+/g, ' ')
ok(/droogstand/i.test(chips) && /ontwatering/i.test(chips), 'the hotspots are the filter on the map', chips)
ok((await ownerFilter.isChecked()) && (await p.evaluate(() => window.__ctl.ui.owner)) === 'Gemeente Voorbeeld', '…of the own buildings: "Filter op eigendom" is on, for the organisation', await p.evaluate(() => window.__ctl.ui.owner))
// the map's filter takes only one of the user's own organisations, never another name
await p.evaluate(() => window.__ctl.setOwnerOnly(true, 'Een Andere Corporatie'))
ok((await p.evaluate(() => window.__ctl.ui.owner)) === 'Gemeente Voorbeeld', 'the map\'s ownership filter ignores a name that is not the user\'s organisation', await p.evaluate(() => window.__ctl.ui.owner))

// opened again: the choice is remembered, ownership too
await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
await d.waitFor({ timeout: 10000 })
await p.waitForFunction(() => document.querySelector('dialog .meta strong')?.textContent === 'Centrum', null, { timeout: 10000 }).catch(() => {})
ok((await d.locator('.meta').innerText()).includes('Centrum') && (await own.inputValue()) === 'own', 'opened again: the same choice', await d.locator('.meta').innerText().catch(() => ''))
// back to every building: asked without the portfolio, and the hotspots on the map are every building's again
const before = (await statsCalls()).length
await own.selectOption('all')
await p.waitForFunction(() => !/eigen bezit/.test(document.querySelector('dialog .meta')?.textContent ?? 'eigen bezit'), null, { timeout: 10000 }).catch(() => {})
const after = (await statsCalls()).slice(before)
ok(after.some((c) => c.includes('area=WK034401') && !c.includes('portfolio=1')), '"Alle panden" asks for every building again', after)
await d.getByRole('button', { name: 'Toon op de kaart' }).click()
await p.waitForTimeout(300)
ok(!(await ownerFilter.isChecked()), '…and "Toon op de kaart" turns "Filter op eigendom" off')
ok(p.errors.length === 0, 'no script errors (user)', p.errors)
await p.context().close()

// an organisation that owns no buildings in our data: "Eigen bezit" says so and asks nothing
{
  await post('/__stats', { portfolio: false })
  const q = await page(b)
  await login(q, '/map/eigen-kaart?view=flat')
  await accept(q, 3000)
  await q.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const e = q.getByRole('dialog', { name: 'Gebiedscijfers' })
  await e.waitFor({ timeout: 10000 })
  await e.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  const n = (await statsCalls()).length
  await e.getByLabel('Eigendom', { exact: true }).selectOption('own')
  await e.getByText(/Op die naam staan nu geen panden/).waitFor({ timeout: 5000 }).catch(() => {})
  const t = (await e.innerText()).replace(/\s+/g, ' ')
  ok(/op naam van Gemeente Voorbeeld staan\. Op die naam staan nu geen panden/.test(t) && !t.includes('Panden met een adres'), 'no own buildings: said so, no figures', t.slice(0, 400))
  ok((await e.getByRole('link', { name: 'Neem contact op' }).getAttribute('href'))?.startsWith('mailto:'), '…with the way to have them linked')
  ok(!(await statsCalls()).slice(n).some((c) => c.includes('portfolio=1')), '…and nothing asked of the API', (await statsCalls()).slice(n))
  ok(q.errors.length === 0, 'no script errors (no own buildings)', q.errors)
  await q.context().close()
  await post('/__stats', { portfolio: true })
}
// an API from before the terugmeldingen: the meldingen it does send, as before
{
  await post('/__stats', { feedback: false })
  const q = await page(b)
  await login(q, '/map/eigen-kaart?view=flat')
  await accept(q, 3000)
  await q.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const e = q.getByRole('dialog', { name: 'Gebiedscijfers' })
  await e.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  const t = (await e.innerText()).replace(/\s+/g, ' ')
  ok(t.includes('Onderzoek en meldingen') && t.includes('Meldingen 17') && !t.includes('Risico herberekend'), 'an API without the terugmeldingen: the meldingen as before', t.match(/Onderzoek en meldingen.{0,200}/)?.[0])
  ok(q.errors.length === 0, 'no script errors (older API)', q.errors)
  await q.context().close()
  await post('/__stats', {})
}

// from a building: "Gebiedscijfers" in its panel opens on the building's neighbourhood; the district one choice away
{
  const q = await page(b)
  await login(q, '/map/eigen-kaart/building/0344100000000210?view=flat')
  await accept(q, 3000)
  const way = q.locator('aside.bp').getByRole('button', { name: /^Gebiedscijfers/ })
  await way.waitFor({ timeout: 15000 }).catch(() => {})
  ok((await way.count()) === 1 && (await way.innerText()).includes('Voorbeeldbuurt'), 'the building panel: "Gebiedscijfers", with the building\'s neighbourhood', await way.innerText().catch(() => ''))
  const n = (await statsCalls()).length
  await way.click()
  const e = q.getByRole('dialog', { name: 'Gebiedscijfers' })
  await e.waitFor({ timeout: 10000 })
  await q.waitForFunction(() => document.querySelector('dialog .meta strong')?.textContent === 'Voorbeeldbuurt', null, { timeout: 10000 }).catch(() => {})
  const chosen = await Promise.all(['Gemeente', 'Wijk', 'Buurt'].map((l) => e.getByLabel(l, { exact: true }).inputValue().catch(() => null)))
  ok(chosen.join('|') === 'GM0344|WK034401|BU03440101' && (await e.locator('.meta strong').innerText()) === 'Voorbeeldbuurt', 'opened on the building\'s neighbourhood, its district and municipality chosen above it', chosen)
  const calls = (await statsCalls()).slice(n)
  ok(calls.some((c) => c.includes('area=BU03440101')) && !calls.some((c) => c.includes('area=fence')), '…asked for that neighbourhood only', calls)
  ok((await e.locator('.notice').filter({ hasText: 'buiten het gebied' }).count()) === 0, '…and no note: the map holds it')
  await e.getByLabel('Buurt', { exact: true }).selectOption('')
  await q.waitForFunction(() => document.querySelector('dialog .meta strong')?.textContent === 'Centrum', null, { timeout: 10000 }).catch(() => {})
  ok((await e.locator('.meta strong').innerText()) === 'Centrum', 'the whole district, one choice away', await e.locator('.meta strong').innerText())
  await q.keyboard.press('Escape')
  await q.waitForTimeout(300)
  ok(!(await e.isVisible()) && (await q.locator('aside.bp').count()) === 1, 'Escape closes the figures, the building panel stays')
  ok(q.errors.length === 0, 'no script errors (from a building)', q.errors)
  await q.context().close()
}

// a building outside the organisation's map: the figures of the own area, and a note that says why
{
  const q = await page(b)
  await login(q, '/map/eigen-kaart/building/0599100000000001?view=flat')
  await accept(q, 3000)
  const way = q.locator('aside.bp').getByRole('button', { name: /^Gebiedscijfers/ })
  await way.waitFor({ timeout: 15000 }).catch(() => {})
  if (await way.count()) {
    await way.click()
    const e = q.getByRole('dialog', { name: 'Gebiedscijfers' })
    await e.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
    const t = (await e.innerText()).replace(/\s+/g, ' ')
    ok(t.includes('Dit pand ligt buiten het gebied van de kaart van uw organisatie') && (await e.locator('.meta strong').innerText()) === 'Gemeente Voorbeeld', 'outside the map: the note, and the figures of the own area', t.slice(0, 400))
    await e.getByLabel('Gemeente', { exact: true }).selectOption('GM0344')
    await q.waitForTimeout(300)
    ok((await e.locator('.notice').filter({ hasText: 'buiten het gebied' }).count()) === 0, '…the note goes with the user\'s own choice')
  } else ok(false, 'a building outside the map: its panel has "Gebiedscijfers"')
  ok(q.errors.length === 0, 'no script errors (outside)', q.errors)
  await q.context().close()
}
await b.close()
done('area')
