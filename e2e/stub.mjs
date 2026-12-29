// The stand-in for everything the map talks to, for the checks in e2e/: no live service is ever asked.
//   node e2e/stub.mjs <dist dir> <map port> <stub port>
// Map:  http://127.0.0.1:<map port>  the built app, any unknown path gets index.html (as the host does)
// Stub: http://127.0.0.1:<stub port>/api/…    the API (a made-up public mapset, a login in a cookie, a made-up user)
//       http://127.0.0.1:<stub port>/tiles/…  the tile server: a plain base map, TileJSON, and made-up buildings as vector
//                                             tiles at /tiles/t/<token>/<source>/z/x/y. A token ends two hours after the
//                                             stub's clock; an ended one is refused (403), like the real tile proxy.
//                                             building_history: a made-up history of some of the buildings (HISTORY).
//       POST /api/map/ask                   "Vraag de kaart": canned actions for a few known questions, and a 429 and a
//                                             503 (no model is asked)
//       POST /api/auth/sso/lookup           logging in through the organisation, per e-mail domain (SSO_DOMAINS);
//       GET  /api/auth/sso/start            straight back to callbackURL logged in, as the provider and the API would;
//                                             a reset of an "only SSO" user is refused (SSO_REQUIRED), a password login
//                                             gets the answer of a wrong password
//       GET /api/map/statistics[/organizations|/areas]  "Gebiedscijfers": one organisation with a map of one made-up
//                                             municipality, its districts and a neighbourhood, and made-up figures; it
//                                             owns buildings (portfolio) unless POST /__stats {portfolio: false}; the
//                                             terugmeldingen per source unless {feedback: false} (an API before them)
//       GET|POST /api/map/actions…          the organisation's follow-up actions on hotspots: kept in memory (a page is 3
//                                             rows, not 25), a few made-up ones on two buildings to begin with, the hotspots
//                                             are the first 8 buildings of the grid
//       GET /api/geocoder/building-info/<id>  a building of the grid; or ELSEWHERE, a made-up building in another
//                                             municipality, outside the public map's fence (GM0344)
// Control (for the checks): POST /__now {now} sets the stub's clock (ms); POST /__refuse {all} refuses every token;
//                           POST /__stats {portfolio, feedback} says whether the organisation owns buildings and
//                           whether the figures carry the terugmeldingen (both default true);
//                           POST /__actions {write, fail, off, organizations} says whether the user may add actions
//                           (default true), makes the next write answer this status, takes the routes away (an API
//                           without them), and names how many organisations of the user hold the building (default 1);
//                           POST /__mapsets {wide} gives the user a third mapset whose layers cover all six subjects;
//                           POST /__panel {analysis, report, delay, fail, outside, assessments} puts values over the panel's
//                           analysis and reports, holds the reports back (ms) or fails them, puts the building outside the
//                           organisation's area, gives own assessments;
//                           POST /__ground {for, staff, release} switches "Ondergrond" on: who sees it (off, staff, users; default: there is no
//                           switch file at all) and whether the user is one of FunderMaps' own staff; its files are made up below;
//                           POST /__src {src} makes the tokens name these sources (null: none); POST /__sso {error,
//                           busy} makes the next SSO start come back with ?sso_error=<error> and the next <busy>
//                           lookups answer 429; GET /__log; POST /__reset.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { encodeTile, toTile } from './mvt.mjs'
import { groundAnswer } from './ground-files.mjs'

const [DIST, MAP_PORT, STUB_PORT] = [path.resolve(process.argv[2] ?? "dist"), Number(process.argv[3] ?? 4981), Number(process.argv[4] ?? 4997)]
const BASE = `http://127.0.0.1:${STUB_PORT}`
const TTL = 2 * 3600_000
let now = Date.now()
let refuseAll = false
/** the sources the tokens name (claim "src"), for a check; null: none, as for every mapset here */
let namedSrc = null
const log = { mapsetCalls: 0, issued: [], tiles: [], api: [], ask: [], ssoLookup: [], ssoStart: [], stats: [], actions: [], ground: [] }
/** the sso_error the next SSO start comes back with (null: it logs in); how many lookups are still refused (429) */
let ssoFail = null
let ssoBusy = 0
/** "Gebiedscijfers": whether the organisation owns buildings (its portfolio exists) */
let statsPortfolio = true
let statsFeedback = true
/** the follow-up actions: may the user write, the status the next write answers (null: it goes through), are the routes there */
let follow = { write: true, fail: null, off: false, organizations: 1 }

