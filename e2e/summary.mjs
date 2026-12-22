// The summary at the top of the building panel (src/panel/summary.ts): first its sentences for every kind of answer the
// API can give (made-up values), then the panel itself: its place, no jump while the reports load, phone and dark.
//   node e2e/summary.mjs (map + stub running)
import { createServer } from 'vite'
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { summaryOf } = await vite.ssrLoadModule('/src/panel/summary.ts')

const KEYS = { drystand: 'drystandRisk', dewatering: 'dewateringDepthRisk', bio: 'bioInfectionRisk', research: 'unclassifiedRisk' }
const FIELD = { drystand: 'drystand_risk', dewatering: 'dewatering_depth_risk', bio: 'bio_infection_risk', research: 'unclassified_risk' }
/** an analysis: `risks` as { drystand: ['d', 'model'] } */
const analysis = ({ risks = {}, gate = null, leading = null, ...row } = {}) => ({
  construction_year: 1912, foundation_type: 'wood', foundation_type_reliability: 'cluster', recovery_type: null,
  ...Object.fromEntries(Object.entries(FIELD).map(([k, f]) => [f, risks[k]?.[0] ?? null])), ...row,
  explanation: { quickscanGate: gate, leading: leading && { id: leading, type: 'foundation_research' }, risks: Object.entries(KEYS).map(([k, key]) => ({ key, risk: risks[k]?.[0] ?? null, source: risks[k]?.[1] ?? null })) },
})
const say = (a, more = {}) => summaryOf({ analysis: a, inquiries: [], inquirySamples: [], recoveries: [], recoverySamples: [], reportsFailed: false, assessments: [], ...more }, 2026)
const is = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, got)
const has = (got, want, what) => ok(got.includes(want), what, got)
const no = (got, re, what) => ok(!re.test(got.join(' ')), what, got)

const DRY = { drystand: ['d', 'model'], bio: ['b', 'model'] }
const NONE = 'In deze kaart staat geen onderzoek of herstel van dit pand.'
const FO = { inquiries: [{ id: 7, type: 'foundation_research', document_date: '2019-06-14' }], inquirySamples: [{ inquiry_id: 7, foundation_type: 'wood' }] }
const VFO = { inquiries: [{ id: 8, type: 'facade_scan', document_date: '2021-03-01' }], inquirySamples: [{ inquiry_id: 8, foundation_type: null }] }

is(say(analysis({ risks: DRY })), [
  'Dit pand uit 1912 staat waarschijnlijk op houten palen.', 'Dat is afgeleid van onderzochte panden in de buurt.',
  'Voor droogstand is de risico-indicatie het hoogst: D (hoog risico), geschat uit fundering, grondwater en zakking.', NONE], 'a type from the block, an estimate, no reports')

// how sure: the words follow the recorded reliability, one to one
const sure = (r) => say(analysis({ foundation_type_reliability: r, risks: DRY })).slice(0, 2)
is(sure('supercluster'), sure('cluster'), 'cluster and supercluster ("Afgeleid" both) read the same')
is(sure('indicative'), ['Dit pand uit 1912 staat vermoedelijk op houten palen.', 'Dat is geschat uit onder meer het bouwjaar en de ondergrond.'], 'indicative: an estimate')
is(sure('established'), ['Dit pand uit 1912 staat op houten palen.', 'Dat is vastgesteld.'], 'established: no hedge')
for (const r of [null, 'something_new']) is(sure(r)[0], 'Dit pand uit 1912 staat volgens het model op houten palen.', `reliability ${r}: no claim about how sure`)

// what the type rests on, and own reports
const est = { foundation_type_reliability: 'established', leading: 7, risks: { drystand: ['e', 'research'], bio: ['c', 'research'], research: ['e', 'research'] } }
is(say(analysis(est), FO), ['Dit pand uit 1912 staat op houten palen.', 'Dat is vastgesteld met een funderingsonderzoek uit 2019.',
  'Voor droogstand is de risico-indicatie het hoogst: E (aanzienlijk hoog risico), uit onderzoek aan dit pand zelf.', 'In deze kaart staat geen herstel van dit pand.'], 'the building\'s own research, named once')
