// Checks from the design audit of December 2026 that need a real browser's
// layout and cascade, on the emulated Pixel 7 (a touch screen, so the
// coarse pointer media query holds). Their titles carry [layout] and the
// finding they check; no step of the manual test plan covers them on its
// own. The unit tests read the same rules from the source
// (src/lib/typography-css.test.ts, src/lib/theme-css.test.ts,
// src/components/live-card-layout.test.tsx).
//
// Never take a fullPage screenshot before reading a style that depends on
// the pointer: in Chromium it turns the touch emulation off for the rest of
// the page's life, and (pointer: coarse) stops matching.
//
// Left for a person, on real phones: a pull at the top of the save form
// (headless Chromium has no pull to refresh), an iPhone's zoom on a text
// field, Safari's line breaking in Korean, and the Indic fonts of Android
// and iOS (manual plan G8, G9, I1 to I3, I5 to I7).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect, t, photos, escapeRegExp, APP_PATH } from '../support/test'
import { phoneBack, quickNoSignRecord, startNoSignRecord } from '../support/area-fixes'
import { leading, lt, waitForHomeIn, whole } from '../support/area-kd'
import { REPO_ROOT } from '../support/env'

type Tree = { [key: string]: string | Tree }
const locales = new Map<string, Tree>()

/** A key's text in any of the app's languages, {{vars}} filled in, the plural picked for a count. */
function uiText(code: string, key: string, vars: Record<string, string | number> = {}): string {
  if (!locales.has(code)) locales.set(code, JSON.parse(readFileSync(path.join(REPO_ROOT, 'src', 'locales', `${code}.json`), 'utf8')) as Tree)
  const find = (k: string) => {
    let node: string | Tree | undefined = locales.get(code)
    for (const part of k.split('.')) node = typeof node === 'object' ? node[part] : undefined
    return typeof node === 'string' ? node : undefined
  }
  const raw = find(key) ?? (typeof vars.count === 'number' ? find(`${key}_${vars.count === 1 ? 'one' : 'other'}`) : undefined)
  if (raw === undefined) throw new Error(`${code}.json has no key "${key}"`)
  return raw.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
}

/** Reload the app in another language (?lng= comes first in its language detection), and wait for it. */
async function openIn(page: Page, code: string): Promise<void> {
  await page.goto(`${APP_PATH}?lng=${encodeURIComponent(code)}`)
  await expect(page.locator('html')).toHaveAttribute('lang', code)
  await expect(page.getByRole('button', { name: new RegExp(`^\\s*${escapeRegExp(uiText(code, 'home.settings'))}`) })).toBeVisible({ timeout: 15_000 })
}

/** A computed style of the first element `selector` finds. */
function styleOf(page: Page, selector: string, property: string): Promise<string> {
  return page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s)!).getPropertyValue(p), [selector, property] as const)
}

/** The live card's label (CURRENTLY PARKED) and address: the label keeps its .uppercase class in every language. */
const LABEL = '.gf-card-lg p.uppercase'

interface CardLayout {
  overlaps: string[]
  pastTheCard: string[]
  sideways: number
  notOnTop: string[]
  small: string[]
}

