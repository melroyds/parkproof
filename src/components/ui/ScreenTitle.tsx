import type { ComponentProps } from 'react'
import { useDocumentTitle } from '../../lib/page-title'

/** Names the page for a screen whose title isn't a ScreenTitle: Home, with no `screen`. Renders nothing. */
export function DocumentTitle({ screen }: { screen?: string }) {
  useDocumentTitle(screen)
  return null
}

type Props = ComponentProps<'h1'> & {
  /** The page title's words, when the heading's own children aren't one string. */
  documentTitle?: string
}

/**
 * A screen's title (design audit A11Y-16): the screen's one h1, looking as
 * its h2 did, and the page's title (pageTitle in lib/page-title.ts), so the
 * two always say the same, in the app's language, and follow it when it
 * changes. Every screen but Home uses one; Home's page title is the app's
 * name (DocumentTitle). A sheet's title stays an h2: it is part of the
 * screen under it.
 *
 * Its words come from `documentTitle`, else from its children when they
 * are one string. Everything else goes to the h1, ref included (a prop in
 * React 19).
 */
export default function ScreenTitle({ documentTitle, children, ...rest }: Props) {
  useDocumentTitle(documentTitle ?? (typeof children === 'string' ? children : ''))
  return <h1 {...rest}>{children}</h1>
}