has(say(analysis(est), { ...FO, inquirySamples: [{ inquiry_id: 7, foundation_type: 'concrete' }] }), 'Dat is vastgesteld.', 'a report that says another type is not named as its source')
has(say(analysis(est), { ...FO, inquiries: [...FO.inquiries, { id: 9, type: 'note', document_date: '2004-01-01' }] }), 'In deze kaart staan 2 rapporten over dit pand, het nieuwste uit 2019, en geen herstel.', 'several reports')
for (const date of ['0012-03-15', '1970-01-01', '1880-05-01']) has(say(analysis({ risks: DRY }), { inquiries: [{ id: 9, type: 'archive_research', document_date: date }] }), 'In deze kaart staat één rapport over dit pand, een archiefonderzoek, en geen herstel.', `a date that cannot be right is left out (${date})`)
has(say(analysis({ risks: DRY }), { inquiries: [{ id: 9, type: 'unknown', document_date: '2004-01-01' }] }), 'In deze kaart staat één rapport over dit pand, uit 2004, en geen herstel.', 'a report of an unknown kind')

// a record the user may not see: nothing about it, and no "none" either
const hidden = say(analysis(est))
is(hidden.slice(1), ['Dat is vastgesteld.', 'Voor droogstand is de risico-indicatie het hoogst: E (aanzienlijk hoog risico).', 'In deze kaart staat geen herstel van dit pand.'], 'research the user does not get: neither told nor denied')
no(hidden, /onderzo|rapport/, '…not a word about research')
no(say(analysis(est), VFO), /uit onderzoek/, '…also not when there is another report he does get')
no(say(analysis({ recovery_type: 'table', risks: { drystand: ['a', 'herstel'] } })), /herstel/, 'herstel the user does not get: neither told nor denied')
for (const gate of ['qs_valid', 'qs_expired', 'fo_leading', 'qs_replaced']) no(say(analysis({ gate, risks: { ...DRY, bio: ['c', 'quickscan'] } })), /onderzoek/i, `…nor with ${gate}`)
is(say(analysis({ risks: DRY }), { reportsFailed: true }).at(-1), 'De rapporten over dit pand konden niet geladen worden.', 'reports that failed to load: said, no "none"')

// the VFO that no longer counts
has(say(analysis({ gate: 'qs_expired', risks: DRY }), VFO), 'Het Verkennend Funderingsonderzoek is verlopen en telt voor het risico niet meer mee.', 'an expired VFO')
has(say(analysis({ gate: 'qs_expired', leading: 8, foundation_type_reliability: 'established', risks: DRY }), { ...VFO, inquirySamples: [{ inquiry_id: 8, foundation_type: 'wood' }] }),
  'Dat is vastgesteld met een Verkennend Funderingsonderzoek uit 2021, dat verlopen is en voor het risico niet meer meetelt.', '…that also gave the type: in one sentence')

