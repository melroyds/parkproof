/**
 * Where each screen starts when the driver moves between screens (no
 * React). ParkProof is one document, so a new screen used to keep the
 * window's scroll from the screen before (Settings opened 375 px down from
 * Home, with its Back above the screen). App drives this through
 * useScreenScroll.
 */

/** A screen as the scroll memory sees it: which one (App's screenKeyFor) and how deep (backDepthFor). */
export interface ScreenPlace {
  key: string
  depth: number
}

export interface ScrollMemory {
  /** The driver left `from`, scrolled to `fromY`, for `to`. Returns where `to` starts: the top, or where it was. */
  move(from: ScreenPlace, to: ScreenPlace, fromY: number): number
}

/**
 * Where each screen under the current one was scrolled to when the driver
 * went deeper, by depth. Going back up to a depth whose screen is the same
 * one puts it where it was; anything else starts at the top. Everything at
 * or below the new screen's depth is forgotten, so a screen opened again
 * later starts at the top.
 */
export function createScrollMemory(): ScrollMemory {
  const saved = new Map<number, { key: string; y: number }>()
  return {
    move(from, to, fromY) {
      saved.set(from.depth, { key: from.key, y: Math.max(0, Math.round(fromY)) })
      const kept = to.depth < from.depth ? saved.get(to.depth) : undefined
      const y = kept && kept.key === to.key ? kept.y : 0
      for (const depth of [...saved.keys()]) if (depth >= to.depth) saved.delete(depth)
      return y
    },
  }
}
