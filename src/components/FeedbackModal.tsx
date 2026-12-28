import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBackdropClose } from '../lib/backdrop-press'
import { submitUserFeedback } from '../lib/user-feedback'
import type { UserFeedbackContext } from '../lib/user-feedback'
import { useBackLayer } from '../lib/use-back-nav'
import Textarea from './ui/Textarea'

interface Props {
  open: boolean
  onClose: () => void
  /** Auto-attached to every submission — lets you slice by view, locale, etc. */
  context?: UserFeedbackContext
}

const MAX_LEN = 5000

/**
 * Modal for free-text feedback. Opens from a footer link on the home screen.
 * Submits to /user-feedback (Lambda → CloudWatch + S3 mirror).
 *
 * The stateful body lives in a child that only mounts while open, so each open
 * starts with fresh state — no reset-on-open effect (which would call setState
 * synchronously inside an effect, the pattern the react-hooks lint rule flags).
 */
export default function FeedbackModal({ open, onClose, context }: Props) {
  if (!open) return null
  return <FeedbackModalBody onClose={onClose} context={context} />
}

/**
 * UX choices:
 *   - Email is optional; user can submit anonymously
 *   - Character counter shows when near the cap; otherwise hidden
 *   - On success, transitions to a thank-you state for 2 seconds, then closes
 *   - On error, shows the message inline and keeps the form populated so the
 *     user can retry without retyping
 *   - Esc closes when not loading; closes after success-state delay
 *   - A completed click on the backdrop closes (same rules), but not once
 *     a message or an email is typed, which it would throw away (audit
 *     A11Y-08): Cancel, the close button and Esc still do
 */
