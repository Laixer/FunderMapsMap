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
