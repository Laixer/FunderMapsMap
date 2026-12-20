// The building panel: a guest gets the login card, a user everything the API gives (made-up answers from the stand-in).
//   node e2e/panel.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, stubLog } from './lib.mjs'

const PAND = '0344100000000210'
const LINK = `/map/eigen-kaart/building/${PAND}`
const b = await browser()
await post('/__reset')

// a guest with a building link on the public map: the map and the login card, no panel, and no call that needs a login
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek/building/${PAND}?view=flat`)
  await accept(p, 15000)
  await p.waitForTimeout(4000)
  ok((await p.locator('aside.info, aside.bp').count()) === 0 && (await p.locator('.login-card').count()) === 1 && (await p.locator('canvas').count()) > 0,
    'a guest opening a building link gets the map and the card that says logging in shows the data, no building panel')
  ok(!(await stubLog()).api.some((c) => /\/api\/(product|report|incident)\//.test(c)), '…and no call that needs a login', (await stubLog()).api)
  await p.context().close()
}

const p = await page(b)
const text = async (sel) => ((await p.locator(sel).first().innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
await login(p, `${LINK}?view=flat`)
await accept(p, 3000)
const shown = await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 }).then(() => true, () => false)
ok(shown, 'a user gets the building panel from a building link')
const head = await text('aside.bp > header')
ok(head.includes('Voorbeeldstraat 12') && head.includes('3511 AB Voorbeeldstad') && head.includes(PAND), 'the header: address, postcode and town, pand number', head)
ok((await p.title()) === 'Voorbeeldstraat 12 — FunderMaps', 'the tab title is the address', await p.title())
const main = await text('aside.bp')
ok(main.includes('Houten paal met betonoplanger') && main.includes('1908'), 'the key facts: foundation type and building year, in words', main.slice(0, 400))
ok(main.includes('-2,31') && /mm\/jaar/.test(main), 'subsidence with its unit, the Dutch way', main.slice(0, 600))
const api = (await stubLog()).api
ok(api.some((c) => c.includes(`/product/NL.IMBAG.PAND.${PAND}/analysis`)) && api.some((c) => c.includes(`/report/NL.IMBAG.PAND.${PAND}`)), 'the panel asked the API for the analysis and the reports', api.filter((c) => /product|report/.test(c)))
ok(p.errors.length === 0, 'no script errors', p.errors)
await b.close()
done('panel')
