// The statistics dialog of the building panel: six charts drawn by our own code (src/panel/StatChart.vue, was
// Chart.js), with the stand-in's made-up numbers. First the arithmetic behind the axes and the pies, then the dialog
// in a browser: the marks, the tooltips, the legend switches, the dark look.
//   node e2e/stats.mjs (map + stub running)
import { MAP, accept, browser, done, login, ok, page, post } from './lib.mjs'
import { labelEvery, niceTicks, pieSlices, trendLine } from '../src/panel/charts.ts'

// the axes count as Chart.js's did: at most 11 ticks, 1-2-5 steps, from a step below to a step above
ok(JSON.stringify(niceTicks(0, 240, { integer: true, zero: true })) === '[0,50,100,150,200,250]', 'counts 0-240: 0 to 250 by 50', niceTicks(0, 240, { integer: true, zero: true }))
ok(JSON.stringify(niceTicks(-2.31, 0)) === '[-2.5,-2,-1.5,-1,-0.5,0]', 'subsidence 0 to -2.31 mm: by 0.5 to -2.5', niceTicks(-2.31, 0))
ok(JSON.stringify(niceTicks(6, 6, { integer: true, zero: true })) === '[0,1,2,3,4,5,6]', 'one count of 6: whole steps from 0', niceTicks(6, 6, { integer: true, zero: true }))
const t0 = Date.UTC(2023, 0, 1), t1 = Date.UTC(2025, 9, 1), time = niceTicks(t0, t1, { maxTicks: 6 })
ok(time.length <= 6 && time[0] <= t0 && time[time.length - 1] >= t1, 'a time axis: at most 6 ticks around the measurements', time.map((t) => new Date(t).toISOString().slice(0, 10)))
ok(niceTicks(5, 5).length >= 2 && niceTicks(5, 5)[0] < 5, 'one value: an axis around it, not a line')
ok(niceTicks(0, 0.3, { integer: true, zero: true }).every(Number.isInteger), 'counts never get half steps')
const line = trendLine([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])
ok(JSON.stringify(line) === '[{"x":0,"y":1},{"x":2,"y":5}]', 'the trend through points on a line is that line, end to end', line)
const halves = pieSlices([50, 50], 100, 100, 50)
ok(halves.length === 2 && Math.abs(halves[0].mid) < 1e-9 && Math.abs(halves[1].mid - Math.PI) < 1e-9, 'two halves: clockwise from the top, right half first', halves.map((h) => h.mid))
ok(/a 50 50 0 1 1/.test(pieSlices([7], 100, 100, 50)[0].path), 'one slice that is everything is a whole circle')
ok(pieSlices([0, 3], 0, 0, 10)[0].path === '' && pieSlices([0, 3], 0, 0, 10)[1].share === 1, 'a zero slice is not drawn')
ok(labelEvery(10, 14.4) === 2 && labelEvery(40, 14.4) === 1, 'crowded labels: every second one when they would touch')

// the dialog in a browser, as a user (the panel is for logged-in users only)
const PAND = '0344100000000210'
const b = await browser()
await post('/__reset')
for (const mode of ['light', 'dark']) {
  const p = await page(b)
  await p.addInitScript((m) => localStorage.setItem('fm-mode', m), mode)
  const loaded = []
  p.on('request', (r) => loaded.push(new URL(r.url()).pathname))
  await login(p, `/map/eigen-kaart/building/${PAND}?view=flat`)
  await accept(p, 3000)
  await p.locator('aside.bp > header').first().waitFor({ timeout: 30000 })
  await p.getByRole('button', { name: /Bekijk statistieken/ }).click()
  const dlg = p.locator('dialog[aria-labelledby="stats-title"]')
  await dlg.locator('svg[data-chart]').first().waitFor({ timeout: 10000 })
  await p.waitForTimeout(300)
  const chart = (id) => dlg.locator(`svg[data-chart="${id}"]`)
  if (mode === 'light') {
    ok((await dlg.locator('svg[data-chart]').count()) === 6 && (await dlg.locator('canvas').count()) === 0, 'six charts, as SVG')
    ok(!loaded.some((x) => /\/chart[-.]/.test(x)), 'no chart library is loaded', loaded.filter((x) => /chart/.test(x)))
    ok((await chart('subsidence').locator('circle[r="2"]').count()) === 12 && (await chart('subsidence').locator('line[stroke-width="2"]').count()) === 1, 'subsidence: the 12 measurements and their trend line')
    const sub = await chart('subsidence').locator('text').allTextContents()
    ok(sub.includes('-2,5') && sub.includes('0') && sub.includes('mm') && sub.filter((x) => /\d{4}$/.test(x)).length <= 6, 'subsidence axes: mm by 0,5, months along the bottom', sub)
    ok((await chart('types').locator('path').count()) === 3 && (await chart('risk').locator('path').count()) === 5, 'the two pies: 3 foundation families, 5 risk classes')
    ok((await chart('decades').locator('rect').count()) === 3 && (await chart('incidents').locator('rect').count()) === 1 && (await chart('reports').locator('rect').count()) === 1, 'the bars: 3 decades, 1 year of incidents, 1 of rapportages')
    const decadeText = await chart('decades').locator('text').allTextContents()
    ok(['0', '250', '1900-1909', '1920-1929'].every((x) => decadeText.includes(x)), 'decades: counts up the side, decades along the bottom', decadeText)

    // tooltips
    const tipText = async () => ((await dlg.locator('.tip').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
    await chart('decades').locator('rect').first().hover()
    ok((await tipText()) === '1900-1909 Panden: 120', 'hover on a bar: its decade and count', await tipText())
    await chart('types').locator('path').first().hover({ position: { x: 60, y: 120 } })
    ok((await tipText()).endsWith('Betonnen of stalen palen: 52,5%'), 'hover on a slice: its family and share', await tipText())
    await chart('subsidence').locator('circle.hit').nth(4).hover()
    ok(/^\d{1,2}-\d{1,2}-2024: -0\.84 mm$/.test(await tipText()), 'hover on a measurement: its date and value', await tipText())
    await p.mouse.move(2, 2)
    ok((await dlg.locator('.tip').count()) === 0, 'the tooltip goes when the pointer leaves')

    // the legend switches a slice off and on again
    const wood = dlg.locator('.legend button', { hasText: 'Houten palen' })
    await wood.click()
    ok((await chart('types').locator('path').count()) === 2 && (await wood.getAttribute('aria-pressed')) === 'false', 'a legend click takes a family out of the pie')
    await wood.click()
    ok((await chart('types').locator('path').count()) === 3, 'a second click brings it back')
  } else {
    const dot = await chart('subsidence').locator('circle[r="2"]').first().getAttribute('fill')
    ok(dot?.toUpperCase() === '#B8C0CB', 'the dark look: measurements in a colour that shows on a dark dialog', dot)
  }
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  ok((await dlg.count()) === 0, `${mode}: Escape closes the dialog`)
  ok(p.errors.length === 0, `${mode}: no script errors`, p.errors)
  await p.context().close()
}
await b.close()
done('stats')