/** Home's card as laid out: what of the heading is under Share or "+N more", what runs past the card, and what a tap reaches. */
function cardLayout(page: Page, names: { open: string; share: string; more: string }): Promise<CardLayout> {
  return page.evaluate(({ open: openName, share: shareName, more: moreName }) => {
    // The record's own button, by the start of its name ("Active parking record at ...").
    const open = [...document.querySelectorAll<HTMLButtonElement>('.gf-card-lg button[aria-label]')].find((b) => b.getAttribute('aria-label')!.startsWith(openName))!
    const card = open.closest('.gf-card-lg')!
    const share = card.querySelector(`button[aria-label="${CSS.escape(shareName)}"]`)!
    const more = card.querySelector(`button[aria-label="${CSS.escape(moreName)}"]`)!
    const label = card.querySelector('p.uppercase')!
    const address = card.querySelector('p.truncate')!
    const box = (el: Element) => el.getBoundingClientRect()
    const meet = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    const overlaps: string[] = []
    for (const [n1, e1] of [['the label', label], ['the address', address]] as const) {
      for (const [n2, e2] of [['Share', share], ['+N more', more]] as const) if (meet(box(e1), box(e2))) overlaps.push(`${n1} under ${n2}`)
    }
    const right = box(card).right
    const pastTheCard = [...card.querySelectorAll('*')]
      .filter((el) => box(el).width > 0 && box(el).right > right + 0.5)
      .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" by ${Math.round(box(el).right - right)} px`)
    // What a tap at each control's centre reaches, and a tap on the address.
    const reaches = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button, a')
    const centre = (el: Element) => [box(el).left + box(el).width / 2, box(el).top + box(el).height / 2] as const
    const notOnTop: string[] = []
    if (reaches(...centre(share)) !== share) notOnTop.push('Share')
    if (reaches(...centre(more)) !== more) notOnTop.push('+N more')
    if (reaches(box(address).left + 4, box(address).top + box(address).height / 2) !== open) notOnTop.push('the record, from its address')
    const small = [share, more, open].filter((el) => box(el).width < 44 || box(el).height < 44).map((el) => el.getAttribute('aria-label')!.slice(0, 30))
    const root = document.scrollingElement!
    return { overlaps, pastTheCard, sideways: root.scrollWidth - root.clientWidth, notOnTop, small }
  }, names)
}

const SIZES = [
  { name: 'a Pixel 7', width: 412, height: 915 },
  { name: '320 x 568', width: 320, height: 568 },
  { name: '195 x 422 (a 390 px phone at 200%)', width: 195, height: 422 },
]

for (const code of ['en', 'el', 'it']) {
  // RESP-04: Share and "+N more" sat over the card's top right with a fixed padding on the heading for
  // them. With two records the label ran under them (48 px at 320 px in English, 73 in Italian), the
  // address shrank to a few letters, and a tap meant for the card could open Share. RESP-08: at 200%
  // the walk back link wouldn't wrap.
  test(`[layout][RESP-04] Home's card with two records keeps its heading clear of Share and "+1 more", in ${code}, on a Pixel 7, at 320 px and at 200%`, async ({ app, page }) => {
    await app.open()
    await quickNoSignRecord(app)
    await quickNoSignRecord(app)
    if (code !== 'en') await openIn(page, code)
    const names = {
      open: uiText(code, 'active.cardAria').split('{{')[0],
      share: uiText(code, 'share.action'),
      more: uiText(code, 'active.morePillAria', { count: 1 }),
    }
    await expect(page.getByRole('button', { name: names.more })).toBeVisible()
    for (const size of SIZES) {
      await page.setViewportSize({ width: size.width, height: size.height })
      const layout = await cardLayout(page, names)
      expect.soft(layout.overlaps, `${size.name}: nothing of the heading under Share or "+1 more"`).toEqual([])
      expect.soft(layout.pastTheCard, `${size.name}: nothing past the card's right edge`).toEqual([])
      expect.soft(layout.sideways, `${size.name}: no sideways scroll`).toBeLessThanOrEqual(0)
      expect.soft(layout.notOnTop, `${size.name}: a tap reaches each control, and the record from its words`).toEqual([])
      expect.soft(layout.small, `${size.name}: each control at least 44 px`).toEqual([])
    }
  })
}

