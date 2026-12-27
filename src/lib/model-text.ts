// The sign reader's own words, made ready for the screen (design audit F4).
//
// The reader writes some of its words in English on purpose, because the
// app and the records rely on them: each observation group's scope comes
// from a fixed list ("← Left arrow", "Whole sign", "Bay 12"), and the
// refresh prompt and the "Whole sign" rule read it. This module turns
// those into what the driver should read, in the app's language. Pure, with
// no React and no i18n of its own, so the e2e helpers can import it too.

/** The arrow the app draws before a scope's words. */
export type ScopeArrow = '\u2190' | '\u2192' | '\u2191' | '\u2193' | '\u2194'

export type ScopeKey =
  | 'result.scope.left'
  | 'result.scope.right'
  | 'result.scope.up'
  | 'result.scope.down'
  | 'result.scope.both'
  | 'result.scope.wholeSign'
  | 'result.scope.bay'

/** A scope from the reader's fixed list, as the app shows it: an arrow (or none), then translated words. */
export interface ScopeLabel {
  arrow: ScopeArrow | null
  key: ScopeKey
  /** The bay number as printed on the sign, for result.scope.bay. */
  vars?: { number: string }
}

/** The fixed list's arrow scopes, by their words in lower case. */
const ARROW_SCOPES: Record<string, { arrow: ScopeArrow; key: ScopeKey }> = {
  'left arrow': { arrow: '\u2190', key: 'result.scope.left' },
  'right arrow': { arrow: '\u2192', key: 'result.scope.right' },
  'up arrow': { arrow: '\u2191', key: 'result.scope.up' },
  'down arrow': { arrow: '\u2193', key: 'result.scope.down' },
  'both directions': { arrow: '\u2194', key: 'result.scope.both' },
}

/** Arrows the reader may put before a scope's words (with an emoji variation selector), and spaces. */
const LEADING_ARROWS = /^[\s\u2190-\u21FF\u27A1\u27F5-\u27F7\u2B05-\u2B0D\uFE0E\uFE0F]+/u

/** "Bay 12", "Bay 12A", "Bay [12]": the bay number. */
const BAY = /^bay\s*\[?\s*([a-z0-9][a-z0-9-]*)\s*\]?$/i

/**
 * A scope from the sign reader's fixed list, as the app shows it: the
 * arrow it draws (hidden from screen readers) and the key of the translated
 * words. Matches with or without the reader's arrow, in any case and
 * spacing ("← Left arrow", "left arrow", "WHOLE SIGN", "Bay 12"). The arrow
 * is the list's own for the words, whatever glyph came with them. Null for
 * anything else, which the app shows as written, marked as English.
 */
export function scopeLabel(scope: string): ScopeLabel | null {
  const words = scope.replace(LEADING_ARROWS, '').trim().replace(/\s+/g, ' ')
  const arrowScope = ARROW_SCOPES[words.toLowerCase()]
  if (arrowScope) return { arrow: arrowScope.arrow, key: arrowScope.key }
  if (words.toLowerCase() === 'whole sign') return { arrow: null, key: 'result.scope.wholeSign' }
  const bay = words.match(BAY)
  if (bay) return { arrow: null, key: 'result.scope.bay', vars: { number: bay[1] } }
  return null
}

/** The reader's "Whole sign" scope, in whatever case or spacing it came. */
export function isWholeSign(scope: string): boolean {
  return scopeLabel(scope)?.key === 'result.scope.wholeSign'
}