// the risks
const line = (risks, more) => say(analysis({ risks }), more)[2]
const all = (l, s) => ({ drystand: [l, s], dewatering: [l, s], bio: [l, s], research: [l, s] })
is(line({ drystand: ['c', 'model'], bio: ['c', 'model'] }), 'Voor droogstand en bacteriële aantasting is de risico-indicatie C (verhoogd risico), geschat uit fundering, grondwater, paallengte en zakking.', 'several risks with the same letter')
is(line({ dewatering: ['d', 'build_year'] }), 'Voor ontwateringsdiepte is de risico-indicatie D (hoog risico), alleen afgeleid van het bouwjaar.', 'one letter: not called the highest')
is(line({}), 'Voor dit pand is er geen risico-indicatie.', 'no letter at all')
is(line(all('c', 'quickscan'), VFO), 'Alle risico-indicaties zijn C (verhoogd risico), overgenomen uit het Verkennend Funderingsonderzoek.', 'a VFO')
is(line({ drystand: ['b', 'model'], research: ['e', 'cluster'] }), 'De hoogste risico-indicatie is E (aanzienlijk hoog risico), uit onderzoek of herstel in hetzelfde bouwblok.', 'the letter on the basis of research, from the block')
is(line({ drystand: ['d', 'model'], bio: ['b', 'model'], research: ['d', 'cluster'] }), 'De hoogste risico-indicatie is D (hoog risico): voor droogstand geschat door het model en op basis van onderzoek of herstel in hetzelfde bouwblok.', 'the same letter from two sources: each with its own')
is(line({ drystand: ['e', 'research'], bio: ['e', 'model'] }), 'Voor droogstand en bacteriële aantasting is de risico-indicatie E (aanzienlijk hoog risico).', '…and no source at all when one of them cannot be named')
is(line({ drystand: ['d', 'skew_signal'], bio: ['b', 'model'] }), 'Voor droogstand is de risico-indicatie het hoogst: D (hoog risico), geschat uit fundering, grondwater en zakking en verhoogd door de gemeten scheefstand van dit pand.', 'model-2027.1: a measured skew')
is(line({ drystand: ['d', 'research_bound'], bio: ['b', 'model'] }, FO), 'Voor droogstand is de risico-indicatie het hoogst: D (hoog risico), geschat uit fundering, grondwater en zakking en begrensd door verlopen onderzoek aan dit pand.', 'model-2027.1: bounded by expired research')
is(line({ research: ['c', 'research_bound'] }, FO), 'De risico-indicatie is C (verhoogd risico), een ondergrens uit verlopen onderzoek aan dit pand.', 'model-2027.1: a floor from expired research')
is(line({ drystand: ['d', 'unknown'] }), 'Voor droogstand is de risico-indicatie D (hoog risico).', 'a source this code does not know: the letter alone')
is(summaryOf({ analysis: { ...analysis({ risks: DRY }), explanation: null }, inquiries: [], inquirySamples: [], recoveries: [], recoverySamples: [], reportsFailed: false, assessments: [] }, 2026)[2], 'Voor droogstand is de risico-indicatie het hoogst: D (hoog risico).', 'an analysis without an explanation')

// herstel
const repaired = (samples) => say(analysis({ recovery_type: 'table', risks: all('a', 'herstel') }), { recoveries: [{ id: 1 }], recoverySamples: samples }).slice(2)
const A = 'Alle risico-indicaties zijn A (geen risico), want '
const ONLY = 'In deze kaart staat geen onderzoek van dit pand.'
is(repaired([{ status: 'executed', recovery_date: '2019-05-01' }, { status: null }]), [`${A}er is funderingsherstel uitgevoerd in 2019.`, ONLY], 'herstel, carried out')
is(repaired([{ status: 'executed', recovery_date: '2206-01-01', facade: ['rear', 'front'] }]), [`${A}er is funderingsherstel uitgevoerd aan de voorgevel en achtergevel.`, ONLY], 'herstel of a part of the building; a year to come is left out')
is(repaired([{ status: 'executed', recovery_date: '1905-07-03', facade: ['front', 'rear', 'sidewall_left', 'sidewall_right'] }]), [`${A}er is funderingsherstel uitgevoerd.`, ONLY], '…of all four facades: the whole building')
is(repaired([{ status: 'executed', recovery_date: '2019-05-01' }, { status: 'planned' }]), [`${A}het funderingsherstel is deels uitgevoerd in 2019 en deels gepland.`, ONLY], 'herstel carried out in part')
is(repaired([{ status: 'requested' }]), [`${A}er is funderingsherstel aangevraagd.`, ONLY], 'herstel asked for: not called done')
is(repaired([{ status: null }]), [`${A}er is funderingsherstel vastgelegd.`, 'Of dat is uitgevoerd, staat er niet bij.', ONLY], 'herstel without a status')
has(say(analysis({ risks: DRY }), { recoveries: [{ id: 1 }], recoverySamples: [{ status: 'planned' }] }), 'Er is funderingsherstel gepland.', 'herstel the letters do not rest on: a sentence of its own')

