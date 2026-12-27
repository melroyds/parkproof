import type { InputHTMLAttributes } from 'react'

/**
 * Text input, previously hand-written ~10 times with two divergent
 * focus-ring conventions. One accessible default (brand border + ring).
 * All native input props pass through; layout via className.
 *
 * At rest the edge is ink-400, 4.42:1 on white, so an empty field still
 * reads as a field in sun (WCAG 1.4.11; paper-300 was 1.31:1), and
 * placeholders are ink-500, 6.42:1 (1.4.3; ink-400 was 4.42:1). Audit
 * A11Y-10 and A11Y-11, src/lib/field-contrast.test.ts. Its twin for
 * longer text is ui/Textarea.
 */
type Props = InputHTMLAttributes<HTMLInputElement>

export default function Input({ className = '', ...rest }: Props) {
  return (
    <input
      className={`w-full bg-white text-ink-900 placeholder:text-ink-500 border border-ink-400 rounded-lg px-3 py-2.5 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${className}`.trim()}
      {...rest}
    />
  )
}