// ---- made-up data ----
const CENTER = [5.1214, 52.0907]
const CONSENT = 'Dit is een voorbeeldkaart met verzonnen gegevens. Er kunnen geen rechten aan worden ontleend.'
const LAYERSET = [
  { id: 'foundation-recovery', name: 'Hersteld', order: 1, fields: [{ name: 'Volledig herstel', color: '5cbe55' }, { name: 'Partieel herstel', color: '47baa5' }, { name: 'Paalkopverlaging', color: '8c4bb6' }, { name: 'Grondverbetering', color: 'c67e70' }, { name: 'Onbekend', color: '5B4AB7' }] },
  { id: 'foundation-type-established', name: 'Funderingstype', order: 2, fields: [] },
]
const MAPSETS = {
  // a public map is fenced to its municipality, as the live ones are
  public: { id: 'voorbeeld-1', name: 'Voorbeeld publiek', slug: 'voorbeeld-publiek', public: true, consent: CONSENT, fence: ['GM0344'] },
  // the organisation's own map has a risk layer as well
  own: { id: 'eigen-1', name: 'Gemeente Voorbeeld', slug: 'eigen-kaart', public: false, consent: null, layerset: [...LAYERSET,
    { id: 'drystand-risk', name: 'Droogstand', order: 3, fields: [{ name: 'A', color: '42FF33' }, { name: 'B', color: 'D1FF33' }, { name: 'C', color: 'FFEC33' }, { name: 'D', color: 'FFAC33' }, { name: 'E', color: 'FF5533' }] }] },
}
/** a mapset of the user with a layer of each subject (POST /__mapsets {wide: true}): six tabs over its layers */
const WIDE = { id: 'breed-1', name: 'Alle onderwerpen', slug: 'alle-onderwerpen', public: false, consent: null, layerset: [
  { id: 'foundation-type-established', name: 'Funderingstype', order: 1, fields: [] },
  { id: 'drystand-risk', name: 'Droogstand', order: 2, fields: [] },
  { id: 'facade-type', name: 'Scheuren', order: 3, fields: [] },
  { id: 'construction-year', name: 'Bouwjaar', order: 4, fields: [] },
  { id: 'inquiry-type', name: 'Rapportagetype', order: 5, fields: [] },
  { id: 'incident-neighborhood', name: 'Per buurt', order: 6, fields: [] },
] }
let wide = false
/** a mapset with the layer "Uitvoerder" (POST /__mapsets {contractor: true}); its legend lacks a class the map draws */
const CONTRACTOR = { id: 'uitvoerder-1', name: 'Uitvoerders', slug: 'uitvoerders', public: false, consent: null, layerset: [
  { id: 'contractor', name: 'Uitvoerder', order: 1, fields: [{ name: 'KCAF', color: '85DBBE' }, { name: 'Gemeente Rotterdam', color: '7EDF9A' }, { name: 'Overig', color: '6A6C70' }] },
] }
const CONTRACTORS = ['KCAF', 'Gemeente Rotterdam', 'Ingenieursbureau Rotterdam', 'Voorbeeld B.V.']
let contractor = false
/** what POST /__panel puts over the building panel's answers, for its summary */
const PLAIN = { analysis: {}, report: {}, delay: 0, fail: false, outside: false, assessments: null }
let panel = PLAIN
/** a building in another municipality, 3 km east of the grid: outside the public map's fence, no data tiles there */
const ELSEWHERE = { id: '0599100000000001', lon: CENTER[0] + 0.044, lat: CENTER[1] + 0.002 }
const RECOVERY = ['table', 'pile_in_wall', 'pile_lowering', 'injection', 'unknown', null, null, null]
const FOUNDATION = ['wood', 'concrete', 'no_pile']
const RISK = ['a', 'b', 'c', 'd', 'e']
/** a 20 by 20 grid of square buildings, 30 m apart, around CENTER */
const BUILDINGS = []
{
  const dLat = 1 / 111320, dLon = 1 / (111320 * Math.cos((CENTER[1] * Math.PI) / 180))
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
    const n = i * 20 + j
    const lon = CENTER[0] + (j - 10) * 30 * dLon, lat = CENTER[1] + (i - 10) * 30 * dLat
    BUILDINGS.push({
      box: [lon, lat, lon + 18 * dLon, lat + 14 * dLat],
      props: {
        building_id: `NL.IMBAG.Pand.0344100000${String(n).padStart(6, '0')}`, address_count: 1 + (n % 3), recovery_type: RECOVERY[n % 8],
        foundation_type: FOUNDATION[n % 3], foundation_type_reliability: 'established', construction_year: 1900 + (n % 100),
        drystand_risk: RISK[n % 5], dewatering_depth_risk: RISK[(n + 1) % 5], bio_infection_risk: RISK[(n + 2) % 5], unclassified_risk: RISK[(n + 3) % 5],
        municipality_id: 'GM0344', district_id: 'WK034401', neighborhood_id: 'BU03440101', height: 9,
      },
    })
  }
}
// ---- a made-up history (the tile source building_history): the months there are, and per building that changed the
// months it changed and its values from then on. Every tenth building had another drystand letter until 2025-08; every
// 25th from the second came into the model in 2026-02; every 15th from the fourth was "indicative" until 2025-02.
const HISTORY_MONTHS = ['2024-08', '2025-02', '2025-08', '2026-02', '2026-08', '2026-11']
const HISTORY_FIELDS = ['foundation_type', 'foundation_type_reliability', 'drystand_risk', 'bio_infection_risk', 'dewatering_depth_risk', 'unclassified_risk', 'recovery_type']
function history(n, props) {
  const now = HISTORY_FIELDS.map((f) => props[f] ?? '')
  let months = null, before = null
  if (n % 10 === 0) { months = ['2024-08', '2025-08']; before = now.map((v, i) => (i === 2 ? RISK[(n + 2) % 5] : v)) }
  else if (n % 25 === 1) months = ['2026-02']
  else if (n % 15 === 3) { months = ['2024-08', '2025-02']; before = now.map((v, i) => (i === 1 ? 'indicative' : v)) }
  if (!months) return null
  const out = { building_id: props.building_id, months: months.join(',') }
  HISTORY_FIELDS.forEach((f, i) => { out[f] = (before ? [before[i], now[i]] : [now[i]]).join(',') })
  return out
}
function historyTile(z, x, y) {
  const features = []
  for (let n = 0; n < BUILDINGS.length; n++) {
    const b = BUILDINGS[n]
    const [x0, y1] = toTile(b.box[0], b.box[1], z, x, y), [x1, y0] = toTile(b.box[2], b.box[3], z, x, y)
    if (x1 < 0 || y1 < 0 || x0 > 4096 || y0 > 4096) continue
    const h = history(n, b.props)
    if (h) features.push({ rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], props: h })
  }
  return encodeTile({ building_history: features, building_history_months: [{ rings: [[[2040, 2040], [2056, 2040], [2056, 2056], [2040, 2056]]], props: { months: HISTORY_MONTHS.join(',') } }] })
}
function buildingsTile(z, x, y) {
  const features = []
  for (const [n, b] of BUILDINGS.entries()) {
    const [x0, y1] = toTile(b.box[0], b.box[1], z, x, y), [x1, y0] = toTile(b.box[2], b.box[3], z, x, y)
    if (x1 < 0 || y1 < 0 || x0 > 4096 || y0 > 4096) continue
    features.push({ rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], props: Object.fromEntries(Object.entries(contractor ? { ...b.props, contractor: CONTRACTORS[n % 4] } : b.props).filter(([, v]) => v !== null)) })
  }
  return features.length ? encodeTile({ buildings: features }) : null
}

