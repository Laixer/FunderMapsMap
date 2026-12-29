// The keyboard, a screen reader and a finger: the first Tab goes into the layer panel (the map and its own controls come
// after it), MapLibre's controls have Dutch names, and under a finger every target is 44 px at least, measured where a
// tap lands (a small button may reach past its look).   node e2e/keys.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post, started } from './lib.mjs'

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const b = await browser()
await post('/__reset')

// The targets under a finger that are smaller than 44 by 44 px where a tap lands: from the middle of each, 21 px
// left, right, up and down must still hit it (or what it holds). A target is first scrolled into view in its list.
const small = (p, selectors) => p.evaluate(async (selectors) => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
  const out = [], seen = []
  for (const sel of selectors) {
    const els = [...document.querySelectorAll(sel)].filter((el) => el.getBoundingClientRect().width && !el.closest('[inert]'))
    if (!els.length) { out.push({ sel, missing: true }); continue }
    for (const el of els) {
      el.scrollIntoView({ block: 'center' })
      await frame()
      const r = el.getBoundingClientRect()
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const hits = (x, y) => {
        const t = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1))
        return !!t && el.contains(t)
      }
      seen.push(sel)
      const miss = [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]].filter(([dx, dy]) => !hits(cx + dx, cy + dy))
      if (miss.length) out.push({ sel, name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30), size: [Math.round(r.width), Math.round(r.height)], miss })
    }
  }
  return { out, seen: seen.length }
}, selectors)

