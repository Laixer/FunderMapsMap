// "Wat als" is not in a public mapset (#97), for a guest and for a logged-in user: no part of the panel, a link's sim= is
// dropped, "Vraag de kaart" does not switch it on, and a simulation that is on ends when a public mapset opens. In the
// user's own mapset it is there.   node e2e/sim.mjs (map + stub running)
// The stand-in has no 3D models, so a mode is set by hand where one has to be on.
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

const card = (p) => p.locator('section.sim').count()
const state = (p) => p.evaluate(() => { const c = window.__ctl; return { mode: c.ui.sim.mode, notice: c.ui.notice, flat: c.ui.flat, mapset: c.ui.mapset?.id, waiting: !!c.linkSim, sim: new URLSearchParams(location.search).get('sim') } })
const off = (s) => s.mode === 'off' && !s.waiting && s.sim === null && !s.notice

// ---- a guest: no "Wat als" in the panel or through a link, in 3D and 2D, on a computer and a phone ----
for (const [name, opts] of [['a computer', {}], ['a phone', PHONE]]) for (const view of ['3d', 'flat']) {
  const p = await page(b, opts)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=${view}&debug&sim=flood:30`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2000)
  const s = await state(p)
  ok((await card(p)) === 0 && !(await p.locator('aside.panel').innerText()).includes('Wat als') && s.flat === (view === 'flat'), `a guest, ${name}, ${view}: no "Wat als" in the panel`)
  ok(off(s), `…the link's simulation is not on, waits for nothing, and is out of the address`, s)
  await p.evaluate(() => window.__ctl.setSim('flood'))
  ok((await state(p)).mode === 'off', '…and nothing else switches it on')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user: in the own mapset, not in the public one ----
{
  const p = await page(b)
  await login(p, '/map/eigen-kaart?view=3d&debug')
  await accept(p, 3000)
  await started(p)
  await p.locator('section.sim').waitFor({ timeout: 10000 }).catch(() => {})
  ok((await card(p)) === 1 && (await p.locator('section.sim [role="radio"]').count()) === 4, 'a user in the own mapset: "Wat als" is there, with its four modes')
  await p.evaluate(() => { window.__ctl.ui.sim.mode = 'flood'; window.__ctl.scheduleLink() })
  await p.waitForTimeout(500)
  ok((await state(p)).sim?.startsWith('flood'), '…a simulation that is on is in the address', await state(p))
  await p.getByLabel('Kaartbundel', { exact: true }).selectOption({ label: 'Voorbeeld publiek' })
  await accept(p, 8000)
  await p.waitForTimeout(800)
  let s = await state(p)
  ok(s.mapset === 'voorbeeld-1' && off(s) && (await card(p)) === 0, 'on to a public mapset: the simulation is off, out of the address, and "Wat als" is gone', s)

  // the chat, in the public mapset
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press('v')
  await p.locator('#ask-input').fill('Laat een hoosbui zien')
  await p.locator('#ask-input').press('Enter')
  await p.waitForFunction(() => !window.__ctl.ui.ask.busy && window.__ctl.ui.ask.messages.length === 2, null, { timeout: 15000 }).catch(() => {})
  const said = await p.locator('#ask-card .msg.bot').last().innerText()
  s = await state(p)
  ok(off(s) && said.includes('“Wat als” is er niet in een openbare kaartbundel.') && !said.includes('Ik zet de hoosbui aan'), '"Vraag de kaart" does not switch it on, and says why', { said, s })
  await p.locator('#ask-input').press('Escape')

  await p.getByLabel('Kaartbundel', { exact: true }).selectOption({ label: 'Gemeente Voorbeeld' })
  await p.locator('section.sim').waitFor({ timeout: 8000 }).catch(() => {})
  ok((await card(p)) === 1 && (await p.getByRole('radio', { name: 'Nu', exact: true, checked: true }).count()) === 1, 'back in the own mapset: "Wat als" again, at "Nu"')

  // Back and Forward cross the mapsets too
  await p.evaluate(() => { window.__ctl.ui.sim.mode = 'sink' })
  await p.goBack()
  await p.waitForTimeout(1200)
  s = await state(p)
  ok(s.mapset === 'voorbeeld-1' && off(s) && (await card(p)) === 0, 'Back to the public mapset: the simulation ends too', s)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// ---- a user opens a link with a simulation: the public mapset drops it, the own one keeps it ----
{
  const p = await page(b)
  await login(p, '/map/voorbeeld-publiek?view=flat&debug&sim=under:-40')
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(800)
  ok(off(await state(p)), 'a user on a public mapset\'s link with a simulation: not on, no note, out of the address', await state(p))
  await p.goto(`${MAP}/map/eigen-kaart?view=flat&debug&sim=under:-40`)
  await started(p)
  await p.waitForTimeout(800)
  const s = await state(p)
  ok(s.sim === 'under:-40' && s.notice.includes('zet 3D-panden aan'), 'in the own mapset the link works as before', s)
  await p.evaluate(() => window.__ctl.openMapset('voorbeeld-publiek'))
  await p.waitForTimeout(800)
  ok(off(await state(p)), '…and one still waiting for the 3D view is dropped by a public mapset', await state(p))
  await p.context().close()
}

await b.close()
done('sim')
