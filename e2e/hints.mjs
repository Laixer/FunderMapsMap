// First-time hints (ui/hints.ts, components/Hint.vue): one short line beside a new feature, once per browser and one at
// a time. "Vraag de kaart" for a user, "Wat als" in the 3D view of a mapset that is not public; not for a guest, not in 2D, not
// while the map loads, never over a dialog or the building panel; gone for good on "Begrepen", Esc or using the feature.
// The stub's 3D view has no 3D models (their host is refused): the map draws blocks, but "Wat als" is there, as in 3D:
// in the layer panel, under "Tijdlijn", with its hint right of the panel.
//   node e2e/hints.mjs (map + stub running)
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const PAND = '0344100000000210'
/** the map settles, a moment passes, and a hint has had every chance to show */
const QUIET = 6000
const b = await browser()
await post('/__reset')

const hint = (p, id) => p.locator(`[data-for="${id}"]`)
const shows = (p, id, ms = 15000) => hint(p, id).waitFor({ timeout: ms }).then(() => true, () => false)
const gone = (p, id, ms = 3000) => hint(p, id).waitFor({ state: 'detached', timeout: ms }).then(() => true, () => false)
const stored = (p, id) => p.evaluate((k) => localStorage.getItem(k), `fm-hint-${id}`)
const rect = (p, sel) => p.evaluate((s) => { const r = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width)?.getBoundingClientRect(); return r && { top: r.top, bottom: r.bottom, left: r.left, right: r.right, cx: r.left + r.width / 2, cy: r.top + r.height / 2 } }, sel)
/** a fresh browser (nothing seen yet), light or dark */
async function fresh(mode = 'light', opts = {}) {
  const p = await page(b, opts)
  await p.addInitScript((m) => {
    localStorage.setItem('fm-mode', m)
    // what the map was doing when a hint first showed: the status line still busy means "while loading"
    new MutationObserver((_, o) => {
      if (!document.querySelector('[data-for]')) return
      window.__hintShown = { busy: !!document.querySelector('.status.busy'), status: document.querySelector('.status')?.textContent ?? null }
      o.disconnect()
    }).observe(document, { childList: true, subtree: true })
  }, mode)
  return p
}
async function audit(p, name) {
  // until nothing has moved for a few frames: a hint's fade-in starts a frame after it mounts, so one look at the running
  // animations can come too early (on CI's slower machine axe then measured the half-faded colours)
  await p.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
    const end = performance.now() + 4000
    for (let calm = 0; calm < 3 && performance.now() < end;) {
      const running = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
      if (running.length) { calm = 0; await Promise.all(running.map((a) => a.finished.catch(() => {}))) } else { calm++; await frame() }
    }
  })
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(AXE)
  const v = await p.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }))
    .violations.flatMap((x) => x.nodes.map((n) => ({ id: x.id, target: n.target.join(' '), why: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 160) }))))
  ok(v.length === 0, `axe with ${name}: no rule broken`, v)
}

