import { useEffect } from 'react'

/** The app's name: the page's title on Home, and the end of every other screen's. */
export const APP_NAME = 'ParkProof'

/**
 * The page's title for a screen (design audit A11Y-16): the screen's own
 * title, then the app's name ("Parking records · ParkProof"), or the name
 * alone (Home). It is what the browser's tab, the phone's app switcher, a
 * bookmark and a screen reader's page name show.
 */
export function pageTitle(screenTitle?: string | null): string {
  const words = screenTitle?.trim()
  return words ? `${words} · ${APP_NAME}` : APP_NAME
}

/** Names the page after the screen while it shows (pageTitle). */
export function useDocumentTitle(screenTitle?: string | null): void {
  const title = pageTitle(screenTitle)
  useEffect(() => {
    document.title = title
  }, [title])
}
