// "Waarom dit label?" in the building panel (src/panel/basis.ts): its words for answers of the API (e2e/why-cases.json:
// made-up buildings, the basis worked out by the API's own code), then the panel itself on a phone and a desktop.
//   node e2e/why.mjs (map + stub running); E2E_SHOTS=<dir> keeps pictures
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'

const cases = JSON.parse(readFileSync(new URL('./why-cases.json', import.meta.url), 'utf8'))
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { whyLabel } = await vite.ssrLoadModule('/src/panel/basis.ts')
const { show } = await vite.ssrLoadModule('/src/panel/fields.ts')
const { summaryOf } = await vite.ssrLoadModule('/src/panel/summary.ts')
const { explanationOf } = await vite.ssrLoadModule('/src/panel/explanation.ts')
const short = (a) => summaryOf({ analysis: a, inquiries: [], inquirySamples: [], recoveries: [], recoverySamples: [], reportsFailed: false, assessments: [] }, 2026).join(' ')
const is = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, got)
const w = Object.fromEntries(Object.entries(cases).map(([k, a]) => [k, whyLabel(a)]))

is(w.predicted.sentences, ['De hoogste risico-indicatie is D (hoog risico), door bacteriële aantasting.', 'Het zwakste gegeven is het funderingstype: dat is geschat, niet vastgesteld.'], 'a predicted wooden building')
ok(w.predicted.model === 'Model 2026.3, berekend op 22-12-2026', 'the model and the day it ran', w.predicted.model)
is(w.predicted.inputs.drystandRisk.map((i) => [i.label, i.value, i.from, i.reliability]), [
  ['Funderingstype', '', 'Door het model bepaald', 'Indicatief'],
  ['Grondwater', '', 'Door het model bepaald, uit een landelijke kaart', 'Indicatief'],
  ['Bovenkant hout', '', 'Door het model bepaald, met een aanname', 'Indicatief'],
  ['Zakking', 'Niet gemeten', 'Geen satellietmeting voor dit pand', null]], 'each input with its source and how sure it is; no value for what the model estimated')
ok(w.drawing.inputs.drystandRisk[0].value === 'Houten paalfundering', '…and with its value when a report established it', w.drawing.inputs.drystandRisk[0])
is(w.predicted.inputs.bioInfectionRisk.filter((i) => i.weakest).map((i) => i.key), ['foundationType'], 'the weakest is marked, once…')
ok(!w.predicted.inputs.drystandRisk.some((i) => i.weakest), '…and only at the risk that decides')
ok(w.drawing.sentences[1].includes('grondwater') && w.drawing.inputs.drystandRisk[0].from === 'Archiefonderzoek, 1-12-2026', 'with a drawing: the type names its report, the weakest is the next input', w.drawing)
is(w.safe.sentences, ['De risico-indicatie is A (geen risico), voor droogstand en de ontwateringsdiepte.', 'Het zwakste gegeven is het funderingstype: dat is geschat, niet vastgesteld.'], 'an A is explained like an E')
ok(w.safe.other.includes('kan de letter hoger worden'), '…and what would change it', w.safe.other)
ok(w.vfo.sentences.length === 1 && w.vfo.inputs.drystandRisk[0].from === 'Verkennend Funderingsonderzoek, 1-12-2026', 'a VFO: no weak input, the report named', w.vfo)
ok(!/\d{4}|nderzoek,/.test(JSON.stringify(w.hidden.inputs)), 'a report the API does not name is not named here', w.hidden.inputs)
ok(w.year.sentences[1].startsWith('Er is alleen een bouwjaar') && w.block.sentences[1].includes('bouwblok'), 'only a build year, and a letter from the block', [w.year.sentences, w.block.sentences])
ok(w.next.inputs.bioInfectionRisk.some((i) => i.key === 'pineShare') && !JSON.stringify([w.next, explanationOf(cases.next), short(cases.next)]).includes('paallengte'), 'model-2027.1: wood species and age, nowhere the pile length', [w.next, explanationOf(cases.next), short(cases.next)])
// the level is a depth: water above the surface is negative, and never shown as a minus below it
is([0.62, '-0.62', 12.5, 0, '-0.004', null].map((v) => show('analysis', 'groundWaterLevel', v)), ['0,62 m onder maaiveld', '0,62 m boven maaiveld', '12,50 m onder maaiveld', 'Op maaiveldhoogte', 'Op maaiveldhoogte', 'Geen data'], 'the groundwater below, above and at the surface')
// the groundwater as the weakest input: said to be from the map only when the API says so
const water = (source) => { const a = structuredClone(cases.drawing); for (const r of a.explanation.basis.risks) for (const i of r.inputs) if (i.key === 'groundwater') i.source = source; return whyLabel(a).sentences[1] }
is(['map', 'report_or_map', 'report'].map(water), [
  'Het zwakste gegeven is het grondwater: dat komt van een landelijke kaart en is niet bij dit pand gemeten.',
  'Het zwakste gegeven is het grondwater: dat komt van een landelijke kaart of uit een rapport over dit pand. Welke van de twee is hier niet bekend.',
  'Het funderingstype en het grondwater komen uit een rapport over dit pand. Toch blijft de risico-indicatie een schatting.'], 'the groundwater: from the map, not known, or measured')
