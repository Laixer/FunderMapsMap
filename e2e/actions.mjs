// The follow-up actions on hotspots, "Opvolging": in the building panel and in "Gebiedscijfers" a user sees what the
// organisation does about a building and how it got there, a user who may write adds an action and changes its status,
// by mouse and by keyboard; a user who may only read sees no buttons; a guest sees nothing of it and causes no call; an
// API without the routes leaves the map as it was. Made-up actions, kept by the stand-in.
//   node e2e/actions.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, stubLog } from './lib.mjs'

const pand = (n) => `0344100000${String(n).padStart(6, '0')}`
const HOT = pand(0) // two actions to begin with
const b = await browser()
await post('/__reset')
const calls = async () => (await stubLog()).actions
const writes = async () => (await calls()).filter((c) => c.call.startsWith('POST'))
const flat = (s) => s.replace(/\s+/g, ' ').trim()
const now = new Date()
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const todayWords = now.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })
const active = (p) => p.evaluate(() => { const a = document.activeElement; return `${a?.tagName ?? ''} ${a?.getAttribute('aria-label') ?? a?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60) ?? ''}` })

/** a building's panel, open for a logged-in user */
async function panel(p, n, view = '') {
  await login(p, `/map/eigen-kaart/building/${pand(n)}${view}?view=flat&debug`)
  await accept(p, 3000)
  await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 }).catch(() => {})
  await p.waitForFunction(() => !document.querySelector('aside.bp [aria-busy="true"]'), null, { timeout: 15000 }).catch(() => {})
}
const bp = (p) => p.locator('aside.bp')

