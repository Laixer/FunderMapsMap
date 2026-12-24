// An automated accessibility pass (axe-core, WCAG 2.x A and AA) over the map's main states, light and dark: no rule may
// be broken. It finds what a machine can find (names, roles, contrast, structure); it is no test with a screen reader.
// "To judge by eye" results (axe cannot decide, e.g. text over the map) are listed, not failed.
//   node e2e/axe.mjs (map + stub running)
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const PAND = '0344100000000210'
// A rule that is broken and left open on purpose goes here as { id, target, where?: /state name/ }, with its reason.
// Empty since 2026-12-18: the login page's contrast was measured mid fade-in (the card's "pop"), the settled colours pass
// (button 4.89:1, links 6.37:1); the avatar and the logo link now carry their visible text in their names.
const KNOWN = []
const known = (name, id, target) => KNOWN.some((k) => k.id === id && k.target === target && (!k.where || k.where.test(name)))
const b = await browser()
await post('/__reset')

async function audit(p, name) {
  // the settled page: a card or dialog fading in has lighter colours for a moment, which is not what a reader sees
  await p.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))))
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(AXE)
  const r = await p.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations', 'incomplete'] })
    return {
      violations: res.violations.flatMap((v) => v.nodes.map((n) => ({ id: v.id, impact: v.impact, target: n.target.join(' '), why: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 200) }))),
      incomplete: res.incomplete.map((v) => `${v.id}×${v.nodes.length}`),
    }
  })
  const fresh = r.violations.filter((v) => !known(name, v.id, v.target))
  const old = r.violations.length - fresh.length
  ok(fresh.length === 0, `${name}: no rule broken${old ? ` (beyond ${old} known)` : ''}${r.incomplete.length ? `   [to judge by eye: ${r.incomplete.join(', ')}]` : ''}`, fresh)
}

