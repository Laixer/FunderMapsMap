// Logging in through the organisation (SSO) on the login page, against the stand-in: the e-mail address first, the
// organisation's button when its domain has one (beside the password, or instead of it), the link under the form, the
// errors that come back in ?sso_error=, the refusal of a password for an "only SSO" user, a lookup that fails or is slow,
// a phone, and an accessibility pass (axe-core) light and dark. With E2E_SHOTS=<folder> it also saves screenshots there (made-up data only).
//   node e2e/sso.mjs (map + stub running)
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { MAP, browser, done, ok, page, post, stubLog } from './lib.mjs'

const SHOTS = process.env.E2E_SHOTS
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const NONE = 'Voor dit e-mailadres is geen inloggen via de organisatie ingesteld.'
/** every code the API sends back (FunderMapsStudio api.md, section 5), with what the visitor reads */
const ERRORS = {
  not_available: 'Inloggen via je organisatie is niet (meer) beschikbaar. Log in met je wachtwoord of neem contact op met FunderMaps.',
  invalid_request: 'Er ging iets mis bij het starten van het inloggen. Probeer het opnieuw.',
  expired: 'Het inloggen is verlopen. Probeer het opnieuw.',
  cancelled: 'Je hebt het inloggen afgebroken.',
  provider_error: 'Je organisatie weigerde het inloggen. Probeer het opnieuw of neem contact op met je eigen IT-afdeling.',
  provider_unavailable: 'De inlogdienst van je organisatie is nu niet bereikbaar. Probeer het later opnieuw.',
  token_invalid: 'Het inloggen kon niet worden gecontroleerd. Probeer het opnieuw.',
  wrong_tenant: 'Dit account hoort niet bij de organisatie die SSO heeft ingesteld. Log in met het account van je werk.',
  email_missing: 'Je organisatie gaf geen e-mailadres door. Neem contact op met je eigen IT-afdeling.',
  email_unverified: 'Je e-mailadres is niet bevestigd bij je organisatie. Neem contact op met je eigen IT-afdeling.',
  email_domain: 'Dit e-mailadres hoort niet bij je organisatie. Log in met het account van je werk.',
  account_conflict: 'Er bestaat al een FunderMaps-account met dit e-mailadres dat niet via je organisatie kan inloggen. Neem contact op met FunderMaps.',
  not_a_member: 'Je account hoort niet (meer) bij deze organisatie. Neem contact op met FunderMaps.',
  account_blocked: 'Dit account is geblokkeerd. Neem contact op met FunderMaps.',
  server_error: 'Er ging iets mis bij het inloggen via je organisatie. Probeer het later opnieuw.',
}
const b = await browser()
const errors = []
const fresh = async (opts = {}, mode = null) => {
  const p = await page(b, opts)
  if (mode) await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode)
  return p
}
const close = async (p) => { errors.push(...p.errors); await p.context().close() }
/** every fade and unfold finished (two frames first: a Vue transition starts its CSS transition a frame after the change) */
const settle = (p) => p.evaluate(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  await Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})))
})
const form = (p) => p.locator('form')
const ssoButton = (p, label) => p.getByRole('button', { name: `Inloggen via ${label}`, exact: true })
const askLink = (p) => p.getByRole('button', { name: 'Inloggen via je organisatie (SSO)' })
const status = (p) => p.locator('[role="status"]').first().innerText().then((t) => t.trim())
const focused = (p) => p.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute('autocomplete') || document.activeElement?.tagName)
const lookups = async () => (await stubLog()).ssoLookup
async function lookupsAfter(n) {
  for (let i = 0; i < 50; i++) { const l = await lookups(); if (l.length > n) return l; await new Promise((r) => setTimeout(r, 100)) }
  return lookups()
}
const yOf = (loc) => loc.boundingBox().then((x) => x?.y ?? null)

async function audit(p, name) {
  await settle(p)
  if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(AXE)
  const r = await p.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] })
    return res.violations.flatMap((v) => v.nodes.map((n) => ({ id: v.id, target: n.target.join(' '), why: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 200) })))
  })
  ok(r.length === 0, `axe: ${name}: no rule broken`, r)
}

await post('/__reset')

