// What every check in e2e/ shares: the browser, the stub's control calls, a pass/fail tally.
// The browser: Playwright's own headless Chromium (playwright-core), or the machine's Chrome with E2E_CHANNEL=chrome
// (GitHub's runners have it). Software WebGL (SwiftShader): MapLibre draws without a GPU.
import { chromium } from 'playwright-core'

export const MAP = process.env.E2E_MAP ?? 'http://127.0.0.1:4981'
export const STUB = process.env.E2E_STUB ?? 'http://127.0.0.1:4997'

export async function browser() {
  return chromium.launch({
    headless: true,
    channel: process.env.E2E_CHANNEL || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
}

/** a page that can reach only the map and the stub: anything else (PDOK, the base map's hosts) is refused */
export async function page(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 820 }, ...opts })
  const p = await ctx.newPage()
  p.errors = []
  p.on('pageerror', (e) => p.errors.push(String(e).slice(0, 200)))
  await p.route('**/*', (r) => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()))
  return p
}

export const post = (path, body) => fetch(STUB + path, { method: 'POST', body: JSON.stringify(body ?? {}) }).then((r) => r.json())
export const stubLog = () => fetch(STUB + '/__log').then((r) => r.json())

let pass = 0, fail = 0
export function ok(cond, what, detail) {
  if (cond) pass++; else fail++
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${!cond && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`)
}
export function done(name) {
  console.log(`${name}: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}

/** the map's own handle (the app sets it with ?debug) is there and the map has loaded */
export const started = (p) => p.waitForFunction(() => window.__ctl?.started === true, null, { timeout: 30000 })
/** click "Akkoord" on a mapset's disclaimer when it shows */
export async function accept(p, wait = 8000) {
  const a = p.getByRole('button', { name: 'Akkoord' })
  await a.first().waitFor({ timeout: wait }).catch(() => {})
  if (await a.count()) await a.first().click()
}

/** log in on the map's own login page as the stand-in's user, on to `to` */
export async function login(p, to = '/') {
  await p.goto(`${MAP}/login?redirect=${encodeURIComponent(to)}`)
  await p.getByLabel('E-mailadres').fill('test@example.test')
  await p.getByLabel('Wachtwoord').fill('goed-wachtwoord')
  await p.getByRole('button', { name: 'Inloggen', exact: true }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {})
}
