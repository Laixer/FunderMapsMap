// The tile token after a sleep, with a fake clock (Playwright page.clock); the stub's clock moves with the page's.
// A: the page is seen again after 3 h asleep (the renewal timer did not run): a fresh token before any tile is refused.
// B: the same sleep, no visibility event, the map moves: the refused tiles ask for ONE fresh token and come again.
// C: a tile server that refuses every token: no stream of renewals (at most one per two minutes).
//   node e2e/token.mjs (map + stub running)
import { MAP, browser, done, ok, page, post, started, stubLog } from './lib.mjs'

const T0 = Date.parse('2026-12-18T09:00:00Z'), H = 3600_000
const b = await browser()
async function open() {
  await post('/__reset'); await post('/__now', { now: T0 })
  const p = await page(b)
  await p.clock.install({ time: T0 })
  // the disclaimer was accepted before: straight to the map
  await p.addInitScript(() => { try { for (const k of Object.keys(localStorage)) if (/consent|disclaimer/i.test(k)) localStorage.removeItem(k) } catch {} })
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`, { waitUntil: 'domcontentloaded' })
  const a = p.getByRole('button', { name: 'Akkoord' }); await a.first().waitFor({ timeout: 15000 }).catch(() => {}); if (await a.count()) await a.first().click()
  await started(p)
  await p.waitForTimeout(2500)
  return p
}
// three hours asleep: the clock moves, the timers keep their schedule (as on a sleeping machine or a frozen tab)
async function sleep3h(p) { await p.clock.setSystemTime(T0 + 3 * H); await post('/__now', { now: T0 + 3 * H }) }
async function move(p, lon, lat) { await p.evaluate(([lon, lat]) => window.__ctl.map.jumpTo({ center: [lon, lat], zoom: 15 }), [lon, lat]); await p.waitForTimeout(2500) }
const tokened = (l, since) => l.tiles.filter((t) => t.token && t.at >= since)

{ // A
  const p = await open()
  let l = await stubLog()
  ok(l.mapsetCalls === 1 && tokened(l, T0).length > 0 && tokened(l, T0).every((t) => t.status !== 403), `A: opened with one token, ${tokened(l, T0).length} tiles given`)
  await sleep3h(p)
  await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')) })
  await p.waitForTimeout(1500)
  l = await stubLog()
  ok(l.mapsetCalls === 2, 'A: seen again after 3 h asleep: a fresh token at once', l.mapsetCalls)
  await move(p, 5.16, 52.10)
  const after = tokened(await stubLog(), T0 + 3 * H)
  ok(after.length > 0 && after.every((t) => t.status !== 403), `A: then the map moves: ${after.length} tiles, none refused`, after.filter((t) => t.status === 403).length)
  await p.context().close()
}
{ // B
  const p = await open()
  await sleep3h(p)
  await move(p, 5.16, 52.10)
  await p.waitForTimeout(1500)
  const l = await stubLog()
  const after = tokened(l, T0 + 3 * H)
  const refused = after.filter((t) => t.status === 403)
  const fresh = l.issued[l.issued.length - 1].token
  const again = refused.filter((r) => after.some((t) => t.token === fresh && t.status !== 403 && t.source === r.source && t.zxy === r.zxy))
  ok(l.mapsetCalls === 2, 'B: after the sleep, refused tiles ask for one fresh token', l.mapsetCalls)
  ok(refused.length > 0 && again.length === refused.length, `B: every refused tile comes again with the fresh token (${again.length} of ${refused.length})`)
  await p.context().close()
}
{ // C
  const p = await open()
  await post('/__refuse', { all: true })
  await move(p, 5.16, 52.10)
  await p.clock.runFor(60_000); await move(p, 5.20, 52.11)
  await p.clock.runFor(30_000); await move(p, 5.08, 52.08)
  let l = await stubLog()
  ok(l.mapsetCalls === 2, 'C: a server that refuses every token: one renewal in 90 s', l.mapsetCalls)
  await p.clock.runFor(60_000); await move(p, 5.12, 52.12)
  l = await stubLog()
  ok(l.mapsetCalls <= 3, 'C: after 2.5 min at most one more', l.mapsetCalls)
  await p.context().close()
}
await b.close()
done('token')