const b64 = (s) => Buffer.from(s).toString('base64url')
function sign() {
  const exp = now + TTL
  const token = `${b64(JSON.stringify({ exp: Math.floor(exp / 1000), fence: '*', ...(namedSrc ? { src: namedSrc } : {}) }))}.${b64(`stub-${log.issued.length}`)}`
  log.issued.push({ token, exp, at: now })
  return { token, exp }
}
const expOf = (token) => { try { return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()).exp * 1000 } catch { return 0 } }
function mapset(m) {
  log.mapsetCalls++
  const { token, exp } = sign()
  const { layerset, fence, ...rest } = m
  return { ...rest, metadata: { center: CENTER }, note: null, icon: null, order: 0, layerset: layerset ?? LAYERSET,
    fence_municipality: fence ?? null, fence_district: null, fence_neighborhood: null, tile_token: token, tile_token_expires: new Date(exp).toISOString() }
}
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'test@example.test', name: 'Tessa Tester' }
/** "Ondergrond": the switch (null: no file, as before the files are there), and whether the user is our own staff */
let ground = null
let staff = false
const ME = { id: USER.id, email: USER.email, given_name: 'Tessa', family_name: 'Tester', job_title: null, phone_number: null, organizations: [{ id: 'o1', name: 'Gemeente Voorbeeld', role: 'reader', account_holder: null }] }
// ---- logging in through the organisation (the API's own description: FunderMapsStudio api/src/lib/sso/): the lookup's
// answer per e-mail domain, any other domain has none; its start address carries the domain. A slow one (1.5 s), one the
// API cannot answer (503) and one whose connection drops, for the checks. A password login of an "only SSO" user gets the
// same answer as a wrong password, so the stub has nothing of its own for it. ----
const SSO_DOMAINS = {
  'sso.test': { label: 'Microsoft', required: false },
  'sso-only.test': { label: 'Microsoft', required: true },
  'traag-sso.test': { label: 'Google', required: false },
}
const MAP_ORIGIN = `http://127.0.0.1:${MAP_PORT}`
/** the API's trusted origins for callbackURL: the map's */
const trusted = (raw) => { try { return new URL(raw).origin === MAP_ORIGIN } catch { return false } }
// "Gebiedscijfers": the made-up areas of the organisation's map, and figures that scale with the area chosen
const AREAS = [
  { code: 'GM0344', name: 'Voorbeeldstad', level: 'municipality' },
  { code: 'WK034401', name: 'Centrum', level: 'district', parent: 'GM0344' },
  { code: 'WK034402', name: 'Oost', level: 'district', parent: 'GM0344' },
  { code: 'BU03440101', name: 'Voorbeeldbuurt', level: 'neighborhood', parent: 'WK034401' },
]
function areaStats(a, own) {
  const k = (own ? 0.1 : 1) * (a.level === 'district' ? 0.4 : a.level === 'neighborhood' ? 0.1 : 1)
  const r = (v) => Math.round(v * k)
  const fam = { concrete: 6000, wood: 4000, shallow: 1800, other: 200 }
  const risk = { wood: [800, 1200, 900, 700, 400], shallow: [300, 500, 500, 300, 200], concrete: [5900, 100, 0, 0, 0], other: [150, 50, 0, 0, 0] }
  const decades = [1900, 1910, 1920, 1930, 1950, 1970, 1990, 2010]
  const C = ['A', 'B', 'C', 'D', 'E']
  return {
    organization: { id: 'o1', name: 'Gemeente Voorbeeld' },
    area: { level: a.level, code: a.code, name: a.name, partial: false },
    portfolio: own,
    model: { version: '2026.3', refreshed_at: '2026-12-20T05:09:36.560113+00:00' },
    coverage: { buildings: r(12000), addresses: r(30500) },
    families: Object.entries(fam).map(([family, n]) => ({ family, buildings: r(n), addresses: r(n * 2.5) })),
    risk_table: C.map((c, i) => ({ class: c, buildings: r(risk.wood[i] + risk.shallow[i]), addresses: r((risk.wood[i] + risk.shallow[i]) * 2) })).reverse(),
    family_risk: Object.entries(risk).flatMap(([family, v]) => v.map((n, i) => ({ family, class: C[i], buildings: r(n) })).filter((x) => x.buildings > 0)),
    decade_risk: decades.flatMap((d, j) => C.map((c, i) => ({ decade: d, class: c, buildings: r(Math.max(0, 300 - j * 35 - i * 40 + (i === 4 && j < 3 ? 120 : 0))) })).filter((x) => x.buildings > 0)),
    decade_family: decades.flatMap((d, j) => [['wood', 500 - j * 60], ['shallow', 300 - j * 30], ['concrete', 100 + j * 150]].map(([family, n]) => ({ decade: d, family, buildings: r(Math.max(0, n)) }))),
    costs: { de_with_cost: r(1500), de_total: r(118_000_000), families: [
      { family: 'wood', buildings: r(4000), de_buildings: r(1100), de_with_cost: r(1050), de_avg: 81000, de_total: r(92_000_000) },
      { family: 'shallow', buildings: r(1800), de_buildings: r(500), de_with_cost: r(450), de_avg: 52000, de_total: r(26_000_000) },
    ] },
    cost_bands: [['wood', [50, 200, 400, 300, 100]], ['shallow', [80, 150, 150, 60, 10]]].flatMap(([family, v]) => v.map((n, band) => ({ family, band, buildings: r(n) }))),
    hotspots: { buildings: r(1600), addresses: r(3900), d: r(1000), e: r(600) },
    research: { vfo_reports: r(42), vfo_buildings: r(39) },
    incidents: r(17),
    ...(statsFeedback ? { feedback: { incident_portal: r(17), archive: r(30), melden: r(12), risk_recalculated: r(9) } } : {}),
  }
}
// ---- the follow-up actions on hotspots: the shape of the API's answers ----
const FOLLOW_PAGE = 3
const FOLLOW_ORGS = [{ id: 'o1', name: 'Gemeente Voorbeeld' }, { id: 'o2', name: 'Adviesbureau Voorbeeld' }]
const pandOf = (n) => `NL.IMBAG.PAND.0344100000${String(n).padStart(6, '0')}`
const FOLLOW_HOTSPOTS = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ building_id: pandOf(n), class: n < 3 ? 'E' : 'D' }))
const followAddress = (id) => ({ street: 'Voorbeeldstraat', building_number: String(Number(id.slice(-6)) + 1), postal_code: '3511AB', city: 'Voorbeeldstad' })
/** every action, oldest first: { org, building_id, kind, by, created_at, events: newest first } */
let followUps = []
let followClock = 0
function resetFollowUps() {
  const by = 'Tessa Tester'
  const event = (status, date, note, created_at) => ({ status, date, note, created_at, by, order: ++followClock })
  followUps = [
    { org: 'o1', building_id: pandOf(0), kind: 'vfo', by, created_at: '2026-09-01T09:00:00.000Z', events: [
      event('completed', '2026-11-20', 'Rapport binnen, herstel geadviseerd binnen 5 jaar.', '2026-11-21T09:00:00.000Z'),
      event('in_progress', '2026-10-12', null, '2026-10-12T09:00:00.000Z'), event('planned', '2026-10-12', 'Bureau gevraagd om een offerte.', '2026-09-01T09:00:00.000Z')] },
    { org: 'o1', building_id: pandOf(0), kind: 'satellite_monitoring', by, created_at: '2026-11-25T09:00:00.000Z', events: [event('planned', '2027-02-01', null, '2026-11-25T09:00:00.000Z')] },
    { org: 'o1', building_id: pandOf(3), kind: 'small_repair', by, created_at: '2026-12-01T09:00:00.000Z', events: [event('in_progress', '2026-12-01', null, '2026-12-01T09:00:00.000Z')] },
    // an organisation of nobody here: must never show
    { org: 'o9', building_id: pandOf(0), kind: 'demolition_rebuild', by: 'Iemand Anders', created_at: '2026-12-02T09:00:00.000Z', events: [event('planned', null, 'geheim', '2026-12-02T09:00:00.000Z')] },
  ]
}
resetFollowUps()
const followOn = (org, id) => followUps.filter((a) => a.org === org && a.building_id === id)
  .map((a, i) => ({ number: i + 1, kind: a.kind, status: a.events[0].status, created_at: a.created_at, by: a.by, events: a.events.map(({ order, ...e }) => e) })).reverse()