// A11Y-17: the dot pinged for as long as the car was parked: hours of motion on the most-glanced screen.
test('[layout][A11Y-17] the live dot pings three times as the card appears, then stays still, and never with reduced motion', async ({ app, page }) => {
  await app.open()
  await quickNoSignRecord(app)
  const ping = `${LABEL} span[class*="animate-"]`
  await expect(page.locator(ping)).toHaveCount(1)
  expect(await styleOf(page, ping, 'animation-name')).toBe('ping')
  expect(await styleOf(page, ping, 'animation-iteration-count')).toBe('3')
  expect(await styleOf(page, ping, 'animation-duration')).toBe('1.5s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await styleOf(page, ping, 'animation-name'), 'no ping at all with reduced motion').toBe('none')
})

// RESP-10: Chrome's pull to refresh reloaded ParkProof mid-task, in the installed app and in a tab.
// THEME-08: the browser drew its own parts for a light page on the dark vault.
test('[layout][RESP-10][THEME-08] no pull to refresh, and the browser\'s own parts dark on the vault and light on a white card', async ({ app, page }) => {
  expect(await app.open()).toBe('welcome')
  expect(await styleOf(page, 'html', 'overscroll-behavior-y')).toBe('none')
  expect(await styleOf(page, 'body', 'overscroll-behavior-y')).toBe('none')
  expect(await styleOf(page, 'html', 'overscroll-behavior-x'), 'the sideways swipe is the browser\'s back').toBe('auto')
  expect(await styleOf(page, 'html', 'color-scheme')).toBe('dark')
  await app.tap('home.settings')
  await expect(app.heading('prefs.header')).toBeVisible()
  await app.tap('prefs.addPermit')
  // The permit form's select and date field, on the white Settings card.
  for (const field of ['select', 'input[type="date"]']) expect(await styleOf(page, field, 'color-scheme'), field).toBe('light')
})

// RESP-07: an iPhone zooms the page in when a field under 16 px takes focus, and it stays zoomed.
test('[layout][RESP-07] on a touch screen the save form\'s address correction and damage note are at least 16 px', async ({ app, page }) => {
  await app.open()
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the Pixel 7 is a touch screen').toBe(true)
  await startNoSignRecord(app)
  await page.getByRole('button', { name: t('common.edit'), exact: true }).first().click()
  await page.getByRole('button', { name: t('logger.condition.toggle') }).click()
  const fields = ['#logger-address-input', 'textarea[id$="-damage"]']
  for (const field of fields) {
    await expect(page.locator(field)).toBeVisible()
    const size = parseFloat(await styleOf(page, field, 'font-size'))
    expect(size, `${field} is ${size} px`).toBeGreaterThanOrEqual(16)
  }
})

/** Korean words broken across two lines that would have fit on one (the line is wider than the word). */
function koreanWordsSplit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const split: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const parent = node.parentElement
      if (!parent || !parent.getClientRects().length) continue
      const lineWidth = parent.getBoundingClientRect().width
      for (const m of node.data.matchAll(/\S*[\uac00-\ud7a3]\S*/g)) {
        const range = document.createRange()
        range.setStart(node, m.index)
        range.setEnd(node, m.index + m[0].length)
        const rects = [...range.getClientRects()].filter((r) => r.width > 0.5)
        const lines = new Set(rects.map((r) => Math.round(r.top / 4)))
        const width = rects.reduce((sum, r) => sum + r.width, 0)
        if (lines.size > 1 && width < lineWidth - 1) split.push(m[0])
      }
    }
    return split
  })
}

/** The characters on the last line of the welcome title's second part ("就这么简单。"), as laid out. */
function lastLineOfTitle(page: Page): Promise<string> {
  return page.evaluate(() => {
    const accent = document.querySelector('h1 span')!
    const text = accent.firstChild as Text
    let lastTop = -Infinity
    let line = ''
    for (let i = 0; i < text.data.length; i++) {
      const range = document.createRange()
      range.setStart(text, i)
      range.setEnd(text, i + 1)
      const rect = range.getClientRects()[0]
      if (!rect) continue
      if (rect.top > lastTop + 4) {
        lastTop = rect.top
        line = ''
      }
      line += text.data[i]
    }
    return line
  })
}

// RESP-06: Korean broke inside its words on every screen, and a Chinese title left one character and
// a full stop alone ("就这么简 / 单。").
test('[layout][RESP-06] Korean breaks lines at its spaces, and the Chinese welcome title leaves no character alone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${APP_PATH}?lng=ko`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await styleOf(page, 'html', 'word-break')).toBe('keep-all')
  expect(await koreanWordsSplit(page), 'Korean words split across two lines on the welcome screen').toEqual([])
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(`${APP_PATH}?lng=zh-CN`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const last = await lastLineOfTitle(page)
  expect(last.replace(/[\p{P}\s]/gu, '').length, `the title's last line is "${last}"`).toBeGreaterThanOrEqual(2)
})

