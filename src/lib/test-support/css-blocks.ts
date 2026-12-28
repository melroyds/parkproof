// Test-only: a stylesheet as nested blocks, so a test can find a rule inside
// an @media or an @layer and read its declarations. Comments are dropped,
// and a prelude (a selector, or an at-rule with its condition) has its white
// space collapsed: "@media (max-width: 18.75em)", "h1, h2, h3".

export interface CssBlock {
  prelude: string
  decls: Map<string, string>
  children: CssBlock[]
}

/** A prelude or a value with its white space collapsed, and none just inside brackets. */
export const squash = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/([([])\s+/g, '$1')
    .replace(/\s+([)\]])/g, '$1')
    .trim()

function addDecl(text: string, decls: Map<string, string>): void {
  const s = text.trim()
  if (!s || s.startsWith('@')) return
  const colon = s.indexOf(':')
  if (colon < 0) return
  decls.set(s.slice(0, colon).trim(), squash(s.slice(colon + 1)))
}

/** The blocks of a stylesheet, at-rules and the rules inside them nested. */
export function parseCss(css: string): CssBlock[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let i = 0
  const contents = (): { decls: Map<string, string>; children: CssBlock[] } => {
    const decls = new Map<string, string>()
    const children: CssBlock[] = []
    let text = ''
    while (i < code.length) {
      const c = code[i]
      if (c === '{') {
        i++
        const prelude = squash(text)
        children.push({ prelude, ...contents() })
        text = ''
      } else if (c === '}') {
        i++
        addDecl(text, decls)
        return { decls, children }
      } else if (c === ';') {
        addDecl(text, decls)
        text = ''
        i++
      } else if (c === '"' || c === "'") {
        let j = i + 1
        while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1
        text += code.slice(i, j + 1)
        i = j + 1
      } else {
        text += c
        i++
      }
    }
    addDecl(text, decls)
    return { decls, children }
  }
  return contents().children
}

/** The block at the end of a path of preludes (each squashed), or undefined. */
export function blockAt(blocks: CssBlock[], ...path: string[]): CssBlock | undefined {
  let level = blocks
  let found: CssBlock | undefined
  for (const prelude of path) {
    found = level.find((b) => b.prelude === squash(prelude))
    if (!found) return undefined
    level = found.children
  }
  return found
}

/** Every block anywhere in the tree, with the preludes of the blocks around it. */
export function allBlocks(blocks: CssBlock[], around: string[] = []): { block: CssBlock; around: string[] }[] {
  return blocks.flatMap((block) => [{ block, around }, ...allBlocks(block.children, [...around, block.prelude])])
}
