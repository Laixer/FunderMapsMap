// A letter or value FunderMaps set by hand (`explanation.override` of the analysis): what the panel says of it, for answers
// of the API (e2e/hand-cases.json: made-up buildings, the explanation worked out by the API's own code), then the panel
// itself, light and dark. An answer without it reads as before.
//   node e2e/hand.mjs (map + stub running); E2E_SHOTS=<dir> keeps pictures
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import { accept, browser, done, login, ok, page, post } from './lib.mjs'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const cases = JSON.parse(readFileSync(new URL('./hand-cases.json', import.meta.url), 'utf8'))
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { whyLabel } = await vite.ssrLoadModule('/src/panel/basis.ts')
const { summaryOf } = await vite.ssrLoadModule('/src/panel/summary.ts')
const { explanationOf, handLine } = await vite.ssrLoadModule('/src/panel/explanation.ts')
const { warningFor } = await vite.ssrLoadModule('/src/panel/own-assessment.ts')
const EMPTY = { inquiries: [], inquirySamples: [], recoveries: [], recoverySamples: [], reportsFailed: false, assessments: [] }
const short = (a, more) => summaryOf({ analysis: a, ...EMPTY, ...more }, 2027)
const is = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, got)
const BY = 'met de hand vastgesteld door FunderMaps op 4-1-2027'

// everything by hand
{
  const e = explanationOf(cases.all), l = whyLabel(cases.all)
  is(e.why, { drystandRisk: `Niet van toepassing op dit pand: ${BY}.`, dewateringDepthRisk: `M${BY.slice(1)}.`, bioInfectionRisk: `Niet van toepassing op dit pand: ${BY}.`, unclassifiedRisk: `M${BY.slice(1)}.` }, 'every letter says it was set by hand, also "does not apply"')
  ok(e.gate === null, '…and no VFO is said to go before them', e.gate)
  is(l.sentences.slice(1), [`Deze letter is ${BY} en komt niet uit het model.`], '"Waarom dit label?": by hand, and no weakest input')
  ok(l.model === null && l.other.startsWith('Een nieuwe berekening van het model verandert deze letter niet.'), '…the model is not named as its maker, and a new run does not change it', l)
  is(short(cases.all).slice(0, 3), ['Dit pand uit 1910 staat op betonpalen.', `Dat is ${BY}.`, `Het risico is B (laag), door de ontwateringsdiepte: ${BY}.`], '"In het kort": the type and the letter')
  is(handLine(cases.all, 'foundation_type', 'recovery_type'), `Het funderingstype is ${BY}.`, 'the view Fundering')
  const report = { inquiries: [{ id: 7, type: 'foundation_research', document_date: '2019-06-14' }], inquirySamples: [{ inquiry_id: 7, foundation_type: 'concrete' }] }
  ok(!short({ ...cases.all, explanation: { ...cases.all.explanation, leading: { id: 7, type: 'foundation_research' } } }, report)[1].includes('onderzoek'), 'a type set by hand is not said to come from a report')
  const guess = short({ ...cases.all, foundation_type_reliability: 'indicative' })
  is(guess.slice(0, 2), ['Dit pand uit 1910 staat vermoedelijk op betonpalen.', 'Dat is een inschatting die FunderMaps op 4-1-2027 met de hand heeft vastgelegd.'], 'an indicative type set by hand: an estimate, not a finding')
  ok(warningFor('a', cases.all)?.startsWith('FunderMaps heeft een met de hand vastgesteld risico voor dit pand dat uitkomt op B'), 'an own assessment more favourable than it: said', warningFor('a', cases.all))
}
// one letter
{
  const e = explanationOf(cases.letter), l = whyLabel(cases.letter)
  ok(e.why.drystandRisk === `M${BY.slice(1)}.` && e.why.bioInfectionRisk.startsWith('Geschat door het model'), 'one letter by hand: the others keep their own source', e.why)
  ok(l.model.startsWith('Model 2027.1') && l.sentences[1].includes(BY), '…and the model stays named for those', l)
  is(handLine(cases.letter, 'foundation_type', 'construction_year'), null, '…nothing about values that were not set')
}
is(whyLabel(cases.tie).sentences[1], `Voor bacteriële aantasting is de letter ${BY}.`, 'the same letter from the model and by hand: which one')
// values beside the letters
is(handLine(cases.values, 'construction_year', 'ground_water_level', 'ground_level'), `Het bouwjaar en de grondwaterstand zijn ${BY}.`, 'the values of the view Pand')
is(handLine(cases.values, 'drystand'), `De droogstand in meters is ${BY}.`, 'a depth under a letter of the model')
is(handLine(cases.repair, 'recovery_type'), `Vastgelegd herstel telt voor dit pand niet mee: dat is ${BY}.`, 'a repair that does not count')
// an API that does not send it, or sends null: word for word as before
{
  const a = cases.none, older = { ...a, explanation: { ...a.explanation, override: undefined } }
  is([explanationOf(older), whyLabel(older), short(older)], [explanationOf(a), whyLabel(a), short(a)], 'nothing set by hand: null and not sent are the same')
  ok(!JSON.stringify([explanationOf(a), whyLabel(a), short(a)]).includes('hand'), '…and nothing speaks of "met de hand"')
}
for (const o of [{}, { fields: [] }, { fields: 'x' }, 'x', { fields: [1] }]) is(short({ ...cases.none, explanation: { ...cases.none.explanation, override: o } }), short(cases.none), `an odd answer (${JSON.stringify(o)}) says nothing`)
ok(short({ ...cases.letter, explanation: { ...cases.letter.explanation, override: { fields: ['drystand_risk'], date: null } } })[2].endsWith('met de hand vastgesteld door FunderMaps.'), 'without a date: no "op"')
ok(!/undefined|null|NaN| {2}|\.\.|,\.| ,/.test(Object.values(cases).flatMap((a) => [...short(a), ...Object.values(explanationOf(a).why), ...whyLabel(a).sentences]).join(' ')), 'no broken sentence')
await vite.close()

