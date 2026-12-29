// The building panel: a guest gets the login card, a user everything the API gives (made-up answers from the stand-in).
//   node e2e/panel.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started, stubLog } from './lib.mjs'
import { city3d } from './city3d.mjs'

const PAND = '0344100000000210'
const LINK = `/map/eigen-kaart/building/${PAND}`
const b = await browser()
await post('/__reset')

// a guest with a building link on the public map: the map and the login card, no panel, and no call that needs a login
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek/building/${PAND}?view=flat`)
  await accept(p, 15000)
  await p.waitForTimeout(4000)
  ok((await p.locator('aside.info, aside.bp').count()) === 0 && (await p.locator('.login-card').count()) === 1 && (await p.locator('canvas').count()) > 0,
    'a guest opening a building link gets the map and the card that says logging in shows the data, no building panel')
  ok(!(await stubLog()).api.some((c) => /\/api\/(product|report|incident)\//.test(c)), '…and no call that needs a login', (await stubLog()).api)
  await p.context().close()
}

const p = await page(b)
const text = async (sel) => ((await p.locator(sel).first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
await login(p, `${LINK}?view=flat`)
await accept(p, 3000)
const shown = await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 }).then(() => true, () => false)
ok(shown, 'a user gets the building panel from a building link')
const head = await text('aside.bp > header')
ok(head.includes('Voorbeeldstraat 12') && head.includes('3511 AB Voorbeeldstad') && head.includes(PAND), 'the header: address, postcode and town, pand number', head)
ok((await p.title()) === 'Voorbeeldstraat 12 — FunderMaps', 'the tab title is the address', await p.title())
const main = await text('aside.bp')
ok(main.includes('Houten paalfundering') && main.includes('1910'), 'the key facts: foundation type and building year, in words', main.slice(0, 400))
ok(main.includes('-2,31') && /mm\/jaar/.test(main), 'subsidence with its unit, the Dutch way', main.slice(0, 600))
const api = (await stubLog()).api
ok(api.some((c) => c.includes(`/product/NL.IMBAG.PAND.${PAND}/analysis`)) && api.some((c) => c.includes(`/report/NL.IMBAG.PAND.${PAND}`)), 'the panel asked the API for the analysis and the reports', api.filter((c) => /product|report/.test(c)))
ok(p.errors.length === 0, 'no script errors', p.errors)
// a building outside the organisation's area: its address, one sentence that says so with whom to ask, no facts and no PDF
{
  await post('/__panel', { outside: true })
  await p.goto(`${MAP}${LINK}?view=flat`)
  await p.getByText('Buiten het gebied van uw organisatie').waitFor({ timeout: 30000 }).catch(() => {})
  const t = await text('aside.bp')
  ok(t.includes('Voorbeeldstraat 12') && t.includes('Dit pand ligt buiten het gebied van de kaart van uw organisatie.') && !t.includes('Geen data beschikbaar'), 'a building outside the area: the address and a sentence that says so', t.slice(0, 300))
  ok(/^mailto:.+@/.test((await p.getByRole('link', { name: 'Neem contact op' }).getAttribute('href').catch(() => '')) ?? '') && (await p.getByRole('button', { name: 'PDF downloaden' }).count()) === 0, '…with whom to ask, and no PDF button')
  ok(await p.getByRole('link', { name: 'Neem contact op' }).evaluate((a) => { const s = document.createElement('i'); s.style.color = 'var(--accent-text)'; a.after(s); const same = getComputedStyle(a).color === getComputedStyle(s).color; s.remove(); return same }), '…its link in the map\'s own colour')
  if (process.env.E2E_SHOT) await p.screenshot({ path: process.env.E2E_SHOT })
  await post('/__panel', {})
  ok(p.errors.length === 0, 'no script errors', p.errors)
}
// the evidence of a registered repair: only in the answer for the organisation that owns the data; a repair of a part has no recovery
{
  const repairs = [{ id: 771, document_name: 'Herstelregistratie NHR-2027-0001', type: 'unknown', document_date: '2026-11-18', document_file: null, note: null, audit_status: 'done', create_date: '2027-01-08T00:00:00Z' }]
  const evidence = [
    { reference: 'NHR-2027-0001', recovery_id: 771, method: 'Tafelconstructie', extent: 'Hele fundering', date: '2026-11-18', files: [{ id: 1, name: 'Factuur.pdf', kind: 'Factuur' }] },
    { reference: 'NHR-2027-0002', recovery_id: null, method: 'Gedeeltelijk herstel', extent: 'Aanbouw', date: '2026-10-02', files: [{ id: 2, name: 'Foto aanbouw.jpg', kind: 'Foto' }] },
  ]
  const look = async (report) => {
    await post('/__panel', { report })
    await p.goto(`${MAP}${LINK}?view=flat`)
    const way = p.getByRole('button', { name: 'Bekijk herstelinformatie' })
    await way.waitFor({ timeout: 30000 }); await p.waitForFunction(() => !document.querySelector('aside.bp')?.textContent.includes('laden…'), null, { timeout: 15000 }).catch(() => {})
    if (await way.isDisabled()) return null
    await way.click()
    return text('aside.bp')
  }
  const theirs = await look({ recoveries: repairs, recovery_samples: [] })
  ok(theirs?.includes('NHR-2027-0001') && !theirs.includes('BEWIJS'), 'somebody else sees the repair and no evidence', theirs)
  const own = await look({ recoveries: repairs, recovery_samples: [], repair_evidence: evidence })
  ok(own?.includes('BEWIJS') && own.includes('Factuur.pdf') && own.includes('Alleen uw organisatie'), 'the owner of the data gets the evidence with the repair', own)
  ok(own?.includes('Gedeeltelijk herstel, Aanbouw, 2 oktober 2026') && own.includes('Foto aanbouw.jpg'), '…and the repair of a part, which is not among the recoveries', own)
  if (process.env.E2E_SHOT_EVIDENCE) { await p.locator('aside.bp').screenshot({ path: process.env.E2E_SHOT_EVIDENCE }) }
  const [asked] = await Promise.all([p.waitForRequest((r) => r.url().includes('/api/recovery/evidence/1/download'), { timeout: 10000 }).catch(() => null), p.getByRole('button', { name: /Factuur\.pdf/ }).click()])
  ok(!!asked, 'a click asks the API for that one file')
  const part = await look({ recoveries: [], recovery_samples: [], repair_evidence: [evidence[1]] })
  ok(part?.includes('telt niet mee als hersteld pand') && !part.includes('NHR-2027-0001'), 'a building with a repair of a part only opens too', part)
  ok((await look({ recoveries: [], recovery_samples: [] })) === null, 'nothing repaired: nothing to open')
  await post('/__panel', {})
  ok(p.errors.length === 0, 'no script errors', p.errors)
}
// the 3D view (a made-up tile, e2e/city3d.mjs): the chosen building and the one under the pointer have lines along their
// edges, no other building has, and they go with the choice
{
  const q = await page(b)
  await city3d(q)
  await login(q, '/map/eigen-kaart?view=3d&debug')
  await started(q)
  await q.waitForFunction(() => window.__layer?.views.size && !window.__ctl.ui.status.busy, null, { timeout: 40000 }).catch(() => {})
  const lines = (run) => q.evaluate((run) => {
    const c = window.__ctl, [view] = window.__layer.views
    new Function('c', 'hit', run)(c, (feature) => ({ view, feature }))
    return window.__layer.scene.children.filter((o) => o.isLineSegments && o.visible).map((o) => `${o.geometry.attributes.position.count / 2} of ${o.geometry.attributes.featureIndex.array[0]}`).join()
  }, run)
  const seen = [await lines(''), await lines('c.select(hit(210))'), await lines('c.setHover(hit(211))'), await lines('c.setHover(null)'), await lines('c.select(null)')]
  ok(seen.join(' | ') === ' | 12 of 210 | 12 of 210,12 of 211 | 12 of 210 | ', 'in 3D the twelve edges of the chosen and of the hovered building are drawn, and nobody else\'s', seen)
  ok(q.errors.length === 0, 'no script errors', q.errors)
  await q.context().close()
}
await b.close()
done('panel')