// ---- a guest: nothing of it, and no call ----
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek/building/${HOT}/actions?view=flat`)
  await accept(p, 15000)
  await p.waitForTimeout(2500)
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
  await d.waitFor({ timeout: 10000 })
  await p.waitForTimeout(500)
  const text = flat(await p.locator('body').innerText())
  ok(!/Opvolging|Actie vastleggen|acties/i.test(text), 'a guest sees nothing of the actions', text.match(/.{0,60}(Opvolging|acties).{0,60}/i)?.[0])
  ok((await calls()).length === 0, '…and causes no call', await calls())
  ok(p.errors.length === 0, 'no script errors (guest)', p.errors)
  await p.context().close()
}

// ---- the building panel ----
{
  const p = await page(b)
  await panel(p, 0)
  const way = bp(p).getByRole('button', { name: /^Opvolging/ })
  await way.waitFor({ timeout: 10000 }).catch(() => {})
  ok(flat(await way.innerText().catch(() => '')).includes('2 acties'), 'the panel names the actions on this building', await way.innerText().catch(() => ''))
  await way.click()
  ok(p.url().includes(`/building/NL.IMBAG.PAND.${HOT}/actions`), 'the view has an address of its own', p.url())
  let text = flat(await bp(p).innerText())
  ok(text.indexOf('Monitoring met satellietdata') < text.indexOf('Verkennend Funderingsonderzoek (VFO)') && text.includes('Gepland op 1 februari 2027'), 'the newest action first, with its day', text)
  ok(/Afgerond op 20 november 2026 Rapport binnen, herstel geadviseerd binnen 5 jaar\. Vastgelegd door Tessa Tester op 21 november 2026 Gestart op 12 oktober 2026.*Gepland op 12 oktober 2026 Bureau gevraagd/.test(text), 'the history of an action stays: every status, who and when', text)
  ok(!/Sloop en nieuwbouw|Iemand Anders|geheim/.test(text), 'nothing of an organisation that is not the user\'s', text)

  // a new status: the form, Escape, then saving
  const change = bp(p).getByRole('button', { name: 'Status wijzigen: Monitoring met satellietdata' })
  await change.click()
  ok((await bp(p).getByLabel('Nieuwe status').inputValue()) === 'in_progress' && (await bp(p).getByLabel('Gestart op').inputValue()) === today, 'the form starts on the status that comes next, today', await bp(p).getByLabel('Nieuwe status').inputValue())
  ok((await active(p)).startsWith('SELECT'), '…with the focus on its first field', await active(p))
  await p.keyboard.press('Escape')
  ok((await bp(p).locator('form').count()) === 0 && (await bp(p).getByRole('heading', { name: 'Opvolging' }).count()) === 1, 'Escape closes the form, not the view')
  ok((await active(p)).includes('Status wijzigen: Monitoring'), '…and the focus goes back to its button', await active(p))
  ok((await writes()).length === 0, '…and nothing was written')
  await change.click()
  await bp(p).getByLabel('Nieuwe status').selectOption('completed')
  await bp(p).getByLabel(/^Toelichting/).fill('  Eerste jaar gemeten  ')
  await bp(p).getByRole('button', { name: 'Opslaan' }).click()
  await bp(p).getByText('Status opgeslagen: afgerond.').waitFor({ timeout: 5000 }).catch(() => {})
  text = flat(await bp(p).innerText())
  ok(text.includes(`Afgerond op ${todayWords} Eerste jaar gemeten`) && text.includes('Gepland op 1 februari 2027'), 'the new status is one more line; the old one stays', text)
  let w = await writes()
  ok(w.length === 1 && w[0].call.endsWith(`/building/NL.IMBAG.PAND.${HOT}/2/status`) && JSON.stringify(w[0].body) === JSON.stringify({ organization_id: 'o1', status: 'completed', date: today, note: 'Eerste jaar gemeten' }), 'asked as a new status of the second action', w)
  ok((await active(p)).includes('Status wijzigen: Monitoring'), 'the focus is back on its button', await active(p))

  // a new action, by keyboard only
  await bp(p).getByRole('button', { name: 'Actie vastleggen' }).focus()
  await p.keyboard.press('Enter')
  await p.waitForTimeout(200)
  ok((await bp(p).getByLabel('Actie', { exact: true }).locator('option:not([disabled])').allInnerTexts()).join('|') === 'Verkennend Funderingsonderzoek (VFO)|Monitoring met satellietdata|Herhaling van het VFO|Kleine herstelmaatregelen|Volledig herstel|Sloop en nieuwbouw|Verkenning resterende exploitatieduur', 'the seven kinds of action', await bp(p).getByLabel('Actie', { exact: true }).locator('option').allInnerTexts())
  ok((await bp(p).getByLabel('Status', { exact: true }).locator('option').allInnerTexts()).join('|') === 'Gepland|In uitvoering|Afgerond', 'a new action is planned, in progress or completed; not cancelled at once')
  ok(await bp(p).getByRole('button', { name: 'Opslaan' }).isDisabled(), 'no kind chosen: it cannot be saved')
  await p.keyboard.type('Volledig')
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab')
  for (let i = 0; i < 8 && !(await active(p)).startsWith('TEXTAREA'); i++) await p.keyboard.press('Tab')
  await p.keyboard.type('Vergunning aanvragen')
  await p.keyboard.press('Tab')
  ok((await active(p)) === 'BUTTON Opslaan', 'from the note one Tab to "Opslaan"', await active(p))
  await p.keyboard.press('Enter')
  await bp(p).getByText('Actie vastgelegd.').waitFor({ timeout: 5000 }).catch(() => {})
  w = await writes()
  ok(w.length === 2 && JSON.stringify(w[1].body) === JSON.stringify({ organization_id: 'o1', kind: 'full_repair', status: 'planned', date: null, note: 'Vergunning aanvragen' }), 'by keyboard: the action is written, a plan without a day', w[1])
  ok((await bp(p).locator('.list > li').count()) === 3 && flat(await bp(p).locator('.list > li').first().innerText()).startsWith('Volledig herstel Gepland'), '…and stands first of three', await bp(p).locator('.list > li').first().innerText())

  // a refused write: said in words, what was typed stays
  for (const [status, words] of [[403, 'U mag voor dit pand geen acties vastleggen.'], [500, 'Het opslaan is niet gelukt']]) {
    await post('/__actions', { fail: status })
    if (!(await bp(p).locator('form').count())) await bp(p).getByRole('button', { name: 'Actie vastleggen' }).click()
    await bp(p).getByLabel('Actie', { exact: true }).selectOption('small_repair')
    await bp(p).getByLabel(/^Toelichting/).fill('Blijft staan')
    await bp(p).getByRole('button', { name: 'Opslaan' }).click()
    await bp(p).getByRole('alert').filter({ hasText: words }).waitFor({ timeout: 5000 }).catch(() => {})
    ok((await bp(p).getByRole('alert').innerText().catch(() => '')).includes(words) && (await bp(p).getByLabel(/^Toelichting/).inputValue()) === 'Blijft staan', `a write refused with ${status}: said, and the form keeps what was typed`, await bp(p).innerText())
  }
  await p.keyboard.press('Escape')

  // back in the main view: counted
  await bp(p).getByRole('button', { name: 'Terug naar pandinformatie' }).click()
  ok(flat(await bp(p).getByRole('button', { name: /^Opvolging/ }).innerText()).includes('3 acties'), 'the main view counts them', await bp(p).getByRole('button', { name: /^Opvolging/ }).innerText())
  ok(p.errors.length === 0, 'no script errors (panel)', p.errors)
  await p.context().close()
}

// ---- a building in class D without an action: a user who may write can begin, a reader gets nothing ----
{
  const p = await page(b)
  await panel(p, 9, '/actions')
  await bp(p).getByRole('button', { name: 'Actie vastleggen' }).waitFor({ timeout: 10000 }).catch(() => {})
  ok(flat(await bp(p).innerText()).includes('Dit pand valt in klasse D of E. Leg vast wat Gemeente Voorbeeld ermee doet'), 'a link to the view: no action yet, what it is for', await bp(p).innerText())
  await p.context().close()

  await post('/__actions', { write: false })
  const r = await page(b)
  await panel(r, 9)
  await r.waitForTimeout(500)
  ok((await bp(r).getByRole('button', { name: /^Opvolging/ }).count()) === 0, 'who may only read, on a building without actions: nothing to show')
  await r.context().close()
  const q = await page(b)
  await panel(q, 0, '/actions')
  await bp(q).getByText('Monitoring met satellietdata').first().waitFor({ timeout: 10000 }).catch(() => {})
  ok((await bp(q).locator('.list > li').count()) >= 2 && (await bp(q).getByRole('button', { name: /Status wijzigen|Actie vastleggen/ }).count()) === 0, 'who may only read sees the actions, without a button to change them', await bp(q).innerText())
  await q.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const d = q.getByRole('dialog', { name: 'Gebiedscijfers' })
  await d.getByRole('list', { name: 'Acties' }).waitFor({ timeout: 15000 }).catch(() => {})
  ok((await d.locator('.rows li').count()) > 0 && (await d.getByRole('button', { name: /Status wijzigen|Nog een actie|Actie vastleggen/ }).count()) === 0, '…in Gebiedscijfers too')
  await q.context().close()

  // two organisations of the user on one building: each its own part, only the one with rows or rights
  await post('/__actions', { organizations: 2 })
  const t = await page(b)
  await panel(t, 0, '/actions')
  await bp(t).getByText('Monitoring met satellietdata').first().waitFor({ timeout: 10000 }).catch(() => {})
  ok(!flat(await bp(t).innerText()).includes('Adviesbureau Voorbeeld'), 'a second organisation with no actions and no right to add one is not shown')
  await t.context().close()
}

// ---- Gebiedscijfers ----
{
  await post('/__reset')
  const p = await page(b)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await accept(p, 3000)
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
  const section = d.locator('section.follow')
  await section.getByRole('list', { name: 'Acties' }).waitFor({ timeout: 15000 }).catch(() => {})
  let text = flat(await section.innerText())
  ok(text.includes('2 van de 1.600 hotspots hebben een actie (alle acties hier: 1 gepland, 1 in uitvoering, 1 afgerond).') && text.includes('Alleen zichtbaar voor de gebruikers van Gemeente Voorbeeld'), 'how many hotspots have an action, and where they stand', text)
  ok(/Voorbeeldstraat 4, Voorbeeldstad Kleine herstelmaatregelen Gestart op 1 december 2026/.test(text) && !/Sloop en nieuwbouw|geheim/.test(text), 'the actions with their address, the last changed first, and only the own organisation\'s', text)
  ok((await calls()).filter((c) => c.call.startsWith('GET /api/map/actions?')).every((c) => /org=o1&area=fence/.test(c.call)) && !(await calls()).some((c) => c.call.includes('/hotspots')), 'asked for the area on the screen; the hotspots only when asked for', await calls())

  // one status
  await section.getByLabel('Acties met status').selectOption('completed')
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 1, null, { timeout: 5000 }).catch(() => {})
  ok((await section.locator('.rows li').count()) === 1 && (await section.locator('.rows li').innerText()).includes('VFO'), 'one status: its actions only', await section.innerText())
  await section.getByLabel('Acties met status').selectOption('')
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 3, null, { timeout: 5000 }).catch(() => {})

  // a new status from the list
  await section.getByRole('button', { name: /^Status wijzigen: Voorbeeldstraat 4,/ }).click()
  await p.keyboard.press('Escape')
  ok((await d.isVisible()) && (await section.locator('form').count()) === 0, 'Escape in the form closes the form, not the dialog')
  ok((await active(p)).includes('Status wijzigen: Voorbeeldstraat 4'), '…and the focus goes back to its button', await active(p))
  await section.getByRole('button', { name: /^Status wijzigen: Voorbeeldstraat 4,/ }).click()
  await section.getByLabel('Nieuwe status').selectOption('cancelled')
  ok((await section.getByLabel('Geannuleerd op').inputValue()) === '', 'another status: the day goes with it until somebody gives one')
  await section.getByRole('button', { name: 'Opslaan' }).click()
  await section.getByText(/Voorbeeldstraat 4, Voorbeeldstad: status opgeslagen, geannuleerd/).waitFor({ timeout: 5000 }).catch(() => {})
  await p.waitForFunction(() => /1 van de 1\.600/.test(document.querySelector('section.follow .lead')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
  text = flat(await section.innerText())
  ok(text.includes('1 van de 1.600 hotspots heeft een actie') && text.includes('1 geannuleerd') && text.includes('Hotspots zonder actie (1.599)'), 'a cancelled action does not count as one: the hotspot is open again', text)

  // the hotspots without an action: pages, a new action on one
  await section.getByRole('button', { name: /^Hotspots zonder actie/ }).click()
  await section.getByRole('list', { name: 'Hotspots zonder actie' }).waitFor({ timeout: 5000 }).catch(() => {})
  const places = async () => (await section.locator('.rows .place').allInnerTexts()).map((s) => s.replace(/, Voorbeeldstad$/, '').replace('Voorbeeldstraat ', ''))
  ok((await places()).join() === '2,3,4' && /Klasse E/.test(await section.locator('.rows li').first().innerText()), 'the hotspots without an action, class E first', await places())
  await section.getByRole('button', { name: 'Meer hotspots tonen' }).click()
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 6, null, { timeout: 5000 }).catch(() => {})
  await section.getByRole('button', { name: 'Actie vastleggen: Voorbeeldstraat 5, Voorbeeldstad' }).click()
  await section.getByLabel('Actie', { exact: true }).selectOption('vfo')
  await section.getByLabel('Gepland op').fill('2027-03-01')
  await section.getByRole('button', { name: 'Opslaan' }).click()
  await section.getByText(/Voorbeeldstraat 5, Voorbeeldstad: actie vastgelegd/).waitFor({ timeout: 5000 }).catch(() => {})
  ok((await places()).join() === '2,3,4,6,7', 'the building leaves the list, the rest stays where it was', await places())
  ok((await active(p)).includes('Actie vastleggen: Voorbeeldstraat 6'), '…and the focus is on the next one', await active(p))
  const w = (await writes()).at(-1)
  ok(w.call.endsWith(`/building/NL.IMBAG.PAND.${pand(4)}`) && w.body.kind === 'vfo' && w.body.date === '2027-03-01', 'written for that building', w)
  await section.getByRole('button', { name: 'Meer hotspots tonen' }).click()
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 6, null, { timeout: 5000 }).catch(() => {})
  ok((await places()).join() === '2,3,4,6,7,8' && (await section.getByRole('button', { name: 'Meer hotspots tonen' }).count()) === 0, 'the next page skips none and repeats none', await places())
  await section.getByRole('button', { name: /^Acties \(/ }).click()
  await section.getByRole('list', { name: 'Acties' }).waitFor({ timeout: 5000 }).catch(() => {})
  await p.waitForFunction(() => /Voorbeeldstraat 5/.test(document.querySelector('section.follow .rows li')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
  ok(/Voorbeeldstraat 5, Voorbeeldstad Verkennend Funderingsonderzoek \(VFO\) Gepland op 1 maart 2027/.test(flat(await section.locator('.rows li').first().innerText())), 'and stands first under "Acties"', await section.locator('.rows li').first().innerText())
  await section.getByRole('button', { name: 'Meer acties tonen' }).click()
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 4, null, { timeout: 5000 }).catch(() => {})
  ok((await section.locator('.rows li').count()) === 4, 'the rest of the actions on the next page')

  // the next action on the same building
  await section.getByRole('button', { name: 'Nog een actie: Voorbeeldstraat 5, Voorbeeldstad' }).click()
  await section.getByLabel('Actie', { exact: true }).selectOption('satellite_monitoring')
  await section.getByRole('button', { name: 'Opslaan' }).click()
  await p.waitForFunction(() => document.querySelectorAll('section.follow .rows li').length === 5, null, { timeout: 5000 }).catch(() => {})
  ok(/Voorbeeldstraat 5, Voorbeeldstad Monitoring/.test(flat(await section.locator('.rows li').first().innerText())), 'one after another: the next action on the same building', await section.innerText())

  // another choice of area and ownership: asked for that
  await d.getByLabel('Eigendom', { exact: true }).selectOption('own')
  await p.waitForFunction(() => /eigen bezit/.test(document.querySelector('dialog .meta')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {})
  await p.waitForTimeout(500)
  ok((await calls()).some((c) => c.call.startsWith('GET /api/map/actions?') && c.call.includes('portfolio=1')), '"Eigen bezit": the actions on the own buildings', (await calls()).slice(-3))

  // an address opens the building on the map, with its panel
  await section.getByRole('button', { name: 'Voorbeeldstraat 4, Voorbeeldstad', exact: true }).first().click()
  await bp(p).locator('header').first().waitFor({ timeout: 20000 }).catch(() => {})
  ok(!(await d.isVisible()) && p.url().includes(`/building/NL.IMBAG.PAND.${pand(3)}`), 'an address in the list: the dialog closes and the building opens on the map', p.url())
  ok(p.errors.length === 0, 'no script errors (Gebiedscijfers)', p.errors)
  await p.context().close()
}

// ---- an API without the routes: the map as it was ----
{
  await post('/__actions', { off: true })
  const p = await page(b)
  await panel(p, 0)
  await p.waitForTimeout(500)
  ok((await bp(p).getByRole('button', { name: /^Opvolging/ }).count()) === 0 && (await bp(p).getByRole('button', { name: /^Funderingsrisico/ }).count()) === 1, 'without the routes: the panel as it was')
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
  await d.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(500)
  ok((await d.getByText('Opvolging').count()) === 0 && (await d.getByRole('button', { name: 'Toon op de kaart' }).count()) === 1, '…and Gebiedscijfers too')
  ok(p.errors.length === 0, 'no script errors (no routes)', p.errors)
  await p.context().close()
  await post('/__reset')
}
await b.close()
done('actions')
