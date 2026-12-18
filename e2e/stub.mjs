// The stand-in for everything the map talks to, for the checks in e2e/: no live service is ever asked.
//   node e2e/stub.mjs <dist dir> <map port> <stub port>
// Map:  http://127.0.0.1:<map port>  the built app, any unknown path gets index.html (as the host does)
// Stub: http://127.0.0.1:<stub port>/api/…    the API (a made-up public mapset, a login in a cookie, a made-up user)
//       http://127.0.0.1:<stub port>/tiles/…  the tile server: a plain base map, TileJSON, and made-up buildings as vector
//                                             tiles at /tiles/t/<token>/<source>/z/x/y. A token ends two hours after the
//                                             stub's clock; an ended one is refused (403), like the real tile proxy.
// Control (for the checks): POST /__now {now} sets the stub's clock (ms); POST /__refuse {all} refuses every token;
//                           GET /__log; POST /__reset.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { encodeTile, toTile } from './mvt.mjs'

const [DIST, MAP_PORT, STUB_PORT] = [path.resolve(process.argv[2] ?? "dist"), Number(process.argv[3] ?? 4981), Number(process.argv[4] ?? 4997)]
const BASE = `http://127.0.0.1:${STUB_PORT}`
const TTL = 2 * 3600_000
let now = Date.now()
let refuseAll = false
const log = { mapsetCalls: 0, issued: [], tiles: [], api: [] }

// ---- made-up data ----
const CENTER = [5.1214, 52.0907]
const CONSENT = 'Dit is een voorbeeldkaart met verzonnen gegevens. Er kunnen geen rechten aan worden ontleend.'
const LAYERSET = [
  { id: 'foundation-recovery', name: 'Hersteld', order: 1, fields: [{ name: 'Volledig herstel', color: '5cbe55' }, { name: 'Partieel herstel', color: '47baa5' }, { name: 'Paalkopverlaging', color: '8c4bb6' }, { name: 'Grondverbetering', color: 'c67e70' }, { name: 'Onbekend', color: '5B4AB7' }] },
  { id: 'foundation-type-established', name: 'Funderingstype', order: 2, fields: [] },
]
const MAPSETS = {
  public: { id: 'voorbeeld-1', name: 'Voorbeeld publiek', slug: 'voorbeeld-publiek', public: true, consent: CONSENT },
  own: { id: 'eigen-1', name: 'Gemeente Voorbeeld', slug: 'eigen-kaart', public: false, consent: null },
}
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
function buildingsTile(z, x, y) {
  const features = []
  for (const b of BUILDINGS) {
    const [x0, y1] = toTile(b.box[0], b.box[1], z, x, y), [x1, y0] = toTile(b.box[2], b.box[3], z, x, y)
    if (x1 < 0 || y1 < 0 || x0 > 4096 || y0 > 4096) continue
    features.push({ rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], props: Object.fromEntries(Object.entries(b.props).filter(([, v]) => v !== null)) })
  }
  return features.length ? encodeTile({ buildings: features }) : null
}

const b64 = (s) => Buffer.from(s).toString('base64url')
function sign() {
  const exp = now + TTL
  const token = `${b64(JSON.stringify({ exp: Math.floor(exp / 1000), fence: '*' }))}.${b64(`stub-${log.issued.length}`)}`
  log.issued.push({ token, exp, at: now })
  return { token, exp }
}
const expOf = (token) => { try { return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()).exp * 1000 } catch { return 0 } }
function mapset(m) {
  log.mapsetCalls++
  const { token, exp } = sign()
  return { ...m, metadata: { center: CENTER }, note: null, icon: null, order: 0, layerset: LAYERSET,
    fence_municipality: null, fence_district: null, fence_neighborhood: null, tile_token: token, tile_token_expires: new Date(exp).toISOString() }
}
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'test@example.test', name: 'Tessa Tester' }
const ME = { id: USER.id, email: USER.email, given_name: 'Tessa', family_name: 'Tester', job_title: null, phone_number: null, organizations: [{ id: 'o1', name: 'Gemeente Voorbeeld', role: 'reader', account_holder: null }] }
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
  if (p === '/__reset') { log.mapsetCalls = 0; log.issued.length = 0; log.tiles.length = 0; log.api.length = 0; refuseAll = false; now = Date.now(); return send(res, 200, {}) }
  if (p === '/__log') return send(res, 200, log)
  if (p.startsWith('/api/')) {
    log.api.push(`${req.method} ${p}`)
    if (p === '/api/auth/get-session') return send(res, 200, user ? { user: USER, session: { id: 's1' } } : null)
    if (req.method === 'POST' && p === '/api/auth/sign-in/email') {
      if (body?.email === USER.email && body?.password === 'goed-wachtwoord') return send(res, 200, { user: USER, redirect: false }, 'application/json', { 'Set-Cookie': 'stub=1; Path=/; SameSite=Lax' })
      return send(res, 401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' })
    }
    if (req.method === 'POST' && p === '/api/auth/sign-out') return send(res, 200, { success: true }, 'application/json', { 'Set-Cookie': 'stub=; Path=/; Max-Age=0' })
    if (p === '/api/user/me') return user ? send(res, 200, ME) : send(res, 401, { message: 'Unauthorized' })
    if (p === '/api/mapset') return user ? send(res, 200, [mapset(MAPSETS.public), mapset(MAPSETS.own)]) : send(res, 401, { message: 'Unauthorized' })
    const m = /^\/api\/mapset\/([^/]+)$/.exec(p)
    if (m) {
      const found = Object.values(MAPSETS).find((x) => x.slug === m[1] || x.id === m[1])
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
    const tile = ok && /^buildings/.test(source) ? buildingsTile(+z, +x, +y) : null
    const status = !ok ? 403 : tile ? 200 : 204
    log.tiles.push({ at: now, status, token, source, zxy: `${z}/${x}/${y}` })
    return tile ? send(res, 200, tile, 'application/x-protobuf') : send(res, status, null)
  }
  t = /^\/tiles\/([a-z0-9_]+)\/(\d+\/\d+\/\d+)$/.exec(p)
  if (t) {
    // open sources (trees, boundaries) give nothing here; data sources are only given with a token, as live
    const open = t[1] === 'trees'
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
  let f = path.join(DIST, p)
  if (!f.startsWith(DIST) || !fs.existsSync(f) || !fs.statSync(f).isFile()) f = path.join(DIST, 'index.html')
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' })
  fs.createReadStream(f).pipe(res)
}).listen(MAP_PORT, '127.0.0.1')
console.log(`map on http://127.0.0.1:${MAP_PORT}, stub on ${BASE}`)