// a guest in 2D: no chat and no "Wat als", so no hint for either
{
  const p = await fresh()
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(QUIET)
  ok((await p.locator('[data-for]').count()) === 0 && (await p.locator('[data-hint="sim"]').count()) === 0, 'a guest in 2D: no chat hint and no "Wat als" hint')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a guest in 3D on a public map: no "Wat als" there, so no hint
{
  const p = await fresh()
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=3d&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(QUIET)
  ok((await p.locator('[data-for]').count()) === 0 && (await p.locator('[data-hint="sim"]').count()) === 0, 'a guest in 3D: no hint')
  await p.context().close()
}

// a user on a public map: no hint over the disclaimer; after it the chat's, and no "Wat als" hint after that
{
  const p = await fresh()
  await login(p, '/map/voorbeeld-publiek?view=3d&debug')
  await p.getByRole('button', { name: 'Akkoord' }).first().waitFor({ timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(QUIET)
  ok((await p.locator('[data-for]').count()) === 0, 'no hint while the disclaimer is open')
  await accept(p)
  ok(await shows(p, 'ask'), 'a user on a public map in 3D: the chat hint')
  await hint(p, 'ask').getByRole('button', { name: 'Begrepen' }).click()
  await p.waitForTimeout(QUIET)
  ok((await p.locator('[data-for]').count()) === 0 && (await stored(p, 'sim')) === null, '…and no "Wat als" hint after it; it is kept for another mapset')
  await p.context().close()
}

// a user in 3D, light and dark (the chat hint seen before, a window high enough for the whole panel): the "Wat als" hint,
// right of the layer panel, pointing at its modes
for (const mode of ['light', 'dark']) {
  const p = await fresh(mode, { viewport: { width: 1280, height: 1300 } })
  await p.addInitScript(() => localStorage.setItem('fm-hint-ask', '2026-12-01'))
  await login(p, '/map/eigen-kaart?view=3d&debug')
  await accept(p, 3000)
  ok(await shows(p, 'sim'), `${mode}: a user in 3D gets the "Wat als" hint`)
  ok((await hint(p, 'ask').count()) === 0, `${mode}: …and no chat hint`)
  ok((await p.locator('aside.panel section.sim [role="radiogroup"][data-hint="sim"]').count()) === 1 && (await p.getByRole('radio', { name: 'Nu', exact: true, checked: true }).count()) === 1,
    `${mode}: "Wat als" is in the layer panel, its modes a radio group with "Nu" chosen`)
  const [box, modes, arrow, panel] = [await rect(p, '[data-for="sim"]'), await rect(p, '[data-hint="sim"]'), await rect(p, '[data-for="sim"] .arrow'), await rect(p, 'aside.panel')]
  ok(box && modes && arrow && panel && box.left > panel.right && box.left - panel.right < 20 && arrow.cy > modes.top && arrow.cy < modes.bottom && arrow.cx < box.left + 10 && arrow.cx > panel.right,
    `${mode}: it stands just right of the layer panel, its arrow pointing left at the modes`, { box, modes, arrow, panel })
  ok((await p.getByRole('status').filter({ hasText: 'Wat als' }).count()) === 1, `${mode}: its text is in a polite live region (role=status)`)
  ok(!(await p.evaluate(() => !!document.activeElement?.closest('[data-for]'))), `${mode}: it does not take the focus`)
  await audit(p, `the "Wat als" hint open · ${mode}`)
  if (mode === 'light') {
    // a click on a mode: found it, the hint is done
    await p.getByRole('radio', { name: 'Grondwater', exact: true }).click()
    ok((await gone(p, 'sim')) && (await stored(p, 'sim')) !== null, 'a click on a "Wat als" mode retires its hint')
  } else {
    await p.keyboard.press('Escape')
    ok((await gone(p, 'sim')) && (await stored(p, 'sim')) !== null, 'Esc closes the hint for good')
  }
  await p.reload()
  await started(p)
  await p.waitForTimeout(QUIET)
  ok((await p.locator('[data-for]').count()) === 0, `${mode}: after a reload it does not come back`)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a user's first visit, light and dark (2D): the chat hint below "Vraag de kaart"; no "Wat als" hint in 2D
for (const mode of ['light', 'dark']) {
  const p = await fresh(mode)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await started(p)
  ok(await shows(p, 'ask'), `${mode}: a user's first visit shows the "Vraag de kaart" hint`)
  const at = await p.evaluate(() => window.__hintShown)
  ok(at && !at.busy && at.status !== null, `${mode}: …once the map has loaded, not while it loads`, at)
  const [box, pill, arrow] = [await rect(p, '[data-for="ask"]'), await rect(p, 'button.pill[data-hint="ask"]'), await rect(p, '[data-for="ask"] .arrow')]
  ok(box && pill && arrow && box.top > pill.bottom && box.top - pill.bottom < 20 && arrow.cx > pill.left && arrow.cx < pill.right && arrow.cy < box.top + 10, `${mode}: it stands just below the button, its arrow pointing up at it`, { box, pill, arrow })
  await audit(p, `the chat hint open · ${mode}`)
  if (mode === 'light') {
    // the shortcut list over it: the hint steps aside; Esc closes that list, not the hint
    await p.keyboard.press('?')
    ok(await gone(p, 'ask'), 'a dialog opened: the hint steps aside')
    await p.keyboard.press('Escape')
    ok((await shows(p, 'ask', 5000)) && (await stored(p, 'ask')) === null, '…and comes back once it is closed (Esc closed the dialog, not the hint)')
    // Esc in the search field is the field's own
    await p.locator('.search input').focus()
    await p.keyboard.press('Escape')
    await p.waitForTimeout(300)
    ok((await hint(p, 'ask').count()) === 1 && (await stored(p, 'ask')) === null, 'Esc in the search field leaves the hint')
    await hint(p, 'ask').getByRole('button', { name: 'Begrepen' }).focus()
    await p.keyboard.press('Enter')
    ok((await gone(p, 'ask')) && (await stored(p, 'ask')) !== null, '"Begrepen" hides it for good')
    ok(await p.evaluate(() => document.activeElement?.matches('button.pill[data-hint="ask"]')), '…and the focus goes on to "Vraag de kaart", not lost')
    await p.waitForTimeout(QUIET)
    ok((await p.locator('[data-for]').count()) === 0, 'in 2D no "Wat als" hint follows')
    await p.reload()
    await started(p)
    await p.waitForTimeout(QUIET)
    ok((await p.locator('[data-for]').count()) === 0, 'after a reload the chat hint does not come back')
  } else {
    // using the feature retires it: the key V opens the chat
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('v')
    await p.locator('#ask-card').waitFor({ timeout: 5000 }).catch(() => {})
    ok((await gone(p, 'ask')) && (await stored(p, 'ask')) !== null, 'opening the chat retires its hint')
    await p.locator('#ask-input').press('Escape')
    await p.waitForTimeout(QUIET)
    ok((await p.locator('[data-for]').count()) === 0, 'with the chat closed again it does not come back')
  }
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a building link: never on top of the building panel; once it is closed the hint shows
{
  const p = await fresh()
  await login(p, `/map/eigen-kaart/building/${PAND}?view=flat&debug`)
  await accept(p, 3000)
  await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 }).catch(() => {})
  await p.waitForTimeout(QUIET)
  ok((await p.locator('aside.bp').count()) === 1 && (await p.locator('[data-for]').count()) === 0, 'no hint while the building panel is open')
  await p.locator('aside.bp > header').getByRole('button', { name: 'Sluiten' }).click()
  ok(await shows(p, 'ask'), '…and the chat hint once it is closed')
  await p.context().close()
}

// a user in 3D: the chat hint first, then "Wat als", never both at once
{
  const p = await fresh()
  await login(p, '/map/eigen-kaart?view=3d&debug')
  await accept(p, 3000)
  await started(p)
  ok(await shows(p, 'ask'), 'a user in 3D: the chat hint first')
  ok((await p.locator('[data-for]').count()) === 1, '…one hint at a time')
  await hint(p, 'ask').getByRole('button', { name: 'Tip sluiten' }).click()
  ok((await gone(p, 'ask')) && (await stored(p, 'ask')) !== null, 'the × closes it for good')
  // "Wat als" comes after the layers and their classes: with a mapset of several layers it is below the panel's fold in
  // this window, and a hint only points at what is in sight
  const below = await p.evaluate(() => { const r = document.querySelector('[data-hint="sim"]').getBoundingClientRect(); const b = document.querySelector('aside.panel .body').getBoundingClientRect(); return r.top + r.height / 2 > b.bottom })
  ok(below ? !(await shows(p, 'sim', 3000)) : true, '"Wat als" out of sight in the panel: no hint pointing at it yet', { below })
  // brought into the panel's view (again while the classes above it fill in: they push it down)
  const inView = await p.waitForFunction(() => { document.querySelector('[data-hint="sim"]').scrollIntoView({ block: 'nearest' }); return !!document.querySelector('[data-for="sim"]') }, null, { timeout: 20000, polling: 500 }).then(() => true, () => false)
  ok(inView && (await shows(p, 'sim')), 'then, a moment later (and in sight), the "Wat als" hint')
  ok((await p.locator('[data-for]').count()) === 1, '…alone')
  // "Wat als" in use (a mode chosen another way than a click on its modes): the hint is done
  await p.evaluate(() => { window.__ctl.ui.sim.mode = 'under' })
  ok((await gone(p, 'sim')) && (await stored(p, 'sim')) !== null, 'a "Wat als" mode chosen retires its hint')
  // the modes are one stop for Tab: the chosen one
  const stops = await p.locator('aside.panel section.sim [role="radio"]').evaluateAll((els) => els.filter((e) => e.tabIndex === 0).map((e) => e.textContent.trim()))
  ok(stops.length === 1 && stops[0] === 'Grondwater', '"Wat als": one Tab stop in its modes, the chosen one', stops)
  // a mode on, as the 3D models would fill it (the stand-in has none): its part in the panel passes axe
  await p.evaluate(() => { const s = window.__ctl.ui.sim; s.mode = 'sink'; s.stats = [{ value: '12', label: 'panden ≥ 10 cm gezakt in 2051', worse: true }, { value: '4,1 cm', label: 'gemiddeld gezakt', worse: false }]; s.legend = [{ color: '#EEF1F8', label: '< 2 cm' }, { color: '#2A2F7F', label: '> 30 cm' }]; s.note = 'Gemeten zakking rechtdoor doorgetrokken. Geen voorspelling.' })
  ok(await p.locator('aside.panel section.sim').getByRole('slider', { name: 'Jaar' }).isVisible() && (await p.locator('aside.panel section.sim .stats > div').count()) === 2,
    '"Wat als" with a mode on: its slider and two counters in the layer panel')
  await audit(p, '"Wat als" with a mode on')
  await p.evaluate(() => { const s = window.__ctl.ui.sim; s.mode = 'flood'; s.classes = [791, 1384, 373, 375, 713]; s.note = 'Een indicatie.' })
  await p.getByLabel('Bui', { exact: true }).waitFor({ timeout: 5000 }).catch(() => {})
  await audit(p, '"Hoosbui" with its choice of rain and its classes')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone: a compact strip along the bottom, saying where to look
{
  const p = await fresh('light', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await login(p, '/map/eigen-kaart?debug')
  await accept(p, 3000)
  await started(p)
  ok(await shows(p, 'ask'), 'a phone: the chat hint shows')
  const box = await rect(p, '[data-for="ask"]')
  ok(box && box.left <= 10 && box.right >= 380 && box.bottom > 844 - 40 && box.bottom <= 844, '…as a strip along the bottom', box)
  const text = await hint(p, 'ask').innerText()
  ok(text.includes('rechtsboven') && (await p.locator('[data-for="ask"] .arrow').count()) === 0, '…with the phone\'s words (where to tap), without an arrow', text)
  await p.context().close()
}

await b.close()
done('hints')
