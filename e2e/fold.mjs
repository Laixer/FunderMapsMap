// "Weergave", the last block of the layer panel, folds: one row on a first visit, on a computer and a phone; a click or
// the keyboard opens and closes it, and the browser remembers which. Folded, its switches are out of the keyboard's reach
// and stand as they were; the row says when "Filter op eigendom" is on.   node e2e/fold.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const NAMES = ['3D-panden', 'Bomen', 'Kades en bruggen', 'Bouwkundige eenheid', 'Filter op eigendom']
const b = await browser()
await post('/__reset')

const row = (p) => p.locator('aside.panel .settings button[aria-expanded]')
const label = (p, name) => p.locator('aside.panel .settings label.switch', { hasText: name })
const text = async (p) => (await row(p).innerText()).replace(/\s+/g, ' ').trim()
/** the block as it stands: open or not, by its row and by what is on the screen */
const block = (p) => p.evaluate(() => {
  const s = document.querySelector('aside.panel .settings'), shown = (el) => !!el?.getClientRects().length
  return { expanded: s.querySelector('button').getAttribute('aria-expanded'), switches: [...s.querySelectorAll('label.switch')].filter(shown).length, hint: shown(s.querySelector('.hint')) }
})
const isOpen = (s, n) => s.expanded === 'true' && s.switches === n && s.hint
const isClosed = (s) => s.expanded === 'false' && s.switches === 0 && !s.hint
/** what the switches stand for: in the app, in their boxes and in the browser's storage (without the fold's own key) */
const state = (p) => p.evaluate(() => {
  const { flat, trees, quays, clusters, ownerOnly } = window.__ctl.ui
  const stored = Object.fromEntries(['fm-view', 'fm-trees', 'fm-quays'].map((k) => [k, localStorage.getItem(k)]))
  return { ui: { flat, trees, quays, clusters, ownerOnly }, boxes: [...document.querySelectorAll('aside.panel .settings input')].map((i) => [i.checked, i.disabled]), stored }
})
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y)
/** one Tab on from the row: is the focus still in the block? */
const tabInto = async (p) => {
  await row(p).focus()
  await p.keyboard.press('Tab')
  return p.evaluate(() => !!document.activeElement?.closest('.settings'))
}
const unfoldPanel = async (p) => { await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click(); await p.waitForTimeout(500) }

