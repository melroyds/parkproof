// The app's English copy, read from src/locales/en.json, so a test finds a
// button by the words a driver sees ("From library") through the key that
// holds them (scanner.fromLibrary). When the copy changes, the tests follow;
// when a key is renamed or removed, the test fails at once with the key's
// name instead of timing out on a missing button.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './env'

type Tree = { [key: string]: string | Tree }

const EN: Tree = JSON.parse(readFileSync(path.join(REPO_ROOT, 'src', 'locales', 'en.json'), 'utf8'))

function lookup(key: string): string | undefined {
  let node: string | Tree | undefined = EN
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

export type Vars = Record<string, string | number>

/**
 * The English text of a key, as the screen shows it: {{vars}} filled in,
 * markup tags (<strong>, <accent>) dropped, a plural key picked by
 * `count` (key_one or key_other). Throws for a key en.json doesn't have.
 */
export function t(key: string, vars: Vars = {}): string {
  let raw = lookup(key)
  if (raw === undefined && typeof vars.count === 'number') {
    raw = lookup(`${key}_${vars.count === 1 ? 'one' : 'other'}`) ?? lookup(`${key}_other`)
  }
  if (raw === undefined) throw new Error(`en.json has no key "${key}"`)
  return raw
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9]*\s*\/?>/g, '')
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The key's text as a pattern: whitespace and line breaks match loosely,
 * and a {{var}} not given in `vars` matches any text ("Until {{when}}"
 * matches "Until 3:15 pm").
 */
function loose(key: string, vars?: Vars): string {
  return escapeRegExp(t(key, vars).trim())
    .replace(/\s+/g, '\\s+')
    .replace(/\\\{\\\{\s*\w+\s*\\\}\\\}/g, '.+?')
}

/** The key's whole text, exactly (whitespace aside). */
export function exactly(key: string, vars?: Vars): RegExp {
  return new RegExp(`^\\s*${loose(key, vars)}\\s*$`)
}

/**
 * The key's text at the start of a name. Matches a glass row on Home,
 * whose accessible name is its title and then its right-hand label
 * ("Settings Sign in to sync", "History 2 saved").
 */
export function startsWith(key: string, vars?: Vars): RegExp {
  return new RegExp(`^\\s*${loose(key, vars)}(?:\\s|$)`)
}

/** The key's text anywhere in a longer text. */
export function containing(key: string, vars?: Vars): RegExp {
  return new RegExp(loose(key, vars))
}
