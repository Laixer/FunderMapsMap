// The summary of a research report, in the research view of the building panel: shown with its pages and marked as
// written by AI and checked by a person when the API sends one; nothing of it without one. Made-up text.
//   node e2e/report.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'

const b = await browser()
await post('/__reset')
const flat = (s) => s.replace(/\s+/g, ' ').trim()
const SUMMARY = {
  approved_at: '2026-12-22T09:00:00Z', buildings: 3,
  sentences: [
    { kind: 'found', text: 'De fundering bestaat uit houten palen met langshout (liggend hout op de palen).', page: 9 },
    { kind: 'judged', text: 'De fundering is beoordeeld als matig, met een indicatieve handhavingstermijn (hoe lang de fundering naar verwachting nog voldoet) van 5 tot 15 jaar.', page: 32 },
    { kind: 'advised', text: '<b>Geadviseerd</b> wordt het pand te monitoren op zakking.', page: 32 },
  ],
}

/** the research view, with the stand-in's report answer changed by `change` */
async function research(change, opts) {
  const p = await page(b, opts)
  await p.route(/\/api\/report\/[^/]+$/, async (r) => {
    const res = await r.fetch()
    const json = await res.json().catch(() => null)
    if (json?.inquiries?.length) change(json.inquiries[0])
    await r.fulfill({ response: res, json })
  })
  await login(p, '/map/eigen-kaart/building/0344100000000000/inquiry?view=flat&debug')
  await accept(p, 3000)
  await p.getByRole('heading', { name: 'Onderzoeksinformatie' }).waitFor({ timeout: 30000 })
  return p
}

{
  const p = await research((i) => { i.summary = SUMMARY })
  const s = p.getByRole('region', { name: 'Samenvatting van het rapport' })
  const text = flat(await s.innerText())
  ok((await s.locator('li').count()) === 3, 'every sentence is there', text)
  ok(text.includes('(pagina 9)') && text.includes('(pagina 32)'), '…with its page', text)
  ok(/Geschreven door AI, gecontroleerd door een medewerker van FunderMaps op 22 december 2026/.test(text), '…marked as AI text a person checked', text)
  ok(text.includes('Dit rapport gaat over 3 panden'), '…and it says the report is about more buildings', text)
  ok(text.includes('<b>Geadviseerd</b>'), 'text is text, never markup', text)
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/map-research.png` })
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/map-research-dark.png` })
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}
for (const [what, change] of [['no field (an older API)', () => {}], ['null (none approved)', (i) => { i.summary = null }], ['an empty list', (i) => { i.summary = { sentences: [] } }]]) {
  const p = await research(change)
  ok((await p.getByText('Samenvatting van het rapport').count()) === 0, `${what}: the view is as it was`)
  ok(p.errors.length === 0, '…without script errors', p.errors)
  await p.context().close()
}
await b.close()
done('report')