// a computer, a guest: the first Tab, the order, the names
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(1500)
  await p.evaluate(() => { document.activeElement?.blur(); window.focus() })
  const order = []
  for (let i = 0; i < 6; i++) {
    await p.keyboard.press('Tab')
    order.push(await p.evaluate(() => {
      const a = document.activeElement
      return { page: !a || a === document.body || a === document.documentElement, panel: !!a?.closest('aside.panel'), search: !!a?.matches('.search input'), map: !!a?.closest('.maplibregl-map'), name: a?.getAttribute('aria-label') ?? a?.textContent?.trim().slice(0, 20) ?? '' }
    }))
  }
  // a headless browser whose window has no focus yet spends the first Tab on the page itself: count from the first element
  const reached = order.filter((o) => !o.page)
  ok(reached[0]?.panel, 'the first Tab lands in the layer panel', order)
  const search = order.findIndex((o) => o.search), map = order.findIndex((o) => o.map)
  ok(search >= 0 && (map < 0 || search < map), '…and reaches the search before anything of the map', order)
  const names = await p.evaluate(() => Object.fromEntries([
    ['zoomIn', '.maplibregl-ctrl-zoom-in'], ['zoomOut', '.maplibregl-ctrl-zoom-out'], ['compass', '.maplibregl-ctrl-compass'],
    ['locate', '.maplibregl-ctrl-geolocate'], ['credits', '.maplibregl-ctrl-attrib-button'],
  ].map(([k, s]) => [k, document.querySelector(s)?.getAttribute('aria-label') ?? null])))
  ok(names.zoomIn === 'Inzoomen' && names.zoomOut === 'Uitzoomen' && names.compass === 'Noorden boven' && names.locate === 'Mijn locatie' && names.credits === 'Bronvermelding tonen',
    'the map\'s own controls have Dutch names', names)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// the cards over the whole map keep the keyboard inside: the disclaimer until "Akkoord", the keys until Esc
{
  const p = await page(b)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await p.getByRole('button', { name: 'Akkoord' }).waitFor({ timeout: 20000 }).catch(() => {})
  await started(p)
  await p.waitForTimeout(600)
  /** where the focus is on opening and after each of six Tabs: in the card, or out of the page (the browser's own bar) */
  const walk = async (name) => {
    const at = () => p.evaluate((name) => { const a = document.activeElement, card = a?.closest('dialog[open], [aria-modal="true"]'); return card ? card.textContent.includes(name) : a === document.body ? 'page' : a?.getAttribute('aria-label') ?? a?.tagName }, name)
    const seen = [await at()]
    for (let i = 0; i < 6; i++) { await p.keyboard.press('Tab'); seen.push(await at()) }
    return seen
  }
  const consent = await walk('Disclaimer')
  ok(consent[0] === true && consent.every((x) => x === true || x === 'page'), 'the disclaimer: the keyboard starts in it and stays in it', consent)
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  ok((await p.getByRole('button', { name: 'Akkoord' }).count()) === 1, '…and Esc does not close it')
  await accept(p)
  await p.locator('aside.panel .brand .icon').first().focus()
  await p.keyboard.press('?')
  await p.getByRole('dialog', { name: 'Sneltoetsen' }).waitFor({ timeout: 5000 }).catch(() => {})
  await p.waitForTimeout(300)
  const keys = await walk('Sneltoetsen')
  ok(keys[0] === true && keys.every((x) => x === true || x === 'page'), 'the card with the keys ("?"): the same', keys)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(500)
  ok((await p.getByRole('dialog').count()) === 0 && (await p.evaluate(() => !!document.activeElement?.matches('aside.panel .brand .icon'))), '…Esc closes it, and the focus is back where it was')
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone, a guest: the panel open, then a building chosen (the login card)
{
  const p = await page(b, PHONE)
  await p.goto(`${MAP}/map/voorbeeld-publiek?view=flat&debug`)
  await accept(p, 15000)
  await started(p)
  await p.waitForTimeout(2000)
  ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the phone has a coarse pointer (a finger)')
  await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(600)
  await p.locator('aside.panel .settings .unfold').click()
  await p.waitForTimeout(600)
  const r = await small(p, [
    '.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-zoom-out', '.maplibregl-ctrl-compass', '.maplibregl-ctrl-geolocate', '.maplibregl-ctrl-attrib-button',
    'aside.panel .login', 'aside.panel .brand .icon', '.search input', 'aside.panel .layer', 'aside.panel label.also',
    'aside.panel .legend-card .area', 'aside.panel .legend-card button.row', 'aside.panel .settings .unfold', 'aside.panel label.switch',
  ])
  ok(r.out.length === 0 && r.seen >= 20, `a phone, a guest: every target in the panel and the map's controls is 44 px under a finger (${r.seen} measured)`, r.out)
  await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.waitForTimeout(600)
  const c = await p.evaluate(() => { const m = window.__ctl.map, h = m.getContainer().clientHeight; return { x: m.getContainer().clientWidth / 2, y: h / 2 } })
  // the middle of the grid's middle building
  const pt = await p.evaluate(() => {
    const m = window.__ctl.map
    const f = m.querySourceFeatures('fm', { sourceLayer: 'buildings' }).find((x) => String(x.properties.building_id).endsWith('0344100000000210'))
    const ring = f.geometry.coordinates[0], xs = ring.map((q) => q[0]), ys = ring.map((q) => q[1])
    return m.project([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2])
  })
  await p.touchscreen.tap(pt.x ?? c.x, pt.y ?? c.y)
  await p.locator('.login-card').waitFor({ timeout: 8000 }).catch(() => {})
  await p.waitForTimeout(500)
  const card = await small(p, ['.login-card .btn', '.login-card .close'])
  ok(card.out.length === 0 && card.seen === 2, 'the login card\'s "Inloggen" and its close button: 44 px', card.out)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone, a user: the account button, the chat's button, and in the chat the filter's chip ×, "Wis filter" and send
{
  const p = await page(b, PHONE)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await started(p)
  await p.waitForTimeout(2000)
  const head = await small(p, ['aside.panel .avatar', '.ask-ctrl-btn'])
  ok(head.out.length === 0 && head.seen === 2, 'a phone, a user: the account button and the chat\'s button are 44 px', head.out)
  await p.getByRole('button', { name: 'Vraag de kaart' }).first().click()
  await p.locator('#ask-input').fill('Laat alleen houten palen zien')
  await p.locator('#ask-input').press('Enter')
  await p.locator('#ask-card .chip').first().waitFor({ timeout: 15000 }).catch(() => {})
  await p.locator('#ask-input').fill('Hoeveel?')
  await p.waitForTimeout(400)
  const chat = await small(p, ['#ask-card .chip button', '#ask-card .clear', '#ask-card .send'])
  ok(chat.out.length === 0 && chat.seen === 3, '…in the chat: the chip\'s ×, "Wis filter" and send are 44 px', chat.out)
  ok(p.errors.length === 0, 'no script errors', p.errors)
  await p.context().close()
}

// a phone, a user: the follow-up actions, in "Gebiedscijfers" and in the building panel, with their form open
{
  const p = await page(b, PHONE)
  await login(p, '/map/eigen-kaart?view=flat&debug')
  await accept(p, 3000)
  await started(p)
  await p.getByRole('button', { name: 'Paneel in- of uitklappen' }).click()
  await p.getByRole('button', { name: /^Gebiedscijfers Funderingen/ }).click()
  const s = p.locator('section.follow')
  await s.locator('.rows li').first().waitFor({ timeout: 15000 }).catch(() => {})
  await s.getByRole('button', { name: /^Status wijzigen/ }).first().click()
  await p.waitForTimeout(400)
  const area = await small(p, ['section.follow .tabs button', 'section.follow .bar .select', 'section.follow .place', 'section.follow .do .text', 'section.follow form .select', 'section.follow form .input', 'section.follow form .btn'])
  ok(area.out.length === 0 && area.seen >= 14, `the actions in Gebiedscijfers on a phone: 44 px (${area.seen} measured)`, area.out)
  ok(await p.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth }), '…and nothing runs off the side')
  await p.context().close()
  const q = await page(b, PHONE)
  await login(q, '/map/eigen-kaart/building/0344100000000000/actions?view=flat&debug')
  await accept(q, 3000)
  await q.locator('.follow .list > li').first().waitFor({ timeout: 30000 }).catch(() => {})
  await q.getByRole('button', { name: 'Actie vastleggen' }).click()
  await q.waitForTimeout(400)
  const panel = await small(q, ['.follow .text', '.follow form .select', '.follow form .input', '.follow form .btn'])
  ok(panel.out.length === 0 && panel.seen >= 7, `…and in the building panel (${panel.seen} measured)`, panel.out)
  ok(p.errors.length === 0 && q.errors.length === 0, 'no script errors', [...p.errors, ...q.errors])
  await q.context().close()
}
await b.close()
done('keys')
