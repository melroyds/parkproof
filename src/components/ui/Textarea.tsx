import type { ComponentProps } from 'react'

/**
 * Text area, ui/Input's twin for longer text: the condition and record
 * notes, the feedback message, the appeal letter. It owns what makes it read
 * as a field. At rest the edge is ink-400, 4.42:1 on white and 4.25:1 on a
 * paper-50 fill (WCAG 1.4.11; paper-300 was 1.31:1, so an empty note looked
 * like more card), and placeholders are ink-500, 6.42:1 on white and 6.16:1
 * on paper-50 (1.4.3; with no colour of their own they were half the text
 * colour, 3.4:1). Audit A11Y-10 and A11Y-11, src/lib/field-contrast.test.ts.
 *
 * Size, padding, radius, fill, focus ring and resize come through
 * className, as each screen had them. Every other textarea prop passes
 * through, ref included (a prop in React 19).
 */
type Props = ComponentProps<'textarea'>

export default function Textarea({ className = '', ...rest }: Props) {
  return (
    <textarea
      className={`w-full text-ink-900 border border-ink-400 placeholder:text-ink-500 focus:border-brand-500 focus:outline-none ${className}`.trim()}
      {...rest}
    />
  )
}
