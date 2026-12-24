// "Weergave", the display switches at the foot of the layer panel, folds: one row until opened (a button with
// aria-expanded), remembered in the browser, a note of a switch that stands otherwise than the device starts with, the
// opened part in view without a jump, and how to use the map in sight on a first visit. A computer and a phone, a guest
// and a user.   node e2e/settings.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')
const head = (p) => p.getByRole('button', { name: /^Weergave/ })
const words = async (p) => (await head(p).innerText()).replace(/\s+/g, ' ').trim().toLowerCase()
const isOpen = async (p) => [(await head(p).getAttribute('aria-expanded')) === 'true', await p.locator('#settings-body').isVisible()].join()
const place = (p) => p.evaluate(() => {
  const r = (s) => document.querySelector(s).getBoundingClientRect()
  const body = document.querySelector('aside.panel .body')
  return { top: Math.round(r('.settings-head').top), height: Math.round(r('.settings-head').height), end: Math.round(r('.settings').bottom), from: Math.round(r('aside.panel .body').top), to: Math.round(r('aside.panel .body').bottom), scrolled: Math.round(body.scrollTop) }
})
const ready = async (p) => { await accept(p, 5000); await started(p); await p.waitForFunction(() => window.__ctl.ui.legend.total !== '' && !window.__ctl.data.busy, null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(600) }

// ---- a guest's first visit, then a later one (this browser has no GPU: its default is 2D) ----
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?debug`)
  await ready(p)
  ok((await isOpen(p)) === 'false,false' && (await words(p)) === 'weergave', 'folded by default: one row, without a note', [await isOpen(p), await words(p)])
  const help = p.getByText(/slepen om te draaien/)
  ok((await help.filter({ visible: true }).count()) === 1, 'a first visit: how to turn the map is in sight under it')
  await head(p).focus()
  await p.keyboard.press('Enter')
  ok((await isOpen(p)) === 'true,true' && (await help.filter({ visible: true }).count()) === 1, 'Enter opens it, the help is there once')
  await p.keyboard.press('Tab')
  ok(await p.evaluate(() => document.activeElement?.closest('.switch')?.textContent.trim() === '3D-panden'), 'Tab goes on to the first switch')
  await p.reload()
  await ready(p)
  ok((await isOpen(p)) === 'true,true', 'open is remembered')
  await head(p).focus()
  await p.keyboard.press('Space')
  await p.reload()
  await ready(p)
  ok((await isOpen(p)) === 'false,false' && (await help.filter({ visible: true }).count()) === 0, 'folded is remembered; on a later visit the help is inside it')
  await p.keyboard.press('Tab')
  ok((await p.locator('.switch input').evaluateAll((els) => els.filter((e) => e.checkVisibility()).length)) === 0, 'folded, the switches are out of reach of the keyboard')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user: the note of what was changed; the opened part comes into view ----
{
  const p = await page(b, { viewport: { width: 1280, height: 620 } })
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await ready(p)
  await head(p).scrollIntoViewIfNeeded()
  const before = await place(p)
  await head(p).click()
  const now = await place(p)
  await p.waitForTimeout(900)
  const after = await place(p)
  ok(now.top <= before.top && now.top > after.top && before.top > after.top, 'the panel moves on to the opened part, it does not jump', { before, now, after })
  ok(after.top >= after.from && after.end <= after.to, '…which is in view as a whole, with its heading', after)
  await p.locator('label.switch', { hasText: 'Bouwkundige eenheid' }).click()
  ok((await words(p)) === 'weergave', 'open, the row has no note: the switches say it')
  await head(p).click()
  ok((await words(p)) === 'weergave bouwkundige eenheid aan', 'folded, it names the switch that was changed', await words(p))
  await p.evaluate(() => window.__ctl.setOwnerOnly(true))
  ok((await words(p)) === 'weergave filter op eigendom aan · nog 1', 'a filter that comes on while it is folded is named first, with how many more', await words(p))
  await p.evaluate(() => { window.__ctl.setOwnerOnly(false); window.__ctl.setClusters(false); window.__ctl.setTrees(false) })
  ok((await words(p)) === 'weergave', 'trees off in 2D, where there are none: no note', await words(p))
  await p.evaluate(() => { window.__ctl.ui.flat = false })
  ok((await words(p)) === 'weergave 3d-panden aan · nog 1', 'the other view than the device starts with, and the trees that are off in it', await words(p))
  await p.evaluate(() => { window.__ctl.ui.flatDefault = false })
  ok((await words(p)) === 'weergave bomen uit', '3D where 3D is the default: only the trees', await words(p))
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a phone: a row for a finger, the opened part in view ----
{
  const p = await page(b, PHONE)
  await login(p, '/map/eigen-kaart?debug')
  await ready(p)
  if (await p.locator('aside.panel.collapsed').count()) await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(600)
  ok((await words(p)) === 'weergave', 'a phone starts in 2D: no note', await words(p))
  await p.evaluate(() => { window.__ctl.setOwnerOnly(true); window.__ctl.setClusters(true) })
  await head(p).scrollIntoViewIfNeeded()
  const folded = await place(p)
  ok(folded.height >= 44 && folded.height <= 46, 'a row of 44 px, the note on one line beside the heading', folded)
  await head(p).tap()
  await p.waitForTimeout(900)
  const after = await place(p)
  ok(after.top >= after.from - 14 && (after.end <= after.to || after.top <= after.from + 16), 'the opened part is in view, its heading too', after)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
await b.close()
done('settings')
