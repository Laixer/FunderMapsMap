// "Kaartbundel": the mapset first, in one choice with every mapset; under it the tabs are the subjects of that mapset's
// own layers, and a tab stays inside the mapset and its fence. One subject: no tabs. A guest has no choice of mapset.
// A computer and a phone.   node e2e/bundles.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started, stubLog } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

const subjects = (p) => p.locator('[role="tablist"][aria-label="Onderwerp"] [role="tab"]').allInnerTexts().then((t) => t.map((x) => x.trim()))
const chosenSubject = (p) => p.locator('[role="tablist"][aria-label="Onderwerp"] [role="tab"][aria-selected="true"]').allInnerTexts().then((t) => t.map((x) => x.trim()))
const layers = (p) => p.locator('.layers .layer span:first-child').allInnerTexts().then((t) => t.map((x) => x.trim()))
const options = (p) => p.getByLabel('Kaartbundel', { exact: true }).locator('option').allInnerTexts().then((t) => t.map((x) => x.trim()))
const chosenMapset = (p) => p.getByLabel('Kaartbundel', { exact: true }).evaluate((s) => s.selectedOptions[0]?.textContent.trim() ?? '')
const state = (p) => p.evaluate(() => { const c = window.__ctl; return { mapset: c.ui.mapset?.id, fence: JSON.stringify(c.mapset?.fence ?? null), group: c.ui.group, groups: [...c.ui.groups], themeId: c.ui.themeId } })