for (const mode of ['light', 'dark']) {
  const ctxPage = async () => { const p = await page(b); await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode); return p }
  // a guest
  let p = await ctxPage()
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat`)
  await p.getByRole('button', { name: 'Akkoord' }).first().waitFor({ timeout: 15000 }).catch(() => {})
  await audit(p, `guest · disclaimer · ${mode}`)
  await accept(p)
  await p.waitForTimeout(3000)
  await audit(p, `guest · public map with its legend · ${mode}`)
  await p.getByRole('button', { name: /^Weergave/ }).click()
  await p.waitForTimeout(600)
  await audit(p, `guest · Weergave open · ${mode}`)
  await p.getByRole('button', { name: /^Weergave/ }).click()
  // a building chosen: the login card; then a search outside the map's area: the notice with the way back
  await p.locator('.search input').fill(PAND)
  await p.locator('#search-results li[role="option"]').first().waitFor({ timeout: 8000 }).catch(() => {})
  await p.locator('.search input').press('Enter')
  await p.locator('.login-card').waitFor({ timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(800)
  await audit(p, `guest · a building chosen, the login card · ${mode}`)
  await p.locator('.search input').fill('0599100000000001')
  await p.locator('#search-results li.away').first().waitFor({ timeout: 8000 }).catch(() => {})
  await audit(p, `guest · the search with a hit outside the map · ${mode}`)
  await p.locator('.search input').press('Enter')
  await p.locator('.away').waitFor({ timeout: 8000 }).catch(() => {})
  await p.waitForTimeout(800)
  await audit(p, `guest · outside the map's area, the way back · ${mode}`)
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  await p.getByRole('dialog', { name: 'Gebiedscijfers' }).waitFor({ timeout: 10000 }).catch(() => {})
  await audit(p, `guest · Gebiedscijfers · ${mode}`)
  await p.keyboard.press('Escape')
  await p.goto(`${MAP}/login`)
  await p.getByLabel('E-mailadres').waitFor({ timeout: 10000 }).catch(() => {})
  await audit(p, `login page · ${mode}`)
  await p.goto(`${MAP}/forgot-password`)
  await p.getByLabel('E-mailadres').waitFor({ timeout: 10000 }).catch(() => {})
  await audit(p, `forgot-password page · ${mode}`)
  await p.goto(`${MAP}/dit-bestaat-niet`)
  await p.waitForTimeout(1500)
  await audit(p, `not-found page · ${mode}`)
  await p.context().close()
  // a user
  p = await ctxPage()
  await login(p, `/map/eigen-kaart/building/${PAND}?view=flat`)
  await accept(p, 3000)
  await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 }).catch(() => {})
  await p.waitForTimeout(1500)
  await audit(p, `user · building panel · ${mode}`)
  await p.getByRole('button', { name: 'Account van Tessa Tester' }).click()
  await p.waitForTimeout(500)
  await audit(p, `user · account menu open · ${mode}`)
  await p.keyboard.press('Escape')
  // "Vraag de kaart" open, after a question that set a filter (chips in the card and under the legend's title)
  await p.getByRole('button', { name: 'Vraag de kaart' }).first().click()
  await p.locator('#ask-input').fill('Laat alleen houten palen zien')
  await p.locator('#ask-input').press('Enter')
  await p.locator('#ask-card .chip').first().waitFor({ timeout: 15000 }).catch(() => {})
  await p.waitForTimeout(500)
  await audit(p, `user · Vraag de kaart with a filter · ${mode}`)
  // "Gebiedscijfers" with its figures
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  await p.getByRole('dialog', { name: 'Gebiedscijfers' }).getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  await audit(p, `user · Gebiedscijfers · ${mode}`)
  // …with the follow-up actions: a status being changed, then the hotspots without an action and the form for a new one
  const follow = p.locator('section.follow')
  await follow.getByRole('button', { name: /^Status wijzigen/ }).first().click()
  await audit(p, `user · Gebiedscijfers, the status of an action · ${mode}`)
  await follow.getByRole('button', { name: /^Hotspots zonder actie/ }).click()
  await follow.getByRole('button', { name: /^Actie vastleggen/ }).first().click({ timeout: 8000 }).catch(() => {})
  await audit(p, `user · Gebiedscijfers, a hotspot's new action · ${mode}`)
  await p.keyboard.press('Escape')
  // …and "Eigen bezit" for an organisation that owns no buildings: the explanation and the way to have them linked
  await p.keyboard.press('Escape')
  await post('/__stats', { portfolio: false })
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const d = p.getByRole('dialog', { name: 'Gebiedscijfers' })
  await d.getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  await d.getByLabel('Eigendom', { exact: true }).selectOption('own')
  await d.getByText(/Op die naam staan nu geen panden/).waitFor({ timeout: 5000 }).catch(() => {})
  await audit(p, `user · Gebiedscijfers, no own buildings · ${mode}`)
  await post('/__stats', { portfolio: true })
  // "Gebiedscijfers" from the panel of a building outside the organisation's map: the note above the own area's figures
  await p.goto(`${MAP}/map/eigen-kaart/building/0599100000000001?view=flat`)
  await p.locator('aside.bp').getByRole('button', { name: /^Gebiedscijfers/ }).click({ timeout: 30000 }).catch(() => {})
  await p.getByRole('dialog', { name: 'Gebiedscijfers' }).getByText('Panden met een adres', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {})
  await audit(p, `user · Gebiedscijfers from a building outside the map · ${mode}`)
  await p.keyboard.press('Escape')
  // "Opvolging" in the building panel: the history of the actions, and the form with an error
  await p.goto(`${MAP}/map/eigen-kaart/building/0344100000000000/actions?view=flat`)
  await p.locator('aside.bp .follow .list > li').first().waitFor({ timeout: 30000 }).catch(() => {})
  await audit(p, `user · building panel, Opvolging · ${mode}`)
  await p.locator('aside.bp').getByRole('button', { name: 'Actie vastleggen' }).click()
  await post('/__actions', { fail: 500 })
  await p.locator('aside.bp').getByLabel('Actie', { exact: true }).selectOption('vfo')
  await p.locator('aside.bp').getByRole('button', { name: 'Opslaan' }).click()
  await p.locator('aside.bp').getByRole('alert').waitFor({ timeout: 8000 }).catch(() => {})
  await audit(p, `user · building panel, a new action that was not saved · ${mode}`)
  await post('/__actions', {})
  // a mapset with a layer of every subject: the mapset choice and six subject tabs over the layer list
  await post('/__mapsets', { wide: true })
  await p.goto(`${MAP}/map/alle-onderwerpen?view=flat`)
  await p.locator('[role="tablist"][aria-label="Onderwerp"] [role="tab"]').nth(5).waitFor({ timeout: 30000 }).catch(() => {})
  await p.getByRole('tab', { name: 'VFO', exact: true }).click().catch(() => {})
  await p.waitForTimeout(800)
  await audit(p, `user · a mapset with six subjects, VFO open · ${mode}`)
  await post('/__mapsets', { wide: false })
  await p.context().close()
}
await b.close()
done('axe')