// the building
const first = (row) => say(analysis({ risks: DRY, ...row }))[0]
is(first({ construction_year: null }), 'Dit pand staat waarschijnlijk op houten palen.', 'no build year')
is(first({ construction_year: 1005 }), 'Dit pand staat waarschijnlijk op houten palen.', 'the build year the BAG uses for "not known"')
is(first({ construction_year: 2027, foundation_type: 'concrete' }), 'Dit pand met bouwjaar 2027 staat waarschijnlijk op betonpalen.', 'a building under construction')
is(first({ foundation_type: null }), 'Van dit pand uit 1912 is het funderingstype niet bekend.', 'no foundation type')
is(first({ foundation_type: 'new_type' }), 'Dit pand uit 1912 heeft waarschijnlijk het funderingstype ‘new type’.', 'a type this code does not know')
const types = Object.keys((await vite.ssrLoadModule('/src/panel/labels.json')).default.enums.FoundationType)
ok(types.every((t) => !first({ foundation_type: t }).includes('het funderingstype ‘') || t === 'other'), 'every foundation type has words of its own', types.map((t) => first({ foundation_type: t })))
const own = (...letters) => letters.map((risk, i) => ({ organization: { id: `${i}`, name: 'x' }, mayWrite: true, current: risk && { risk } }))
is(say(analysis({ risks: DRY }), { assessments: own('c') }).at(-1), 'Het eigen oordeel van uw organisatie is C.', 'an own assessment, beside the model\'s letter')
is(say(analysis({ risks: DRY }), { assessments: own('c', null, 'd') }).at(-1), 'De eigen oordelen van uw organisaties zijn C en D.', '…of several organisations')
is(say(analysis({ risks: DRY }), { assessments: own(null) }).at(-1), NONE, '…and none written')
is(say(null), [], 'no analysis: no summary')
await vite.close()

// ---- the panel ----
const PAND = '0344100000000210'
const LINK = `/map/eigen-kaart/building/${PAND}?view=flat`
const b = await browser()
await post('/__reset')
const answer = { analysis: analysis({ ...est, leading: 120154, foundation_type: 'wood_charger' }), report: { recoveries: [], recovery_samples: [] } }
await post('/__panel', { ...answer, delay: 6000 })
for (const [name, mode, opts] of [['desktop, light', 'light', {}], ['phone, dark', 'dark', { viewport: { width: 390, height: 844 } }]]) {
  const p = await page(b, opts)
  await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode)
  await login(p, LINK)
  await accept(p, 3000)
  const wait = p.locator('.words.wait')
  await wait.waitFor({ timeout: 30000 }).catch(() => {})
  ok((await wait.getAttribute('aria-hidden').catch(() => null)) === 'true' && (await p.locator('.words:not(.wait)').count()) === 0, `${name}: the place of the summary is kept while the reports load, and not read out`)
  await p.evaluate(() => document.querySelector('.bp .body').scrollTo(0, 0))
  const top = () => p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { words: r('.words'), hero: r('.bp .hero').top - r('.words').top, body: r('.bp .body') } })
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/${name.replace(/\W+/g, '-')}-loading.png` })
  const before = await top().catch(() => null)
  await p.locator('.words:not(.wait)').waitFor({ timeout: 15000 }).catch(() => {})
  const text = await p.locator('.words').innerText().catch(() => '')
  ok(text === 'Dit pand uit 1912 staat op houten palen met betonoplangers. Dat is vastgesteld met een funderingsonderzoek uit 2019. Voor droogstand is de risico-indicatie het hoogst: E (aanzienlijk hoog risico), uit onderzoek aan dit pand zelf. In deze kaart staat geen herstel van dit pand.', `${name}: the summary`, text)
  const after = await top().catch(() => null)
  ok(before && after && Math.abs(before.hero - after.hero) < 1, `${name}: nothing below it moves when it comes in`, { before: before?.hero, after: after?.hero })
  ok(after && after.words.left >= after.body.left && after.words.right <= after.body.right, `${name}: it stays inside the panel`)
  ok(await p.evaluate(() => { const w = document.querySelector('.words'); return !w.hasAttribute('aria-hidden') && [...w.parentElement.children].indexOf(w) === 0 && !!(document.querySelector('.bp h2').compareDocumentPosition(w) & 4) }), `${name}: read after the address, before everything else`)
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/${name.replace(/\W+/g, '-')}.png` })
  ok(p.errors.length === 0, `${name}: no script errors`, p.errors)
  await p.context().close()
}
await post('/__panel', { ...answer, fail: true })
{
  const p = await page(b)
  await login(p, LINK)
  await accept(p, 3000)
  await p.locator('.words:not(.wait)').waitFor({ timeout: 30000 }).catch(() => {})
  ok((await p.locator('.words').innerText().catch(() => '')).endsWith('De rapporten over dit pand konden niet geladen worden.'), 'reports that fail: the summary says so', await p.locator('.words').innerText().catch(() => ''))
  await p.context().close()
}
await post('/__reset')
await b.close()
done('summary')