// ---- a domain without its own login: the form as it was ----
let p = await fresh()
await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart`)
const password = p.getByLabel('Wachtwoord')
await password.waitFor({ timeout: 10000 })
await settle(p)
const before = await yOf(password)
await p.getByLabel('E-mailadres').fill('test@example.test')
await p.getByLabel('E-mailadres').press('Tab')
let l = await lookupsAfter(0)
await p.waitForTimeout(400)
ok(l.length === 1 && JSON.stringify(l[0]) === JSON.stringify({ email: 'test@example.test', callbackURL: `${MAP}/map/eigen-kaart` }),
  'leaving the e-mail field asks the API once: the address, and where a login through the organisation comes back to', l)
ok((await p.getByRole('button', { name: /^Inloggen via (?!je organisatie)/ }).count()) === 0 && (await yOf(password)) === before
  && (await p.getByRole('button', { name: 'Inloggen', exact: true }).getAttribute('class')).includes('primary') && (await p.locator('.note, .alert').count()) === 0,
  'no SSO for the domain: the form is unchanged, nothing said')
ok((await focused(p)) === 'current-password', 'the focus went on to the password, as the visitor asked')
await close(p)

// ---- SSO beside the password ----
p = await fresh()
await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart`)
await p.getByLabel('E-mailadres').fill('jan@sso.test')
await p.getByLabel('E-mailadres').press('Tab')
await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
await settle(p)
ok((await ssoButton(p, 'Microsoft').count()) === 1 && (await ssoButton(p, 'Microsoft').getAttribute('class')).includes('primary'), 'SSO for the domain: a primary "Inloggen via Microsoft"')
ok((await yOf(ssoButton(p, 'Microsoft'))) < (await yOf(p.getByLabel('Wachtwoord'))), '…above the password')
ok((await p.getByLabel('Wachtwoord').count()) === 1 && (await p.getByRole('button', { name: 'Inloggen', exact: true }).getAttribute('class')).includes('secondary')
  && (await p.getByRole('button', { name: 'Inloggen met passkey' }).count()) === 1 && (await p.getByRole('link', { name: 'Wachtwoord vergeten?' }).count()) === 1,
  '…the password, "Inloggen" (now secondary), the passkey and "Wachtwoord vergeten?" stay')
ok((await status(p)) === 'Je kunt ook inloggen via Microsoft.', 'a screen reader hears the answer', await status(p))
ok((await focused(p)) === 'current-password', 'the focus is not taken from the password field', await focused(p))
ok((await askLink(p).count()) === 0, 'the link under the form goes once the button is there')
if (SHOTS) await p.screenshot({ path: `${SHOTS}/sso-optional-desktop-dark.png` })
await audit(p, 'SSO beside the password · dark')
await ssoButton(p, 'Microsoft').click()
await p.waitForURL('**/map/eigen-kaart**', { timeout: 20000 }).catch(() => {})
const avatar = p.getByRole('button', { name: 'Account van Tessa Tester' })
await avatar.waitFor({ timeout: 15000 }).catch(() => {})
let s = (await stubLog()).ssoStart
ok(s.length === 1 && s[0].organization === 'org-sso' && s[0].callbackURL === `${MAP}/map/eigen-kaart` && s[0].loginHint === 'jan@sso.test',
  'the button starts the organisation\'s login (a page load), back to the page that was asked for, the address handed on', s)
ok(new URL(p.url()).pathname === '/map/eigen-kaart' && (await avatar.count()) === 1, 'back on the map, logged in', p.url())
await close(p)

// ---- no account enumeration: every address of a domain gets the same page ----
const seen = []
for (const address of ['bestaat@sso.test', 'niemand-onbekend@sso.test']) {
  p = await fresh()
  await p.goto(`${MAP}/login`)
  await p.getByLabel('E-mailadres').fill(address)
  await p.getByLabel('E-mailadres').press('Enter')
  await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
  await settle(p)
  seen.push(await form(p).innerText())
  await close(p)
}
ok(seen[0] === seen[1] && !/account|bestaat|onbekend/i.test(seen[0]), 'two addresses of one domain: the same page, no word about an account', seen)