ok(water('map') === w.drawing.sentences[1], 'model-2026.3 says what it said')
ok(short(cases.predicted).includes('paallengte'), 'model-2026.3 keeps the pile length')
// never another letter than "In het kort" and the tiles, and no promise of a better one
for (const [k, a] of Object.entries(cases)) {
  const words = w[k].sentences[0].match(/is ([A-E]) \(/)[1], brief = short(a).match(/([A-E]) \((?:geen|laag|verhoogd|hoog|aanzienlijk)/)[1]
  ok(words === brief && words.toLowerCase() === a.explanation.basis.letter, `${k}: the same letter as "In het kort"`, [words, brief])
  ok(!/kan de letter lager worden|wordt (beter|lager)/.test(`${w[k].sentences} ${w[k].other}`), `${k}: no promise of a better letter`)
}
is([whyLabel(null), whyLabel({ ...cases.predicted, explanation: { risks: [] } }), whyLabel({ ...cases.predicted, bio_infection_risk: 'b' })], [null, null, null], 'an older API, or letters that are not those of the basis: nothing')
await vite.close()

const b = await browser()
await post('/__reset')
for (const [name, analysis, mode, opts] of [
  ['phone-light-predicted', cases.predicted, 'light', { viewport: { width: 390, height: 844 } }], ['phone-dark-vfo', cases.vfo, 'dark', { viewport: { width: 390, height: 844 } }],
  ['desktop-light-a', cases.safe, 'light', { viewport: { width: 1280, height: 900 } }],
]) {
  await post('/__panel', { analysis, report: { inquiries: [], inquiry_samples: [], recoveries: [], recovery_samples: [] } })
  const p = await page(b, opts)
  await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode)
  await login(p, '/map/eigen-kaart/building/0344100000000213?view=flat')
  await accept(p, 3000)
  await p.getByRole('button', { name: 'Waarom dit label?' }).click({ timeout: 30000 })
  await p.locator('.bp .label').waitFor({ timeout: 10000 })
  ok((await p.locator('.bp .label').innerText()).includes(whyWords(analysis)), `${name}: the button opens the reasons`)
  await p.waitForTimeout(400)
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` })
  const first = p.locator('.bp .inputs summary').first()
  ok((await p.locator('.bp .inputs[open]').count()) === 0, `${name}: the inputs are closed until asked for`)
  await first.click()
  const list = p.locator('.bp .inputs[open] li')
  ok((await list.count()) > 0 && await p.evaluate(() => { const o = document.querySelector('.bp .body'); return o.scrollWidth <= o.clientWidth }), `${name}: they open, and stay inside the panel`)
  if (process.env.E2E_SHOTS) { await p.evaluate(() => document.querySelector('.bp .inputs[open]').closest('.risk').scrollIntoView()); await p.waitForTimeout(400); await p.screenshot({ path: `${process.env.E2E_SHOTS}/${name}-open.png` }) }
  ok(p.errors.length === 0, `${name}: no script errors`, p.errors)
  await p.context().close()
}
// an API that does not send the basis yet: the view as it was
await post('/__panel', { analysis: { ...cases.predicted, explanation: { ...cases.predicted.explanation, basis: undefined } } })
{
  const p = await page(b)
  await login(p, `${new URL('/map/eigen-kaart/building/0344100000000213/foundation-risk?view=flat', MAP).pathname}?view=flat`)
  await accept(p, 3000)
  await p.locator('.bp .risk').first().waitFor({ timeout: 30000 }).catch(() => {})
  ok((await p.locator('.bp .risk').count()) === 4 && (await p.locator('.bp .label, .bp .inputs, .bp .whylink').count()) === 0, 'an API without it: the panel as before')
  await p.context().close()
}
await post('/__reset')
await b.close()
done('why')

function whyWords(a) { return `De ${a.explanation.basis.deciding.length === a.explanation.basis.risks.length ? '' : 'hoogste '}risico-indicatie is ${a.explanation.basis.letter.toUpperCase()}` }
