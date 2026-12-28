// @vitest-environment node
//
// An open sheet holds the page still (audit RESP-12). With a sheet open, a
// swipe on its panel or on the dim behind it scrolled the page underneath:
// the record moved 235 px behind the Share sheet. index.css now keeps the
// page from scrolling by hand while any aria-modal layer is open, stops a
// panel's own scrolling at its ends, and keeps the scrollbar's room so the
// page doesn't shift sideways. This reads the stylesheet and the sheets'
// source. e2e/specs/sheet-scroll.android.spec.ts drags a finger in a real
// browser.
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const CSS = fs.readFileSync(new URL('index.css', SRC), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of every top-level rule whose selector is exactly `selector`, joined. */
function declarationsOf(selector: string): string {
  const out: string[] = []
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim().replace(/\s+/g, ' ') === selector) out.push(m[2])
  }
  return out.join(';')
}

/** Every non-test .tsx file under src/, as [path relative to src, source]. */
function componentSources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      else if (e.name.endsWith('.tsx') && !e.name.includes('.test.')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
      }
    }
  }
  walk(SRC, '')
  return out
}

/** The JSX elements in `source` that carry aria-modal="true", each with what it holds. */
function modalLayers(path: string, source: string): { line: number; children: ts.JsxChild[] }[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: { line: number; children: ts.JsxChild[] }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const modal = node.openingElement.attributes.properties.some(
        (a) =>
          ts.isJsxAttribute(a) &&
          a.name.getText(file) === 'aria-modal' &&
          !!a.initializer &&
          ts.isStringLiteral(a.initializer) &&
          a.initializer.text === 'true',
      )
      if (modal) {
        const children = node.children.filter(
          (c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces) && !(ts.isJsxExpression(c) && !c.expression),
        )
        found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, children })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('an open sheet holds the page still (audit RESP-12)', () => {
  it("the page can't be scrolled by hand while an aria-modal layer is open", () => {
    expect(declarationsOf('html:has([aria-modal="true"])')).toMatch(/(^|;|\s)overflow:\s*hidden\s*(;|$)/)
  })

  it("a sheet's panel keeps its own up and down scrolling to itself, and leaves the sideways back swipe alone", () => {
    expect(declarationsOf('[aria-modal="true"] > *')).toMatch(/overscroll-behavior-y:\s*contain\s*(;|$)/)
    expect(declarationsOf('[aria-modal="true"] > *')).not.toMatch(/overscroll-behavior(-x)?:/)
  })

  it("the scrollbar keeps its room, so a desktop page doesn't shift sideways as a sheet opens", () => {
    expect(declarationsOf('html')).toMatch(/scrollbar-gutter:\s*stable\s*(;|$)/)
  })

  it('every aria-modal layer holds one element, its panel, which the panel rule reaches', () => {
    const layers = componentSources().flatMap(([path, source]) =>
      modalLayers(path, source).map((layer) => ({ where: `${path}:${layer.line}`, children: layer.children })),
    )
    // The sheets and dialogs today: add, backup, departure, feedback,
    // handover, weekly offer, share, and the two workday ones.
    expect(layers.length).toBeGreaterThanOrEqual(9)
    const strays = layers
      .filter((l) => l.children.length !== 1 || !ts.isJsxElement(l.children[0]))
      .map((l) => `${l.where}: ${l.children.length} children`)
    expect(strays).toEqual([])
  })
})