/** The left edges of the welcome screen's three "How it works" tiles, in px. */
function tileLefts(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((h) => h.nextElementSibling?.classList.contains('grid'))!
    return [...heading.nextElementSibling!.querySelectorAll('.gf-card')].map((tile) => Math.round(tile.getBoundingClientRect().left))
  })
}

// RESP-08: at 200% text, long words in headings ran off the screen, the welcome title in Greek among them,
// and the welcome screen's three tiles stayed side by side, 30 px wide, cutting their words off.
test('[layout][RESP-08] at 200% the welcome screen fits in Greek and Italian, breaking a long word and stacking its tiles; at a phone\'s own width nothing changes', async ({ page }) => {
  for (const code of ['el', 'it']) {
    await page.setViewportSize({ width: 195, height: 422 })
    await page.goto(`${APP_PATH}?lng=${code}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const sideways = await page.evaluate(() => document.scrollingElement!.scrollWidth - document.scrollingElement!.clientWidth)
    expect.soft(sideways, `${code} at 195 px: no sideways scroll`).toBeLessThanOrEqual(0)
    expect(await styleOf(page, 'h1', 'overflow-wrap')).toBe('anywhere')
    expect(await styleOf(page, 'h1', 'hyphens')).toBe('auto')
    expect(new Set(await tileLefts(page)).size, `${code} at 195 px: the three tiles one to a row`).toBe(1)
    await page.setViewportSize({ width: 412, height: 915 })
    expect(await styleOf(page, 'h1', 'overflow-wrap'), `${code} on a Pixel 7`).toBe('normal')
    expect(await styleOf(page, 'h1', 'hyphens'), `${code} on a Pixel 7`).toBe('manual')
    expect(new Set(await tileLefts(page)).size, `${code} on a Pixel 7: the three tiles side by side`).toBe(3)
  }
})

/** 200% text, as a phone's largest text gives it: a 32 px default font size (Chromium's own setting). */
async function textAt200(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } })
}

interface LargeTextHome {
  rows: { title: string; columnEm: number; lines: number; labelCut: boolean }[]
  brandLines: number
  sideways: number
}

/** Home's rows as laid out: each title column (icon and title) in the title's own em, each title's lines, a cut label, and the brand's lines. */
function largeTextHome(page: Page): Promise<LargeTextHome> {
  return page.evaluate(() => {
    const lines = (el: Element) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
    const rows = [...document.querySelectorAll('nav button.gf-card')].map((row) => {
      const column = row.querySelector(':scope > span')!
      const title = column.querySelector('span.block')!
      const label = row.querySelectorAll(':scope > span')[1]
      return {
        title: (title.textContent ?? '').trim(),
        columnEm: column.getBoundingClientRect().width / parseFloat(getComputedStyle(title).fontSize),
        lines: lines(title),
        labelCut: !!label && label.scrollWidth > label.clientWidth + 1,
      }
    })
    const root = document.scrollingElement!
    return { rows, brandLines: lines(document.querySelector('h1')!), sideways: root.scrollWidth - root.clientWidth }
  })
}

/** History's rows: each record's date and address lines, and whether either is cut. */
function largeTextHistory(page: Page): Promise<{ cut: string[]; rows: number; sideways: number }> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('button.gf-card.bg-white')]
    const cut = rows.flatMap((row) =>
      [row.querySelector('p.font-medium'), row.querySelector('p.text-xs.text-ink-700')]
        .filter((p): p is HTMLParagraphElement => !!p && p.scrollWidth > p.clientWidth + 1)
        .map((p) => (p.textContent ?? '').trim()),
    )
    const root = document.scrollingElement!
    return { cut, rows: rows.length, sideways: root.scrollWidth - root.clientWidth }
  })
}

// R3-01 and V-M1 (review of 28 Dec): at 200% text or zoom, Home's rows left each title 38 px beside a label
// that kept 45% of the row, so RESP-08's word breaking split "History" over four lines ("Hi / st / or / y"),
// the labels were cut ("2 s…") and the header read "ParkPro / of". History's rows cut every record's date and
// address to a few letters beside a thumbnail twice the size.
for (const code of ['en', 'el', 'it']) {
  test(`[layout][RESP-08] at 200% zoom and 200% text Home's rows keep their titles whole and History shows each date and address, in ${code}`, async ({ app, page }) => {
    await app.open()
    await quickNoSignRecord(app)
    await quickNoSignRecord(app)
    if (code !== 'en') await openIn(page, code)
    for (const size of ['195 x 422 (a 390 px phone at 200% zoom)', '390 x 844 with 200% text'] as const) {
      if (size.startsWith('195')) {
        await page.setViewportSize({ width: 195, height: 422 })
      } else {
        await textAt200(page)
        await page.setViewportSize({ width: 390, height: 844 })
      }
      await expect(page.locator('nav button.gf-card').first()).toBeVisible()
      const home = await largeTextHome(page)
      expect.soft(home.sideways, `${size}: no sideways scroll on Home`).toBeLessThanOrEqual(0)
      expect.soft(home.brandLines, `${size}: "ParkProof" on one line`).toBe(1)
      expect(home.rows.length, `${size}: Home's rows`).toBeGreaterThanOrEqual(3)
      expect.soft(home.rows[0].lines, `${size}: "${home.rows[0].title}" on one line`).toBe(1)
      for (const row of home.rows) {
        expect.soft(row.columnEm, `${size}: "${row.title}" has at least 6em`).toBeGreaterThanOrEqual(6)
        expect.soft(row.labelCut, `${size}: "${row.title}" keeps its label whole`).toBe(false)
      }
      await page.locator('nav button.gf-card').first().click()
      await expect(page.locator('button.gf-card.bg-white').first()).toBeVisible()
      const history = await largeTextHistory(page)
      expect(history.rows, `${size}: History lists both records`).toBeGreaterThanOrEqual(2)
      expect.soft(history.cut, `${size}: no date or address cut in History`).toEqual([])
      expect.soft(history.sideways, `${size}: no sideways scroll in History`).toBeLessThanOrEqual(0)
      await phoneBack(page)
      await expect(page.locator('nav button.gf-card').first()).toBeVisible()
    }
  })
}

// INT-12: letter-spacing and capitals pulled Hindi and Punjabi letters apart, and 12 px Indic text was
// hard to read in sun.
test('[layout][INT-12] labels keep their letters joined in Hindi, Punjabi, Korean and Chinese, lose their capitals in Greek, and stay as they were in English', async ({ app, page }) => {
  await app.open()
  await quickNoSignRecord(app)
  const label = (property: string) => styleOf(page, LABEL, property)
  expect(await label('text-transform')).toBe('uppercase')
  expect(parseFloat(await label('letter-spacing')), 'English keeps its spacing').toBeGreaterThan(0)
  for (const code of ['hi', 'pa', 'ko', 'zh-CN', 'el']) {
    await openIn(page, code)
    expect.soft(await label('letter-spacing'), `${code}: no letter-spacing`).toBe('normal')
    expect.soft(await label('text-transform'), `${code}: no capitals`).toBe('none')
    if (code === 'hi' || code === 'pa') {
      const size = parseFloat(await label('font-size'))
      expect.soft(size, `${code}: at least 14 px`).toBeGreaterThanOrEqual(14)
      expect.soft(parseFloat(await label('line-height')) / size, `${code}: lines at least 1.6 tall`).toBeGreaterThanOrEqual(1.59)
    }
  }
})

// INT-12: the welcome title's 0.95 line height let Hindi vowel marks touch the line below.
test('[layout][INT-12] display text keeps lines at least 1.1 tall: the welcome title in English and Hindi', async ({ page }) => {
  for (const code of ['en', 'hi']) {
    await page.goto(`${APP_PATH}?lng=${code}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const ratio = parseFloat(await styleOf(page, 'h1', 'line-height')) / parseFloat(await styleOf(page, 'h1', 'font-size'))
    expect.soft(ratio, `${code}: the welcome title's line height`).toBeGreaterThanOrEqual(1.099)
  }
})

// The answer card's headline: PR #18 gave Hindi, Punjabi and Vietnamese taller lines, whose marks met the
// next line's at 1.05. The 1.1 floor for display text raises the other languages and keeps those.
for (const [code, expected] of [['hi', 1.4], ['pa', 1.3], ['vi', 1.2], ['en', 1.1]] as const) {
  test(`[layout][INT-12] the answer card's headline has a ${expected} line height in ${code}`, async ({ app, ai, page }) => {
    await page.goto(`${APP_PATH}?lng=${code}`)
    await waitForHomeIn(page, code)
    ai.use('kd-sign-2p', 'sign-translate')
    await page.getByRole('button', { name: whole(lt(code, 'landing.cta')) }).click()
    await expect(page.getByRole('heading', { name: whole(lt(code, 'scanner.header')) })).toBeVisible()
    // The photo buttons' names are their title, then their second line ("From library Pick a saved photo").
    await app.choosePhotoWith(page.getByRole('button', { name: leading(lt(code, 'scanner.fromLibrary')) }).first(), photos.sign2p)
    const translate = [lt(code, 'scanner.translate'), lt(code, 'scanner.translateAnyway')].map(escapeRegExp).join('|')
    await page.getByRole('button', { name: new RegExp(`^\\s*(?:${translate})(?:\\s|$)`) }).click()
    // The headline is the result screen's title, its h1 (audit A11Y-16).
    const headline = 'section[aria-labelledby] > h1'
    await expect(page.locator(headline)).toBeVisible({ timeout: 60_000 })
    const ratio = parseFloat(await styleOf(page, headline, 'line-height')) / parseFloat(await styleOf(page, headline, 'font-size'))
    expect(ratio).toBeCloseTo(expected, 2)
  })
}

// THEME-08: a printed record lost the vault and kept its light text on white paper (12 of 34 runs under
// 3:1), and a contrast theme on Windows lost every card's edge.
test('[layout][THEME-08] a printed record is dark on white, without its Back or the walking directions, and a contrast theme draws every card\'s edge', async ({ app, page }) => {
  await app.open()
  await quickNoSignRecord(app)
  await app.openActiveRecord()
  await page.emulateMedia({ media: 'print' })
  const printed = await page.evaluate(() => {
    const lum = (rgb: string) => {
      const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).map(Number)
      const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const onWhite = (rgb: string) => 1.05 / (lum(rgb) + 0.05)
    const low: string[] = []
    let runs = 0
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement
      if (!el || !walker.currentNode.textContent?.trim() || !el.getClientRects().length) continue
      runs++
      const ratio = onWhite(getComputedStyle(el).color)
      if (ratio < 4.5) low.push(`"${walker.currentNode.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}:1`)
    }
    const shown = (el: Element | null) => !!el && el.getClientRects().length > 0
    const back = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().startsWith('←')) ?? null
    return {
      background: getComputedStyle(document.body).backgroundColor,
      runs,
      low,
      backFound: !!back,
      backShown: shown(back),
      directions: [...document.querySelectorAll('a[href^="https://www.google.com/maps/dir/"], a[href^="https://maps.apple.com/?daddr="]')].map(shown),
      address: shown(document.querySelector('a[href^="https://www.google.com/maps?q="]')),
    }
  })
  expect(printed.background).toBe('rgb(255, 255, 255)')
  expect(printed.runs, 'the check read the record').toBeGreaterThan(15)
  expect(printed.low, 'text under 4.5:1 on white paper').toEqual([])
  expect(printed.backFound && !printed.backShown, 'the Back button is left out').toBe(true)
  expect(printed.directions, 'the walking directions are left out').toEqual([false])
  expect(printed.address, 'the address, a link to the map, prints').toBe(true)

  await page.emulateMedia({ media: 'screen', forcedColors: 'active' })
  const edges = () => page.evaluate(() => [...document.querySelectorAll('.gf-card, .gf-card-lg')].map((el) => getComputedStyle(el).borderTopWidth))
  const forced = await edges()
  expect(forced.length, 'the record has cards').toBeGreaterThan(3)
  expect(new Set(forced), 'every card has an edge in a contrast theme').toEqual(new Set(['1px']))
  await page.emulateMedia({ forcedColors: 'none' })
  expect(new Set(await edges()), 'and none outside one').toEqual(new Set(['0px']))
})