function FeedbackModalBody({
  onClose,
  context,
}: {
  onClose: () => void
  context?: UserFeedbackContext
}) {
  const { t, i18n } = useTranslation()
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  // Send keeps focus while it sends (aria-disabled, below). Once sent, the
  // thank-you takes the form's place, and its title takes focus, so it is
  // read out and focus stays in the dialog (audit A11Y-05).
  const successTitleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (success) successTitleRef.current?.focus({ preventScroll: true })
  }, [success])

  // Focus the textarea after the modal mounts. setTimeout lets layout settle.
  useEffect(() => {
    const id = setTimeout(() => textareaRef.current?.focus(), 50)
    return () => clearTimeout(id)
  }, [])

  // Focus trap + restore. Capture whatever was focused when the body mounted,
  // keep Tab/Shift+Tab cycling within the dialog, and restore focus to the
  // opener on unmount. No setState here — purely DOM focus management.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null

    function focusables(): HTMLElement[] {
      const root = dialogRef.current
      if (!root) return []
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
    }

    function onTrapKey(e: KeyboardEvent) {
      if (e.key !== 'Tab') return
      const els = focusables()
      if (els.length === 0) return
      const first = els[0]
      const last = els[els.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey) {
        if (active === first || !dialogRef.current?.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (active === last || !dialogRef.current?.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onTrapKey)
    return () => {
      window.removeEventListener('keydown', onTrapKey)
      // preventScroll: closing the modal never moves the page under it
      // (lib/use-screen-scroll.ts), as in lib/use-modal-focus.ts.
      opener?.focus?.({ preventScroll: true })
    }
  }, [])

  // System back (lib/back-nav.ts) closes it as Escape does: not while sending,
  // and not during the thank-you, which closes itself. A send that fails
  // ends the busy time, so back takes presses again from the next tap.
  useBackLayer(
    true,
    () => {
      if (!submitting && !success) onClose()
    },
    submitting || success,
  )

  // Esc-to-close. Don't close while submitting; the success state closes itself
  // on a delay.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting && !success) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [submitting, success, onClose])

  const backdrop = useBackdropClose(onClose, {
    blocked: () => submitting || success || message.trim() !== '' || email.trim() !== '',
  })

  // Auto-close after success — 2 second pause to read the thank-you copy.
  useEffect(() => {
    if (!success) return
    const id = setTimeout(onClose, 2000)
    return () => clearTimeout(id)
  }, [success, onClose])

  const trimmedLen = message.trim().length
  const canSubmit = trimmedLen > 0 && trimmedLen <= MAX_LEN && !submitting
  const showCounter = message.length >= MAX_LEN * 0.8

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const fullContext: UserFeedbackContext = {
        user_agent:
          typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
        locale: i18n.language,
        ...context,
      }
      await submitUserFeedback({
        message,
        email: email || null,
        context: fullContext,
      })
      setSuccess(true)
    } catch (err) {
      // Never surface the raw server/SDK detail (a 500 can carry "API 500: ...").
      // The curated generic line covers every failure on this low-stakes form.
      console.error('[feedback] submit failed:', err)
      setError(t('feedback.error.generic'))
      setSubmitting(false)
    }
  }

  return (
    <div
      ref={dialogRef}
      {...backdrop}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 backdrop-blur-sm safe-p-4 sm:safe-p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-title"
    >
      <div className="bg-white rounded-2xl border border-brand-900/10 shadow-sm max-w-lg w-full max-h-[min(90vh,100%)] overflow-y-auto">
        {success ? (
          <div className="p-8 text-center">
            <div
              className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-brand-100 text-brand-600 text-2xl mb-4"
              aria-hidden="true"
            >
              ✓
            </div>
            <h2
              id="feedback-title"
              ref={successTitleRef}
              tabIndex={-1}
              className="font-display text-2xl font-extrabold text-ink-900 mb-2 outline-none"
            >
              {t('feedback.successTitle')}
            </h2>
            <p className="text-sm text-ink-700 leading-relaxed">
              {t('feedback.successBody')}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 sm:p-8">
            <div className="flex items-start justify-between mb-2">
              <h2
                id="feedback-title"
                className="font-display text-2xl font-extrabold text-ink-900"
              >
                {t('feedback.title')}
              </h2>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="text-ink-600 hover:text-ink-800 disabled:opacity-50 -mt-1 -mr-1 p-2 text-xl leading-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                aria-label={t('common.close')}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className="text-sm text-ink-600 mb-5 leading-relaxed">
              {t('feedback.intro')}
            </p>

            <label
              htmlFor="feedback-message"
              className="block text-xs font-semibold text-ink-700 mb-1"
            >
              {t('feedback.messageLabel')}
              <span className="text-red-500" aria-hidden="true">*</span>
            </label>
            <Textarea
              id="feedback-message"
              ref={textareaRef}
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, MAX_LEN))}
              disabled={submitting}
              placeholder={t('feedback.messagePlaceholder')}
              rows={6}
              className="rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-brand-500 disabled:bg-paper-50 disabled:opacity-60 resize-none"
              maxLength={MAX_LEN}
              aria-required="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'feedback-error' : undefined}
            />
            {showCounter && (
              <p className="text-xs text-ink-600 text-right mt-1">
                {message.length} / {MAX_LEN}
              </p>
            )}

            <label
              htmlFor="feedback-email"
              className="block text-xs font-semibold text-ink-700 mb-1 mt-4"
            >
              {t('feedback.emailLabel')}
              <span className="text-ink-600 font-normal ml-1">{t('feedback.emailOptional')}</span>
            </label>
            <input
              id="feedback-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              placeholder={t('feedback.emailPlaceholder')}
              className="w-full border border-ink-400 rounded-lg px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 disabled:bg-paper-50 disabled:opacity-60"
              maxLength={254}
            />
            <p className="text-xs text-ink-600 mt-1 leading-relaxed">
              {t('feedback.emailHelp')}
            </p>

            {error && (
              <div
                id="feedback-error"
                role="alert"
                className="mt-4 bg-red-50 border border-red-200 text-red-900 text-sm rounded-lg px-3 py-2"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 mt-6">
              {/* Both 44 px tall, the touch target: Cancel has no box of its own, and Send's padding alone made 36 px. */}
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-ink-700 hover:text-ink-900 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              {/* Off until there is something to send. While it sends,
                  aria-disabled instead: it keeps focus, in the dialog, and
                  handleSubmit ignores the tap. */}
              <button
                type="submit"
                disabled={!canSubmit && !submitting}
                aria-disabled={submitting}
                className="min-h-[44px] px-5 py-2 bg-brand-500 hover:bg-brand-600 active:bg-brand-700 disabled:bg-paper-300 disabled:text-ink-600 aria-disabled:bg-paper-300 aria-disabled:text-ink-600 text-white text-sm font-semibold rounded-xl transition-colors"
              >
                {submitting ? t('feedback.sending') : t('feedback.send')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
