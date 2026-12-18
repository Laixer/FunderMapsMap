// An automated accessibility pass (axe-core, WCAG 2.x A and AA) over the map's main states, light and dark: no rule may
// be broken. It finds what a machine can find (names, roles, contrast, structure); it is no test with a screen reader.
// "To judge by eye" results (axe cannot decide, e.g. text over the map) are listed, not failed.
//   node e2e/axe.mjs (map + stub running)
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const PAND = '0344100000000210'
// Broken today, known, and left for a decision (2026-12-18): the gate fails on anything else. Remove a line once fixed.
//   - light mode, login page: the button's white on green is 4.45:1 and the green links 4.15:1, under 4.5 (a colour choice;
//     the links are reported by Chrome, not by every headless build)
//   - the avatar button says "TT" while its name is "Account van …"; the login page's logo link likewise (label in name)
const KNOWN = [
  { id: 'color-contrast', target: '.primary', where: /^login page · light/ },
  { id: 'color-contrast', target: '.link', where: /^login page · light/ },
  { id: 'label-content-name-mismatch', target: '.avatar' },
  { id: 'label-content-name-mismatch', target: '.brand' },
]
const known = (name, id, target) => KNOWN.some((k) => k.id === id && k.target === target && (!k.where || k.where.test(name)))
const b = await browser()
await post('/__reset')

async function audit(p, name) {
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
  await p.goto(`${MAP}/login`)
  await p.getByLabel('E-mailadres').waitFor({ timeout: 10000 }).catch(() => {})
  await audit(p, `login page · ${mode}`)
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
  await p.context().close()
}
await b.close()
done('axe')