// ---- a guest on a public map with foundation layers only: no choice of mapset, no tabs ----
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(1500)
  ok((await p.locator('.picker').count()) === 0 && (await p.getByLabel('Kaartbundel', { exact: true }).count()) === 0, 'a guest: no choice of mapset')
  ok((await subjects(p)).length === 0 && (await p.getByRole('tablist').count()) === 0, 'a mapset whose layers are of one subject: no row of tabs', await subjects(p))
  ok((await layers(p)).length === 3 && (await layers(p)).includes('Hersteld'), '…its layers are listed as before', await layers(p))
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user: one choice with every mapset, the subjects of the open one as tabs ----
{
  const p = await page(b)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await p.waitForTimeout(1500)
  const select = p.getByLabel('Kaartbundel', { exact: true })
  ok((await select.count()) === 1 && (await select.evaluate((s) => s.tagName)) === 'SELECT', '"Kaartbundel" is one choice, named by its label')
  ok(JSON.stringify(await options(p)) === JSON.stringify(['Voorbeeld publiek', 'Gemeente Voorbeeld']) && (await chosenMapset(p)) === 'Gemeente Voorbeeld',
    '…with every mapset of the user in it, the open one chosen', { options: await options(p), chosen: await chosenMapset(p) })
  ok((await p.locator('.picker [role="tab"]').count()) === 0, '…and no mapset is a tab any more')
  ok(JSON.stringify(await subjects(p)) === JSON.stringify(['Fundering', 'Risico']) && JSON.stringify(await chosenSubject(p)) === JSON.stringify(['Fundering']),
    'the tabs are the subjects of the mapset\'s own layers (foundation and drystand): Fundering and Risico, Fundering open', { tabs: await subjects(p), open: await chosenSubject(p) })
  ok(!(await layers(p)).includes('Droogstand') && (await layers(p)).includes('Hersteld'), 'the layer list holds the open subject\'s layers', await layers(p))
  const before = await state(p)
  const calls = (await stubLog()).mapsetCalls
  await p.getByRole('tab', { name: 'Risico', exact: true }).click()
  await p.waitForTimeout(1200)
  const after = await state(p)
  ok(JSON.stringify(await layers(p)) === JSON.stringify(['Droogstand']) && after.themeId === 'drystand-risk' && JSON.stringify(await chosenSubject(p)) === JSON.stringify(['Risico']),
    'a click on "Risico": its layer is listed and shown', { layers: await layers(p), after })
  ok(after.mapset === before.mapset && after.fence === before.fence && new URL(p.url()).pathname === '/map/eigen-kaart' && (await stubLog()).mapsetCalls === calls && (await chosenMapset(p)) === 'Gemeente Voorbeeld',
    '…inside the same mapset, with the same fence and address: no other mapset opened', { before, after, path: new URL(p.url()).pathname })
  const rows = await p.locator('.legend-card button.row .name').allInnerTexts()
  ok(rows.length >= 5 && ['A', 'B', 'C', 'D', 'E'].every((r) => rows.map((x) => x.trim()).includes(r)), '…and the legend is the drystand layer\'s', rows)
  // a link with a layer of the other subject opens on that subject's tab
  await p.goto(`${MAP}/map/eigen-kaart?view=flat&debug&layer=drystand-risk`)
  await started(p)
  await p.waitForTimeout(1200)
  ok(JSON.stringify(await chosenSubject(p)) === JSON.stringify(['Risico']) && (await state(p)).themeId === 'drystand-risk', 'a link to a layer opens its subject\'s tab', await state(p))
  // "Vraag de kaart" (showLayer) and the keyboard: a layer of the other subject brings its tab
  await p.evaluate(() => window.__ctl.showLayer('foundation-recovery'))
  await p.waitForTimeout(800)
  ok(JSON.stringify(await chosenSubject(p)) === JSON.stringify(['Fundering']) && (await p.getByRole('radio', { name: 'Hersteld', exact: true }).isChecked()), 'a layer shown by name (as the chat does) opens its subject\'s tab', await state(p))

  // another mapset from the choice: in place, its own subjects (one: no tabs)
  await select.selectOption({ label: 'Voorbeeld publiek' })
  await accept(p, 4000)
  await p.waitForTimeout(1500)
  const pub = await state(p)
  ok(new URL(p.url()).pathname === '/map/voorbeeld-publiek' && pub.mapset === 'voorbeeld-1' && (await chosenMapset(p)) === 'Voorbeeld publiek', 'choosing another mapset opens it in place', { path: new URL(p.url()).pathname, pub })
  ok((await subjects(p)).length === 0 && JSON.stringify(pub.groups) === JSON.stringify(['Fundering']), '…and a mapset of one subject has no tabs', pub.groups)
  await p.goBack()
  await p.waitForTimeout(1500)
  ok((await state(p)).mapset === 'eigen-1' && (await chosenMapset(p)) === 'Gemeente Voorbeeld' && (await subjects(p)).length === 2, 'Back: the previous mapset with its tabs, and the choice says so', await state(p))
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a mapset with a layer of every subject: six tabs in the fixed order, a computer and a phone ----
await post('/__mapsets', { wide: true })
for (const [name, opts] of [['a computer', {}], ['a phone', PHONE]]) {
  const p = await page(b, opts)
  await login(p, '/map/alle-onderwerpen?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await p.waitForTimeout(1500)
  if (name === 'a phone' && (await p.locator('aside.panel.collapsed').count())) await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(500)
  ok(JSON.stringify(await subjects(p)) === JSON.stringify(['Fundering', 'Risico', 'VFO', 'Pand', 'Rapportage', 'Incidenten']), `${name}: six tabs, in the order of the shared mapsets`, await subjects(p))
  const boxes = await p.locator('[role="tablist"][aria-label="Onderwerp"] [role="tab"]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), clipped: e.scrollWidth > e.clientWidth + 1 } }))
  const panel = await p.locator('aside.panel').evaluate((e) => Math.round(e.getBoundingClientRect().width))
  ok(boxes.every((x) => x.w > 60 && !x.clipped && x.h >= (name === 'a phone' ? 44 : 30)), `${name}: three to a row, every name in full${name === 'a phone' ? ', 44 px high under a finger' : ''}`, { boxes, panel })
  await p.getByRole('tab', { name: 'Incidenten', exact: true }).click()
  await p.waitForTimeout(800)
  ok(JSON.stringify(await layers(p)) === JSON.stringify(['Per buurt']) && (await state(p)).themeId === 'incident-neighborhood', `${name}: "Incidenten" holds the area layer of the mapset`, await layers(p))
  await p.getByRole('tab', { name: 'VFO', exact: true }).click()
  await p.waitForTimeout(800)
  ok(JSON.stringify(await layers(p)) === JSON.stringify(['Scheuren']) && new URL(p.url()).pathname === '/map/alle-onderwerpen', `${name}: "VFO" holds the facade layer, still on the same mapset`, await layers(p))
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/bundles-${name === 'a phone' ? 'phone' : 'desktop'}.png` })
  ok(p.errors.length === 0, `${name}: no script errors`, p.errors)
  await p.context().close()
}
await post('/__mapsets', { wide: false })
await b.close()
done('bundles')
