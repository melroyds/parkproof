/**
 * A 44 px touch target for a small control with a fill or a border, with
 * nothing on screen changing (CLAUDE.md, Conventions).
 *
 * A text-only control reaches 44 px with padding and equal negative
 * margins: nothing is painted, so its box can grow. A filled or bordered
 * control can't: a bigger box would show. This keeps the control as it is
 * and adds an invisible ::after centred on it, at least 44 by 44 px. Each
 * side of the ::after sits min(0px, 50% - 22px) from the control's: 22 px
 * from its centre while the control is smaller than 44 px, on its edge
 * once it is larger. A tap on the ::after is a tap on the control, and its
 * hover and pressed states follow. The ::after is absolutely positioned,
 * so it moves nothing, and it has no fill, border or text. The focus ring
 * stays on the control.
 *
 * Put it first in the class list. Before using it, check that:
 * - nothing clips the ::after. Not the control itself, by a class under
 *   any variant that styles it or by its style: a clip-path (gf-btn, so
 *   never Button's primary variant, gf-card, gf-card-lg), overflow other
 *   than visible (a scroll container clips too), truncate or line-clamp,
 *   paint containment (contain: paint, content or strict) or
 *   content-visibility other than visible. And not an ancestor closer than
 *   the overhang (a card's padding is enough away from its cut corner: a
 *   gf-card cuts a 20 px corner, a gf-card-lg 28 px);
 * - the overhang doesn't reach another control, which would lose taps;
 * - nothing else styles the ::after, and the control has no other position
 *   utility under any variant (this adds `relative`);
 * - its className is string literals and HIT_AREA_44 (in a conditional
 *   too), with no other constant, prop or spread: the static test refuses
 *   what it can't read.
 *
 * Box-based checks (a getBoundingClientRect sweep, the emulator harness)
 * still read the painted size, under 44 px, and report these controls as
 * small. Check the hit area itself: the ::after's box
 * (getComputedStyle(el, '::after')) or document.elementFromPoint.
 *
 * src/lib/touch-targets-static.test.ts holds every place that uses it.
 */
export const HIT_AREA_44 = "relative after:absolute after:inset-[min(0px,calc(50%-22px))] after:content-['']"