// ---- the panel ----
const b = await browser()
await post('/__reset')
const NOTHING = { inquiries: [], inquiry_samples: [], recoveries: [], recovery_samples: [] }
async function audit(p, name) {
  await p.waitForTimeout(500)
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(AXE)
  const r = await p.evaluate(async () => (await window.axe.run(document.querySelector('.bp'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] })).violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`)))
  ok(r.length === 0, `axe: ${name}: no rule broken`, r)
}
await post('/__ground', { for: 'users' })
const REASON = cases.all.explanation.override.reason
for (const [mode, opts] of [['light', {}], ['dark', {}], ['dark phone', { viewport: { width: 390, height: 844 } }]]) {
  for (const [kase, view, wants, not] of [
    ['all', '', [BY], 'Toelichting'],
    ['all', '/foundation-risk', [BY, 'Toelichting:', REASON, 'komt niet uit het model'], 'gaat voor op de schatting'],
    ['all', '/foundation', [`Het funderingstype is ${BY}`, REASON], null],
    ['letter', '/foundation-risk', [BY, 'Geschat door het model'], 'Toelichting'],
    ['values', '/building', ['Het bouwjaar en de grondwaterstand zijn', 'Toelichting:', 'Grondwaterstand'], 'landelijk watermodel'],
    ['letter', '/building', ['Grondwaterstand volgens landelijk watermodel'], 'met de hand'],
    ['all', '/ground', [`Het funderingstype is ${BY}`, REASON], null],
    ['values', '/ground', [`De grondwaterstand is ${BY}`, 'Toelichting:', 'Grondwaterstand'], 'landelijk watermodel'],
    ['letter', '/ground', ['Grondwaterstand volgens landelijk watermodel'], 'met de hand'],
  ]) {
    const name = `${mode}, ${kase}${view}`
    await post('/__panel', { analysis: cases[kase], report: NOTHING })
    const p = await page(b, opts)
    await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode.split(' ')[0])
    await login(p, `/map/eigen-kaart/building/0344100000000213${view}?view=flat`)
    await accept(p, 3000)
    await p.locator(view === '/ground' ? '.bp .layers' : view ? '.bp .body h3' : '.words:not(.wait)').first().waitFor({ timeout: 30000 }).catch(() => {})
    const text = (await p.locator('.bp .body').innerText().catch(() => '')).replace(/\s+/g, ' ')
    ok(wants.every((x) => text.includes(x)) && (!not || !text.includes(not)), `${name}: said, with the date`, text.slice(0, 900))
    ok(await p.evaluate(() => { const o = document.querySelector('.bp .body'); return o.scrollWidth <= o.clientWidth }), `${name}: inside the panel`)
    await audit(p, name)
    if (process.env.E2E_SHOTS) await p.locator('.bp').screenshot({ path: `${process.env.E2E_SHOTS}/${name.replace(/\W+/g, '-')}.png` })
    ok(p.errors.length === 0, `${name}: no script errors`, p.errors)
    await p.context().close()
  }
}
await post('/__reset')
await b.close()
done('hand')