// ---- only SSO ----
for (const how of ['Enter', 'click on the password']) {
  p = await fresh()
  await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart`)
  await p.getByLabel('E-mailadres').fill('piet@sso-only.test')
  if (how === 'Enter') await p.getByLabel('E-mailadres').press('Enter')
  else await p.getByLabel('Wachtwoord').click()
  await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
  await settle(p)
  ok((await focused(p)) === 'Inloggen via Microsoft', `only SSO (${how}): the focus is on "Inloggen via Microsoft"`, await focused(p))
  if (how !== 'Enter') { await close(p); continue }
  ok((await p.getByLabel('Wachtwoord').count()) === 0 && (await p.getByRole('button', { name: 'Inloggen', exact: true }).count()) === 0
    && (await p.getByRole('button', { name: 'Inloggen met passkey' }).count()) === 0 && (await p.getByRole('link', { name: 'Wachtwoord vergeten?' }).count()) === 0 && (await askLink(p).count()) === 0,
    'only SSO: no password, no passkey, no "Wachtwoord vergeten?"')
  ok((await form(p).innerText()).includes('Je organisatie logt in via een eigen account.'), '…one line says why')
  ok((await status(p)) === 'Je organisatie logt in via Microsoft.', '…and a screen reader hears it', await status(p))
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/sso-required-desktop-dark.png` })
  await audit(p, 'only SSO · dark')
  // another domain: the password is back
  await p.getByLabel('E-mailadres').fill('piet@example.test')
  await p.getByLabel('E-mailadres').press('Tab')
  await p.getByLabel('Wachtwoord').waitFor({ timeout: 5000 }).catch(() => {})
  await settle(p)
  ok((await p.getByLabel('Wachtwoord').count()) === 1 && (await ssoButton(p, 'Microsoft').count()) === 0, 'another domain typed in: the password is back, the button gone')
  // Enter again on an answered "only SSO" address starts it; without ?redirect= back to the map's start
  await p.goto(`${MAP}/login`)
  await p.getByLabel('E-mailadres').fill('piet@sso-only.test')
  await p.getByLabel('E-mailadres').press('Enter')
  await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
  await p.getByLabel('E-mailadres').press('Enter')
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {})
  s = (await stubLog()).ssoStart
  ok(s.at(-1)?.organization === 'org-sso-only' && s.at(-1)?.callbackURL === `${MAP}/` && !new URL(p.url()).pathname.startsWith('/login'), 'Enter on an "only SSO" address starts it, back to the map', s.at(-1))
  await close(p)
}

// ---- the link under the form ----
p = await fresh()
await p.goto(`${MAP}/login`)
await askLink(p).click()
ok((await focused(p)) === 'username webauthn' && (await form(p).innerText()).includes('Vul je e-mailadres in om in te loggen via je organisatie.')
  && (await p.getByRole('button', { name: 'Doorgaan' }).count()) === 1 && (await askLink(p).count()) === 0,
  'the link without an address: the e-mail field gets the focus, with "Doorgaan" in the link\'s place', await focused(p))
await p.getByLabel('E-mailadres').fill('iemand@example.test')
await p.getByRole('button', { name: 'Doorgaan' }).click()
await p.getByText(NONE).waitFor({ timeout: 5000 }).catch(() => {})
await settle(p)
ok((await p.locator('.note').innerText().catch(() => '')) === NONE && (await status(p)) === NONE, 'a domain without SSO: said plainly, and to a screen reader', await status(p))
if (SHOTS) await p.screenshot({ path: `${SHOTS}/sso-none-desktop-dark.png` })
await audit(p, 'the link: no SSO for the domain · dark')
await p.getByLabel('E-mailadres').fill('iemand@sso.test')
await p.getByLabel('E-mailadres').press('Enter')
await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
await settle(p)
ok((await focused(p)) === 'Inloggen via Microsoft' && (await p.locator('.note').count()) === 0, 'another address, Enter: the button, with the focus')
await close(p)
// the link with an address already there asks straight away
p = await fresh()
await p.goto(`${MAP}/login`)
await p.getByLabel('E-mailadres').fill('jan@sso.test')
await askLink(p).click()
await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
ok((await focused(p)) === 'Inloggen via Microsoft', 'the link with an address filled in: the button, with the focus', await focused(p))
await close(p)

// ---- a lookup that fails: the normal form, nothing said ----
for (const domain of ['storing.test', 'weg.test']) {
  p = await fresh()
  await p.goto(`${MAP}/login`)
  const n = (await lookups()).length
  await p.getByLabel('E-mailadres').fill(`a@${domain}`)
  await askLink(p).click()
  await lookupsAfter(n)
  await p.waitForTimeout(600)
  await settle(p)
  ok((await p.locator('.note, .alert').count()) === 0 && (await p.getByRole('button', { name: 'Doorgaan' }).count()) === 0 && (await p.getByLabel('Wachtwoord').count()) === 1
    && (await p.getByRole('button', { name: 'Inloggen', exact: true }).getAttribute('class')).includes('primary') && (await status(p)) === '',
    `a lookup that fails (${domain}): the normal form, no message`)
  // leaving the field again does not ask again (the API allows a few questions per 10 s)
  const m = (await lookups()).length
  await p.getByLabel('E-mailadres').focus()
  await p.getByLabel('E-mailadres').press('Tab')
  await p.waitForTimeout(400)
  ok((await lookups()).length === m, '…and leaving the field again does not ask again')
  await close(p)
}

