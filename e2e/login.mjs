// Logging in and out against the stand-in's login (a cookie), the 404 page, and what a user gets that a guest does not.
//   node e2e/login.mjs (map + stub running)
import { MAP, accept, browser, done, ok, page, post, stubLog } from './lib.mjs'

const b = await browser()
const p = await page(b)
const text = async (sel) => ((await p.locator(sel).first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
await post('/__reset')

await p.goto(`${MAP}/dit-bestaat-niet`)
await p.waitForTimeout(1500)
ok((await p.title()).startsWith('Pagina niet gevonden'), 'an unknown address shows the not-found page', await p.title())

// a guest looks at the public map first: after logging out they come back to it
await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat`)
await accept(p, 15000)
await p.waitForTimeout(2000)
await p.goto(`${MAP}/login?redirect=%2Fmap%2Feigen-kaart`)
await p.getByLabel('E-mailadres').fill('test@example.test')
await p.getByLabel('Wachtwoord').fill('fout')
await p.getByRole('button', { name: 'Inloggen', exact: true }).click()
await p.waitForTimeout(1000)
ok((await text('.alert')) === 'Onjuist e-mailadres of wachtwoord.', 'a wrong password is refused, in Dutch', await text('.alert'))
ok((await p.getByRole('link', { name: 'Wachtwoord vergeten?' }).getAttribute('href')) === '/forgot-password?redirect=%2Fmap%2Feigen-kaart', '"Wachtwoord vergeten?" keeps the way back')

// no account yet: who to ask, and the maps that need no account
const ACCESS = 'Nog geen account? Vraag toegang aan via je organisatie of mail info@fundermaps.com.'
ok((await text('.help')) === `${ACCESS} Zonder account bekijk je de openbare kaart van Dordrecht, Oudewater, Schiedam of Woerden.`, 'the login page says how to get an account and what is open without one', await text('.help'))
const links = (q) => q.locator('.help a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))
const MAIL = 'mailto:info@fundermaps.com?subject=Toegang%20FunderMaps'
ok((await links(p)).join(' ') === `${MAIL} /map/dordrecht-publiek /map/oudewater-publiek /map/schiedam-publiek /map/woerden-publiek`, '…with the mail address and the public maps as links', await links(p))

// the forgot-password page: the same words before and after a request, whatever address was filled in
{
  const seen = []
  for (const [address, width] of [['test@example.test', 1280], ['niemand@example.test', 390]]) {
    const f = await page(b, { viewport: { width, height: 820 } })
    await f.route('**/api/auth/request-password-reset', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"status":true}',
      headers: { 'Access-Control-Allow-Origin': MAP, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type' } }))
    await f.goto(`${MAP}/forgot-password`)
    const help = async () => (await f.locator('.help').innerText()).replace(/\s+/g, ' ').trim()
    await f.getByLabel('E-mailadres').fill(address)
    const before = await help()
    await f.getByRole('button', { name: 'Stuur resetlink' }).click()
    await f.locator('.ok').waitFor({ timeout: 5000 }).catch(() => {})
    ok(before === `Geen mail binnen een paar minuten? Kijk in de spamfolder. Is dit adres niet bij ons bekend, dan sturen we geen mail. ${ACCESS}` && (await help()) === before,
      `forgot password at ${width} px: what to do without a mail, before and after the request`, [before, await help()])
    ok(await f.evaluate(() => [document.documentElement, document.querySelector('.auth')].every((e) => e.scrollWidth <= e.clientWidth)), `…and nothing runs off the side at ${width} px`)
    await f.getByRole('link', { name: 'Terug naar inloggen' }).focus()
    await f.keyboard.press('Tab')
    ok((await f.evaluate(() => document.activeElement?.getAttribute('href'))) === MAIL, '…and the mail address is the next stop with Tab')
    seen.push((await f.locator('form').innerText()).trim())
    ok(f.errors.length === 0, '…no script errors', f.errors)
    await f.context().close()
  }
  ok(seen[0].includes('Als er een account bestaat') && seen[0] === seen[1], 'the confirmation is the same for every address', seen)
}

await p.getByLabel('Wachtwoord').fill('goed-wachtwoord')
await p.getByRole('button', { name: 'Inloggen', exact: true }).click()
await p.waitForURL('**/map/eigen-kaart**', { timeout: 20000 }).catch(() => {})
ok(new URL(p.url()).pathname === '/map/eigen-kaart', 'logged in: on to the page that was asked for, the organisation\'s own map', p.url())
await accept(p, 3000)
const avatar = p.getByRole('button', { name: 'Account van Tessa Tester' })
await avatar.waitFor({ timeout: 15000 }).catch(() => {})
ok((await avatar.count()) === 1 && (await avatar.innerText()).trim() === 'TT', 'the map knows who is logged in')
ok((await p.getByRole('button', { name: 'Inloggen' }).count()) === 0 && (await p.locator('.picker').count()) === 1, 'no "Inloggen"; the user can switch between their mapsets')
ok((await stubLog()).api.includes('GET /api/mapset'), 'the user\'s own mapsets were asked for')
await avatar.click()
ok((await text('.menu')).includes('Tessa Tester') && (await text('.menu')).includes('Gemeente Voorbeeld') && (await p.getByRole('menuitem', { name: 'Uitloggen' }).count()) === 1,
  'the menu shows the name, the organisation and "Uitloggen"', await text('.menu'))

await p.getByRole('menuitem', { name: 'Uitloggen' }).click()
await p.waitForTimeout(4000)
ok(new URL(p.url()).pathname === '/map/voorbeeld-publiek' && (await p.getByRole('button', { name: 'Inloggen' }).count()) === 1 && (await p.locator('.avatar').count()) === 0, 'logged out: a guest again, on the public map looked at last', { url: p.url() })
ok((await stubLog()).api.includes('POST /api/auth/sign-out'), '…and the sign-out reached the API')
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('login')
