/** Input types that take no typing: focus may be moved away from these. */
const NON_TYPING_INPUTS = new Set(['radio', 'checkbox', 'button', 'submit', 'reset', 'file', 'image', 'range', 'color'])

/**
 * Whether the driver is typing in this element (a text field, a text area,
 * a select, an editable region). Nothing should take focus from it: the
 * logger's "I'm not sure" focus and the backup prompt both wait.
 */
export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  if (el instanceof HTMLInputElement) return !NON_TYPING_INPUTS.has(el.type)
  return el instanceof HTMLElement && el.isContentEditable
}