// ---- a slow lookup (1.5 s): nothing moves while it runs, then the answer unfolds ----
p = await fresh()
await p.goto(`${MAP}/login`)
await p.getByLabel('Wachtwoord').waitFor({ timeout: 10000 })
await p.getByLabel('E-mailadres').fill('a@traag-sso.test')
await settle(p)
// the password field's place, every frame for 2.5 s from leaving the e-mail field
const track = p.evaluate(() => new Promise((done) => {
  const el = document.querySelector('input[type="password"]'), ys = [], t0 = performance.now()
  const step = () => { ys.push(Math.round(el.getBoundingClientRect().y * 10) / 10); if (performance.now() - t0 < 2500) requestAnimationFrame(step); else done(ys) }
  step()
}))
await p.getByLabel('E-mailadres').press('Tab')
await p.waitForTimeout(700)
ok((await p.locator('.spin').count()) === 1, 'while a slow lookup runs: a small spinner in the field')
const ys = await track
const moves = ys.slice(1).map((y, i) => y - ys[i]).filter((d) => d !== 0)
const total = ys.at(-1) - ys[0]
ok(total > 0 && moves.length >= 4 && Math.max(...moves) < total * 0.6 && moves.every((d) => d > 0),
  'nothing moves while it runs; then the fields under it slide down over several frames, no jump', { total, moves })
await close(p)

// ---- the errors that come back ----
for (const [code, message] of [...Object.entries(ERRORS), ['iets-onbekends', ERRORS.server_error]]) {
  p = await fresh()
  await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart&sso_error=${encodeURIComponent(code)}`)
  await p.locator('.alert').waitFor({ timeout: 10000 }).catch(() => {})
  const u = new URL(p.url())
  ok((await p.locator('.alert[role="alert"]').innerText().catch(() => '')) === message && !u.searchParams.has('sso_error') && u.searchParams.get('redirect') === '/map/eigen-kaart',
    `sso_error=${code}: "${message}"; the address loses the code, keeps the way back`, { alert: await p.locator('.alert').innerText().catch(() => ''), url: p.url() })
  await close(p)
}
// a whole round: the organisation refuses, the page comes back with the address and the way back, the second try works
p = await fresh()
await post('/__sso', { error: 'cancelled' })
await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart`)
await p.getByLabel('E-mailadres').fill('jan@sso.test')
await p.getByLabel('E-mailadres').press('Enter')
await ssoButton(p, 'Microsoft').click()
await p.locator('.alert').waitFor({ timeout: 10000 }).catch(() => {})
await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
ok((await p.locator('.alert').innerText().catch(() => '')) === ERRORS.cancelled && (await p.getByLabel('E-mailadres').inputValue()) === 'jan@sso.test'
  && (await ssoButton(p, 'Microsoft').count()) === 1 && (await p.getByRole('link', { name: 'Wachtwoord vergeten?' }).getAttribute('href')) === '/forgot-password?redirect=%2Fmap%2Feigen-kaart',
  'cancelled at the organisation: the message, the address filled in, the button again, the way back kept')
await settle(p)
if (SHOTS) await p.screenshot({ path: `${SHOTS}/sso-error-desktop-dark.png` })
await audit(p, 'an error back from the organisation · dark')
await ssoButton(p, 'Microsoft').click()
await p.waitForURL('**/map/eigen-kaart**', { timeout: 20000 }).catch(() => {})
ok(new URL(p.url()).pathname === '/map/eigen-kaart', 'the second try logs in, on to the page that was asked for', p.url())
await close(p)

// ---- "only SSO" refuses the right password (a wrong one gets the usual answer) ----
p = await fresh()
await p.goto(`${MAP}/login`)
await p.getByLabel('E-mailadres').fill('anna@elders.test')
await p.getByLabel('Wachtwoord').fill('fout')
await p.getByRole('button', { name: 'Inloggen', exact: true }).click()
await p.locator('.alert').waitFor({ timeout: 5000 }).catch(() => {})
ok((await p.locator('.alert').innerText().catch(() => '')) === 'Onjuist e-mailadres of wachtwoord.', 'a wrong password of an "only SSO" user: the usual answer')
await p.getByLabel('Wachtwoord').fill('goed-wachtwoord')
await p.getByRole('button', { name: 'Inloggen', exact: true }).click()
await p.waitForFunction(() => document.querySelector('.alert')?.textContent?.includes('SSO'), null, { timeout: 5000 }).catch(() => {})
ok((await p.locator('.alert').innerText().catch(() => '')) === 'Je organisatie logt in via SSO, met het e-mailadres van je werk. Lukt dat niet, neem dan contact op met FunderMaps.',
  'the right password, a domain the organisation did not list: "your organisation logs in through SSO"', await p.locator('.alert').innerText().catch(() => ''))