const followEntry = (o, id) => ({ organization: o, may_write: follow.write && o.id === 'o1', actions: followOn(o.id, id) })
function followRoute(req, url, body, answer) {
  const p = url.pathname, q = url.searchParams
  const mine = FOLLOW_ORGS.slice(0, follow.organizations)
  const one = /^\/api\/map\/actions\/building\/(NL\.IMBAG\.PAND\.\d{16})(?:\/(\d+)\/status)?$/.exec(p)
  if (one && req.method === 'GET' && !one[2]) return answer(200, mine.map((o) => followEntry(o, one[1])))
  if (one && req.method === 'POST') {
    const org = mine.find((o) => o.id === body?.organization_id)
    if (!org || !follow.write || org.id !== 'o1') return answer(403, { message: 'Forbidden' })
    if (follow.fail) { const status = follow.fail; follow.fail = null; return answer(status, { message: 'Refused' }) }
    const event = { status: body.status, date: body.date ?? null, note: body.note ?? null, created_at: new Date(now).toISOString(), by: 'Tessa Tester', order: ++followClock }
    if (one[2]) {
      const a = followUps.filter((x) => x.org === org.id && x.building_id === one[1])[Number(one[2]) - 1]
      if (!a) return answer(404, { message: 'Not Found' })
      a.events.unshift(event)
    } else followUps.push({ org: org.id, building_id: one[1], kind: body.kind, by: 'Tessa Tester', created_at: event.created_at, events: [event] })
    return answer(201, followEntry(org, one[1]))
  }
  if (q.get('org') !== 'o1') return answer(403, { message: 'Forbidden' })
  const offset = Number(q.get('offset') ?? 0)
  const busy = new Set(followUps.filter((a) => a.org === 'o1' && a.events[0].status !== 'cancelled').map((a) => a.building_id))
  const base = { organization: FOLLOW_ORGS[0], limit: FOLLOW_PAGE, offset }
  if (p === '/api/map/actions/hotspots') {
    const left = FOLLOW_HOTSPOTS.filter((h) => !busy.has(h.building_id))
    return answer(200, { ...base, total: left.length, hotspots: left.slice(offset, offset + FOLLOW_PAGE).map((h) => ({ ...h, address: followAddress(h.building_id) })) })
  }
  if (p === '/api/map/actions') {
    const all = followUps.filter((a) => a.org === 'o1')
    const of = (s) => all.filter((a) => a.events[0].status === s).length
    const shown = all.filter((a) => !q.get('status') || a.events[0].status === q.get('status')).sort((a, b) => b.events[0].order - a.events[0].order)
    return answer(200, { ...base, may_write: follow.write,
      counts: { planned: of('planned'), in_progress: of('in_progress'), completed: of('completed'), cancelled: of('cancelled'), hotspots_with_action: FOLLOW_HOTSPOTS.filter((h) => busy.has(h.building_id)).length },
      actions: shown.slice(offset, offset + FOLLOW_PAGE).map((a) => ({ building_id: a.building_id, address: followAddress(a.building_id),
        ...followOn('o1', a.building_id).find((x) => x.created_at === a.created_at && x.kind === a.kind) })) })
  }
  return answer(404, { message: 'Not Found' })
}
const STYLE = { version: 8, name: 'stub', sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e8e4dc' } }] }

// ---- the stub server ----
const send = (res, status, body, type = 'application/json', extra = {}) => {
  res.writeHead(status, { 'Content-Type': type, ...extra })
  res.end(body === null ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE)
  const p = url.pathname
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*')
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
  res.setHeader('Vary', 'Origin')
  if (req.method === 'OPTIONS') return send(res, 204, null)
  let raw = ''
  for await (const c of req) raw += c
  const body = raw ? (() => { try { return JSON.parse(raw) } catch { return null } })() : null
  const user = /(^|;\s*)stub=1/.test(req.headers.cookie ?? '')
  if (p === '/__now') { now = Number(body.now); return send(res, 200, { now }) }
  if (p === '/__refuse') { refuseAll = !!body.all; return send(res, 200, { refuseAll }) }
  if (p === '/__mapsets') { wide = !!body?.wide; contractor = !!body?.contractor; return send(res, 200, { wide, contractor }) }
  if (p === '/__src') { namedSrc = typeof body?.src === 'string' ? body.src : null; return send(res, 200, { namedSrc }) }
  if (p === '/__stats') { statsPortfolio = body?.portfolio !== false; statsFeedback = body?.feedback !== false; return send(res, 200, { statsPortfolio, statsFeedback }) }
  if (p === '/__actions') { follow = { write: body?.write !== false, fail: body?.fail ?? null, off: !!body?.off, organizations: body?.organizations ?? 1 }; return send(res, 200, follow) }
  if (p === '/__sso') { ssoFail = typeof body?.error === 'string' ? body.error : null; ssoBusy = Number(body?.busy ?? 0); return send(res, 200, { ssoFail, ssoBusy }) }
  if (p === '/__reset') {
    log.mapsetCalls = 0; for (const k of ['issued', 'tiles', 'api', 'ask', 'ssoLookup', 'ssoStart', 'stats', 'actions', 'ground']) log[k].length = 0
    refuseAll = false; namedSrc = null; wide = false; contractor = false; panel = PLAIN; ssoFail = null; ssoBusy = 0; statsPortfolio = true; statsFeedback = true; follow = { write: true, fail: null, off: false, organizations: 1 }; now = Date.now(); ground = null; staff = false; resetFollowUps(); return send(res, 200, {})
  }
  if (p === '/__ground') { ground = body.for ? { for: body.for, release: body.release ?? 'v1' } : null; staff = !!body.staff; return send(res, 200, { ground, staff }) }
  if (p === '/__panel') { panel = { ...PLAIN, ...body }; return send(res, 200, panel) }
  if (p === '/__log') return send(res, 200, log)
  if (p.startsWith('/api/')) {
    log.api.push(`${req.method} ${p}`)
    if (p === '/api/auth/get-session') return send(res, 200, user ? { user: USER, session: { id: 's1' } } : null)
    if (req.method === 'POST' && p === '/api/auth/sign-in/email') {
      if (body?.email === USER.email && body?.password === 'goed-wachtwoord') return send(res, 200, { user: USER, redirect: false }, 'application/json', { 'Set-Cookie': 'stub=1; Path=/; SameSite=Lax' })
      return send(res, 401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' })
    }
    if (req.method === 'POST' && p === '/api/auth/reset-password' && body?.token === 'sso-only') return send(res, 403, { code: 'SSO_REQUIRED', message: 'Your organization signs in with SSO' })
    if (req.method === 'POST' && p === '/api/auth/sso/lookup') {
      log.ssoLookup.push(body)
      if (ssoBusy > 0) { ssoBusy--; return send(res, 429, { message: 'Too many requests. Please try again later.' }, 'application/json', { 'X-Retry-After': '10' }) }
      const domain = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '')?.[1]
      if (!domain) return send(res, 400, { code: 'INVALID_EMAIL', message: 'Invalid email' })
      const back = body?.callbackURL
      if (back !== undefined && !trusted(back)) return send(res, 403, { code: 'INVALID_CALLBACK_URL', message: 'Invalid callbackURL' })
      if (domain === 'storing.test') return send(res, 503, { message: 'Service Unavailable' })
      if (domain === 'weg.test') return req.socket.destroy()
      if (domain === 'traag-sso.test') await new Promise((r) => setTimeout(r, 1500))
      const d = SSO_DOMAINS[domain]
      if (!d) return send(res, 200, { sso: false })
      const start = new URL('/api/auth/sso/start', BASE)
      start.searchParams.set('domain', domain)
      if (back !== undefined) start.searchParams.set('callbackURL', back)
      return send(res, 200, { sso: true, label: d.label, required: d.required, start: start.toString() })
    }
    // the provider's page and the API's callback in one step: back to callbackURL with a session, or to the login page
    // with the error the check asked for
    if (req.method === 'GET' && p === '/api/auth/sso/start') {
      const domain = url.searchParams.get('domain'), back = url.searchParams.get('callbackURL')
      log.ssoStart.push({ domain, organization: url.searchParams.get('organization'), callbackURL: back, loginHint: url.searchParams.get('loginHint') })
      if (!back || !trusted(back)) return send(res, 400, { code: 'INVALID_CALLBACK_URL', message: 'Invalid callbackURL' })
      const fail = ssoFail ?? (domain && SSO_DOMAINS[domain] ? null : 'not_available')
      ssoFail = null
      if (fail) return send(res, 302, null, 'text/plain', { Location: `${new URL(back).origin}/login?sso_error=${encodeURIComponent(fail)}` })
      return send(res, 302, null, 'text/plain', { Location: back, 'Set-Cookie': 'stub=1; Path=/; SameSite=Lax' })
    }
    if (req.method === 'POST' && p === '/api/auth/sign-out') return send(res, 200, { success: true }, 'application/json', { 'Set-Cookie': 'stub=; Path=/; Max-Age=0' })
    if (p === '/api/user/me') return user ? send(res, 200, { ...ME, is_staff: staff }) : send(res, 401, { message: 'Unauthorized' })
    // ---- the building panel: made-up data; what the map's tile holds of a building is the same in its panel (tileOf) ----
    let g = /^\/api\/geocoder\/building-info\/(?:NL\.IMBAG\.PAND\.)?(\d{16})$/i.exec(p)
    if (g && g[1] === ELSEWHERE.id) return send(res, 200, { building_id: `NL.IMBAG.PAND.${ELSEWHERE.id}`, building_lon: ELSEWHERE.lon, building_lat: ELSEWHERE.lat,
      street: 'Verweg', building_number: '1', postal_code: '3011AA', city: 'Anderstad', neighborhood_name: 'Elders', neighborhood_external_id: 'BU05990101',
      district_name: 'Elders', district_external_id: 'WK059901', municipality_name: 'Anderstad', municipality_external_id: 'GM0599', state_name: 'Zuid-Holland', state_external_id: 'PV28' })
    if (g) {
      const b = BUILDINGS.find((x) => x.props.building_id.endsWith(g[1]))
      if (!b) return send(res, 404, { message: 'Not Found' })
      return send(res, 200, { building_id: `NL.IMBAG.PAND.${g[1]}`, building_lon: (b.box[0] + b.box[2]) / 2, building_lat: (b.box[1] + b.box[3]) / 2,
        street: 'Voorbeeldstraat', building_number: '12', postal_code: '3511AB', city: 'Voorbeeldstad',
        neighborhood_name: 'Voorbeeldbuurt', neighborhood_external_id: 'BU03440101', district_name: 'Centrum', district_external_id: 'WK034401',
        municipality_name: 'Voorbeeldstad', municipality_external_id: 'GM0344', state_name: 'Utrecht', state_external_id: 'PV26' })
    }
    if (/^\/api\/(product|report|incident|assessment)\//.test(p) && !user) return send(res, 401, { message: 'Unauthorized' })
    if (panel.outside && /^\/api\/(product|report|incident)\//.test(p)) return send(res, 403, { message: 'Dit pand ligt buiten het gebied van uw organisatie.', code: 'outside_area' })
    // as on the live map, where the tiles and the analysis come from the same table: type, build year, risks and herstel
    const tile = BUILDINGS.find((x) => x.props.building_id.endsWith(/(\d{16})/.exec(p)?.[1] ?? '-'))?.props ?? {}
    const tileOf = Object.fromEntries(['construction_year', 'foundation_type', 'foundation_type_reliability', 'recovery_type', 'drystand_risk', 'dewatering_depth_risk', 'bio_infection_risk', 'unclassified_risk'].filter((k) => k in tile).map((k) => [k, tile[k]]))
    if (/^\/api\/product\/[^/]+\/analysis$/.test(p)) return send(res, 200, {
      building_id: 'x', construction_year: 1908, construction_year_reliability: 'established', recovery_type: 'pile_in_wall', restoration_costs: 54000,
      height: 11.4, velocity: -2.31, ground_water_level: 1.62, ground_level: -0.4, soil: 'ni_hz', surface_area: 86, damage_cause: 'drystand', enforcement_term: 5,
      overall_quality: 'mediocre', inquiry_type: 'foundation_research', foundation_type: 'wood_charger', foundation_type_reliability: 'established',
      drystand: 0.42, drystand_risk_reliability: 'established', drystand_risk: 'd', dewatering_depth: null, dewatering_depth_risk_reliability: 'indicative',
      dewatering_depth_risk: null, bio_infection_risk_reliability: 'indicative', bio_infection_risk: 'b', unclassified_risk: 'c', ...tileOf, ...panel.analysis })
    if (/^\/api\/product\/[^/]+\/statistics$/.test(p)) return send(res, 200, {
      foundation_type_distribution: [{ foundation_type: 'wood', percentage: 41.5 }, { foundation_type: 'concrete', percentage: 52.5 }, { foundation_type: 'no_pile', percentage: 6 }],
      construction_year_distribution: [{ year_from: 1900, count: 120 }, { year_from: 1910, count: 85 }, { year_from: 1920, count: 240 }],
      foundation_risk_distribution: [{ foundation_risk: 'a', percentage: 22 }, { foundation_risk: 'b', percentage: 30 }, { foundation_risk: 'c', percentage: 25 }, { foundation_risk: 'd', percentage: 15 }, { foundation_risk: 'e', percentage: 8 }],
      data_collected_percentage: 12, total_building_restored_count: 14, total_incident_count: [], municipality_incident_count: [{ year: 2024, count: 6 }],
      total_report_count: [{ year: 2021, count: 7 }], municipality_report_count: [] })
    if (/^\/api\/product\/[^/]+\/subsidence\/historic$/.test(p)) return send(res, 200, Array.from({ length: 12 }, (_, i) => ({ velocity: -(i * 0.21), mark_at: new Date(Date.UTC(2023, i * 3, 1)).toISOString() })))
    if (/^\/api\/recovery\/evidence\/\d+\/download$/.test(p)) return send(res, 200, { accessLink: `${BASE}/__evidence.pdf`, originalFilename: 'Factuur.pdf', mimeType: 'application/pdf' })
    if (p === '/__evidence.pdf') return send(res, 200, '%PDF-1.4', 'application/pdf')
    if (/^\/api\/report\/[^/]+$/.test(p)) {
      if (panel.delay) await new Promise((r) => setTimeout(r, panel.delay))
      if (panel.fail) return send(res, 500, { message: 'Internal Server Error' })
      const by = { attribution_contractor_name: 'Voorbeeld Funderingstechniek B.V.', attribution_owner_name: 'Gemeente Voorbeeld', attribution_data_owner_name: null }
      return send(res, 200, {
        incidents: [],
        inquiries: [{ id: 120154, document_name: 'Funderingsonderzoek Voorbeeldstraat 12', type: 'foundation_research', document_date: '2019-06-14', document_file: null, note: null,
          inspection: true, joint_measurement: true, floor_measurement: false, standard_f3o: true, audit_status: 'done', create_date: '2019-07-01T00:00:00Z', ...by }],
        inquiry_samples: [{ id: 1, inquiry_id: 120154, building_id: 'x', address: 'A1', damage_cause_list: ['drystand'], damage_characteristics_list: ['crack'], built_year: `${tile.construction_year ?? 1908}-01-01`,
          foundation_type: tile.foundation_type ?? 'wood_charger', recovery_advised: true, enforcement_term: 'term05', damage_cause: 'drystand', overall_quality: 'mediocre', note: null }],
        recoveries: !tile.recovery_type ? [] : [{ id: 771, document_name: 'Herstel 2021', type: 'permit', document_date: '2021-09-01', document_file: null, note: null, audit_status: 'done', create_date: '2021-10-01T00:00:00Z', ...by }],
        recovery_samples: !tile.recovery_type ? [] : [{ id: 9, recovery_id: 771, building_id: 'x', type: tile.recovery_type, pile_type: 'press', status: 'executed', facade: ['front'], permit: null, permit_date: null, recovery_date: '2021-09-01', contractor_id: 12, note: null }],
        ...panel.report,
      })
    }
    if (/^\/api\/incident\/building\//.test(p)) return send(res, 200, [])
    // ---- "Vraag de kaart": the shape of the API's answer, { reply, actions: [{ name, args }], dropped, usage } ----
    if (req.method === 'POST' && p === '/api/map/ask') {
      if (!user) return send(res, 401, { message: 'Unauthorized' })
      const q = typeof body?.question === 'string' ? body.question.trim() : ''
      if (!q || q.length > 500 || typeof body?.context !== 'object') return send(res, 400, { message: 'Bad Request' })
      log.ask.push({ question: q, context: body.context })
      const answer = (actions, reply = null, dropped = 0) => send(res, 200, { reply, actions, dropped, usage: { prompt_tokens: 812, completion_tokens: 41, cost_usd: null, ms: 230 } })
      const l = q.toLowerCase()
      if (/te veel/.test(l)) return send(res, 429, { message: 'Too Many Requests' })
      if (/storing/.test(l)) return send(res, 503, { message: 'Service Unavailable' })
      if (/houten pal/.test(l)) return answer([{ name: 'set_filter', args: { conditions: [{ field: 'foundation', op: 'in', value: ['wood', 'wood_charger'] }] } }], 'Ik laat alleen de panden op houten palen zien.')
      // a number field split in classes, answered slowly (the busy line shows meanwhile)
      if (/per bouwjaar/.test(l)) { await new Promise((r) => setTimeout(r, 1500)); return answer([{ name: 'count', args: { group_by: 'construction_year' } }]) }
      if (/v[oó]{2}r 1930/.test(l)) return answer([{ name: 'count', args: { conditions: [{ field: 'construction_year', op: 'lt', value: 1930 }] } }])
      if (/per funderingstype/.test(l)) return answer([{ name: 'count', args: { group_by: 'foundation' } }])
      if (/risico droogstand/.test(l)) return answer([{ name: 'set_filter', args: { conditions: [{ field: 'risk_drystand', op: 'gte', value: 'D' }] } }])
      if (/ga naar/.test(l)) return answer([{ name: 'go_to', args: { query: '0344100000000210', select: true } }])
      if (/wis het filter/.test(l)) return answer([{ name: 'clear_filter', args: {} }])
      if (/hoosbui/.test(l)) return answer([{ name: 'set_sim', args: { mode: 'flood', value: 30 } }], 'Ik zet de hoosbui aan.')
      if (/welke kant/.test(l)) return answer([{ name: 'ask_back', args: { question: 'Bedoel je de panden in beeld, of een andere plaats?' } }])
      return answer([], 'Dat kan ik niet op de kaart laten zien.')
    }
    if (/^\/api\/assessment\//.test(p) && panel.assessments) return send(res, 200, panel.assessments)
    if (/^\/api\/assessment\//.test(p)) return send(res, 404, { message: 'Not Found' })
    // ---- "Gebiedscijfers" (made-up figures; the shape of the API's answers) ----
    if (p.startsWith('/api/map/statistics')) {
      if (!user) return send(res, 401, { message: 'Unauthorized' })
      log.stats.push(`${p}${url.search}`)
      if (p === '/api/map/statistics/organizations') return send(res, 200, [{ id: 'o1', name: 'Gemeente Voorbeeld', fenced: true, portfolio: statsPortfolio }])
      if (url.searchParams.get('org') !== 'o1') return send(res, 403, { message: 'Forbidden' })
      if (p === '/api/map/statistics/areas') {
        const parent = url.searchParams.get('parent')
        const of = AREAS.find((a) => a.code === parent)
        if (parent && !of) return send(res, 404, { message: 'Not Found' })
        const level = !parent ? 'municipality' : parent.startsWith('GM') ? 'district' : 'neighborhood'
        return send(res, 200, { level, parent: of ? { code: of.code, name: of.name, level: of.level } : null,
          areas: AREAS.filter((a) => a.level === level && (a.parent ?? null) === (parent ?? null)).map(({ code, name }) => ({ code, name, partial: false })) })
      }
      if (p === '/api/map/statistics') {
        const code = url.searchParams.get('area')
        const a = code === 'fence' ? { code: null, name: 'Gemeente Voorbeeld', level: 'fence' } : AREAS.find((x) => x.code === code)
        if (!a) return send(res, 404, { message: 'Not Found' })
        return send(res, 200, areaStats(a, url.searchParams.get('portfolio') === '1'))
      }
      return send(res, 404, { message: 'Not Found' })
    }
    if (p.startsWith('/api/map/actions')) {
      log.actions.push({ call: `${req.method} ${p}${url.search}`, body })
      if (!user) return send(res, 401, { message: 'Unauthorized' })
      if (follow.off) return send(res, 404, { message: 'Not Found' })
      return followRoute(req, url, body, (status, answer) => send(res, status, answer))
    }
    if (p === '/api/mapset') return user ? send(res, 200, [mapset(MAPSETS.public), mapset(MAPSETS.own), ...(wide ? [mapset(WIDE)] : []), ...(contractor ? [mapset(CONTRACTOR)] : [])]) : send(res, 401, { message: 'Unauthorized' })
    const m = /^\/api\/mapset\/([^/]+)$/.exec(p)
    if (m) {
      const found = [...Object.values(MAPSETS), ...(wide ? [WIDE] : []), ...(contractor ? [CONTRACTOR] : [])].find((x) => x.slug === m[1] || x.id === m[1])
      if (!found || (!found.public && !user)) return send(res, found ? 401 : 404, { message: found ? 'Unauthorized' : 'Not Found' })
      return send(res, 200, mapset(found))
    }
    return send(res, 404, { message: 'Not Found' })
  }
  if (p === '/tiles/style/fundermaps-basemap') return send(res, 200, STYLE)
  let t = /^\/tiles\/t\/([^/]+)\/([a-z0-9_]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(p)
  if (t) {
    const [, token, source, z, x, y] = t
    const ok = !refuseAll && expOf(token) > now
    const tile = !ok ? null : /^buildings/.test(source) ? buildingsTile(+z, +x, +y) : source === 'building_history' ? historyTile(+z, +x, +y) : null
    const status = !ok ? 403 : tile ? 200 : 204
    log.tiles.push({ at: now, status, token, source, zxy: `${z}/${x}/${y}` })
    return tile ? send(res, 200, tile, 'application/x-protobuf') : send(res, status, null)
  }
  t = /^\/tiles\/([a-z0-9_]+)\/(\d+\/\d+\/\d+)$/.exec(p)
  if (t) {
    // open sources (trees, quay walls and bridges, boundaries) give nothing here; data sources are only given with a
    // token, as live
    const open = t[1] === 'trees' || t[1] === 'public_space'
    log.tiles.push({ at: now, status: open ? 204 : 403, token: null, source: t[1], zxy: t[2] })
    return send(res, open ? 204 : 403, null)
  }
  t = /^\/tiles\/([a-z0-9_]+)$/.exec(p)
  if (t) return send(res, 200, { tilejson: '3.0.0', tiles: [`${BASE}/tiles/${t[1]}/{z}/{x}/{y}`], minzoom: 0, maxzoom: 16, vector_layers: [{ id: t[1], fields: {} }] })
  return send(res, 404, 'not found', 'text/plain')
}).listen(STUB_PORT, '127.0.0.1')

// ---- the built map, as the host serves it ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  // the ground files as the live host has them: a plain 404 for what is not there, never the page
  if (p.startsWith('/ground/') && !fs.existsSync(path.join(DIST, 'ground'))) {
    log.ground.push(p)
    const a = !ground ? null : p === '/ground/switch.json' ? { type: 'application/json', body: JSON.stringify(ground) } : groundAnswer(p, ground)
    res.writeHead(a ? 200 : 404, a ? { 'Content-Type': a.type } : {})
    return res.end(a?.body)
  }
  let f = path.join(DIST, p)
  if (!f.startsWith(DIST) || !fs.existsSync(f) || !fs.statSync(f).isFile()) f = path.join(DIST, 'index.html')
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' })
  fs.createReadStream(f).pipe(res)
}).listen(MAP_PORT, '127.0.0.1')
console.log(`map on http://127.0.0.1:${MAP_PORT}, stub on ${BASE}`)