// a computer, a user who has used the map before (their own choices are in the browser)
{
  const p = await page(b)
  await p.goto(`${MAP}/login`)
  await p.evaluate(() => { localStorage.setItem('fm-view', 'flat'); localStorage.setItem('fm-trees', 'off') })
  await login(p, '/map/eigen-kaart?debug')
  await accept(p, 3000)
  await started(p)
  await p.waitForTimeout(1500)
  const first = await state(p)
  ok(isClosed(await block(p)) && (await text(p)).toLowerCase() === 'weergave', 'a computer, not the first visit: "Weergave" is one row', { block: await block(p), text: await text(p) })
  ok(first.ui.flat && !first.ui.trees && first.ui.quays && !first.ui.clusters && !first.ui.ownerOnly, '…and the choices made before stand', first)
  ok(!(await tabInto(p)), 'folded: Tab passes the switches by')

  // the whole row is the button: its left end, its middle, its right end
  const end = async (f) => { await row(p).scrollIntoViewIfNeeded(); const r = await row(p).boundingBox(); await p.mouse.click(r.x + r.width * f, r.y + r.height / 2); await p.waitForTimeout(700); return block(p) }
  ok(isOpen(await end(0.02), 5), 'a click on the row opens it: five switches and the help text', await block(p))
  // (scrolled there smoothly, which takes its time on a slow machine: how far its foot is under the list's own, in px)
  const under = () => p.evaluate(() => Math.round(document.querySelector('aside.panel .settings .hint').getBoundingClientRect().bottom - document.querySelector('aside.panel .body').getBoundingClientRect().bottom))
  const steps = [await under()]
  for (let i = 0; i < 25 && steps.at(-1) > 1; i++) { await p.waitForTimeout(200); steps.push(await under()) }
  ok(steps.at(-1) <= 1, `…and they come into view (${steps.join(', ')})`)
  ok(isClosed(await end(0.5)) && isOpen(await end(0.98), 5) && isClosed(await end(0.5)), '…anywhere on the row, and a second click closes it')
  ok(same(await state(p), first), 'folding changes none of the switches', { first, now: await state(p) })

  // the keyboard: Enter and Space on the row, then Tab into the switches
  await row(p).focus()
  await p.keyboard.press('Enter')
  const entered = await block(p)
  await p.keyboard.press('Space')
  const spaced = await block(p)
  ok(isOpen(entered, 5) && isClosed(spaced), 'the keyboard: Enter opens it, Space closes it', { entered, spaced })
  await p.keyboard.press('Enter')
  ok(await tabInto(p), 'open: Tab goes on to the switches')
  ok(await p.evaluate(() => { const r = document.querySelector('aside.panel .settings button'); return !!document.getElementById(r.getAttribute('aria-controls'))?.querySelector('input') }), 'aria-controls names what it opens')

  // a reload keeps it, open and closed
  const reload = async () => { await p.reload(); await started(p); await p.waitForTimeout(1000); return block(p) }
  ok(isOpen(await reload(), 5), 'after a reload it is open, as it was left', await block(p))
  await row(p).click()
  ok(isClosed(await reload()), '…and closed when it was left closed', await block(p))
  await row(p).click()
  await p.waitForTimeout(700)

  // every switch does what it did, and only that
  let was = await state(p)
  const flip = async (name) => { await label(p, name).click(); await p.waitForTimeout(400); const now = await state(p); const d = Object.keys(now.ui).filter((k) => now.ui[k] !== was.ui[k]); const s = Object.keys(now.stored).filter((k) => now.stored[k] !== was.stored[k]).map((k) => `${k}=${now.stored[k]}`); was = now; return `${d.join()} ${s.join()}`.trim() }
  const did = []
  for (const name of NAMES) did.push(await flip(name))
  ok(same(did, ['flat fm-view=3d', 'trees fm-trees=on', 'quays fm-quays=off', 'clusters', 'ownerOnly']), 'each switch changes its own thing and nothing else', did)
  const set = await state(p)
  await row(p).click()
  ok(same((await state(p)).ui, set.ui) && same((await state(p)).stored, set.stored), 'folded, all of them stay as set', { set, now: await state(p) })

  // the ownership filter is told on the closed row, and only there
  ok((await text(p)).toLowerCase() === 'weergave filter op eigendom aan', 'the closed row says "Filter op eigendom aan"', await text(p))
  await row(p).click()
  ok((await text(p)).toLowerCase() === 'weergave', '…the open one does not: its switch does', await text(p))
  await p.waitForTimeout(700)
  await label(p, 'Filter op eigendom').click()
  await row(p).click()
  ok((await text(p)).toLowerCase() === 'weergave', '…nor the closed one once it is off', await text(p))
  // switched on from elsewhere ("Gebiedscijfers", own holdings, "Toon op de kaart")
  await p.evaluate(() => window.__ctl.setOwnerOnly(true, 'Gemeente Voorbeeld'))
  await p.waitForTimeout(100)
  ok(isClosed(await block(p)) && /eigendom aan$/.test(await text(p)), 'switched on from "Gebiedscijfers" while folded: the row says so, and stays folded', await text(p))
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone, a guest on a first visit
{
  const p = await page(b, PHONE)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(1500)
  await unfoldPanel(p)
  ok(isClosed(await block(p)) && (await text(p)).toLowerCase() === 'weergave', 'a phone, a guest, a first visit: one row', await block(p))
  await row(p).tap()
  await p.waitForTimeout(700)
  ok(isOpen(await block(p), 4), 'a tap opens it: four switches (no ownership for a guest) and the help text', await block(p))
  await p.reload()
  await started(p)
  await p.waitForTimeout(1000)
  await unfoldPanel(p)
  ok(isOpen(await block(p), 4), '…still open after a reload', await block(p))
  await row(p).tap()
  await p.waitForTimeout(300)
  ok(isClosed(await block(p)) && !(await tabInto(p)), 'a tap closes it, and Tab passes the switches by', await block(p))
  ok(await p.evaluate(() => { const v = document.querySelector('aside.panel .body'); return v.scrollWidth <= v.clientWidth }), 'nothing runs off the side of the panel')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('fold')