await close(p)
// the lookup was refused (too many questions), the password then too: the organisation's button comes after all
p = await fresh()
await post('/__sso', { busy: 1 })
await p.goto(`${MAP}/login`)
await p.getByLabel('E-mailadres').fill('piet@sso-only.test')
await p.getByLabel('Wachtwoord').click()
await p.waitForTimeout(600)
ok((await p.getByLabel('Wachtwoord').count()) === 1 && (await p.locator('.alert, .note').count()) === 0, 'a lookup refused with 429: the normal form, nothing said')
await p.getByLabel('Wachtwoord').fill('goed-wachtwoord')
await p.getByLabel('Wachtwoord').press('Enter')
await ssoButton(p, 'Microsoft').waitFor({ timeout: 5000 }).catch(() => {})
await settle(p)
ok((await p.locator('.alert').innerText().catch(() => '')) === 'Je organisatie logt in via SSO. Gebruik de knop ‘Inloggen via Microsoft’.' && (await p.getByLabel('Wachtwoord').count()) === 0
  && (await focused(p)) === 'Inloggen via Microsoft', '…the refusal brings the organisation\'s button, with the focus, the password gone', { alert: await p.locator('.alert').innerText().catch(() => ''), focus: await focused(p) })
await close(p)
// a reset of an "only SSO" user's password
p = await fresh()
await p.goto(`${MAP}/reset-password?token=sso-only`)
await p.getByLabel('Nieuw wachtwoord').fill('een-nieuw-wachtwoord')
await p.getByLabel('Herhaal wachtwoord').fill('een-nieuw-wachtwoord')
await p.getByRole('button', { name: 'Wachtwoord instellen' }).click()
await p.locator('.alert').waitFor({ timeout: 5000 }).catch(() => {})
ok((await p.locator('.alert').innerText().catch(() => '')).startsWith('Je organisatie logt in via SSO.') && (await p.getByRole('link', { name: 'Naar inloggen' }).getAttribute('href').catch(() => null)) === '/login',
  'a reset of an "only SSO" user\'s password: refused, with the way to the login page', await p.locator('.alert').innerText().catch(() => ''))
await close(p)

// ---- light mode, and a phone (light and dark) ----
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
for (const [device, opts] of [['desktop', {}], ['phone', PHONE]]) for (const mode of device === 'desktop' ? ['light'] : ['light', 'dark']) {
  const shot = async (p, what) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/sso-${what}-${device}-${mode}.png` }) }
  const fits = (p) => p.evaluate(() => [...document.querySelectorAll('.card, .card button, .card input')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }))
  for (const [what, address, label] of [['optional', 'jan@sso.test', 'Microsoft'], ['required', 'piet@sso-only.test', 'Microsoft'], ['another-provider', 'jan@traag-sso.test', 'Google']]) {
    if (what === 'another-provider' && device === 'phone') continue
    p = await fresh(opts, mode)
    await p.goto(`${MAP}/login`)
    await p.getByLabel('E-mailadres').fill(address)
    await p.getByLabel('E-mailadres').press('Enter')
    await ssoButton(p, label).waitFor({ timeout: 5000 }).catch(() => {})
    await settle(p)
    ok((await ssoButton(p, label).isVisible()) && (await fits(p)), `${what} · ${device} · ${mode}: the button shows, everything fits the width`)
    await shot(p, what)
    if (device === 'desktop' || mode === 'dark') await audit(p, `${what} · ${device} · ${mode}`)
    await close(p)
  }
  p = await fresh(opts, mode)
  await p.goto(`${MAP}/login?sso_error=account_conflict`)
  await p.locator('.alert').waitFor({ timeout: 10000 }).catch(() => {})
  await settle(p)
  ok(await fits(p), `an error · ${device} · ${mode}: everything fits the width`)
  await shot(p, 'error')
  if (device === 'desktop') await audit(p, `an error · ${device} · ${mode}`)
  await askLink(p).click()
  await p.getByLabel('E-mailadres').fill('iemand@example.test')
  await p.getByRole('button', { name: 'Doorgaan' }).click()
  await p.getByText(NONE).waitFor({ timeout: 5000 }).catch(() => {})
  await settle(p)
  await shot(p, 'none')
  if (device === 'desktop') await audit(p, `the link: no SSO for the domain · ${device} · ${mode}`)
  await close(p)
}

ok(errors.length === 0, 'no script errors', errors)
await b.close()
done('sso')
