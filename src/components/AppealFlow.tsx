import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppealDraft, ParkingSession } from '../types'
import type { CapturedNotice } from '../lib/notice-read'
import { draftAppeal, type NoticeWhen } from '../lib/claude'
import { resizeImageFile } from '../lib/image'
import { useAutoGrow } from '../lib/use-auto-grow'
import { useScreenTitleFocus } from '../lib/use-focus-after-change'
import Icon from './Icon'
import BrandMark from './BrandMark'
import BackButton from './ui/BackButton'
import Button from './ui/Button'
import Card from './ui/Card'
import Textarea from './ui/Textarea'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  /**
   * The parking session this appeal cross-references, or null on the standalone
   * entry (a user who got a ticket but never logged a park here). When null we
   * draft from the infringement notice alone and skip the evidence-PDF, which
   * has no saved session to attach.
   */
  session: ParkingSession | null
  onBack: () => void
  /**
   * A notice photo the driver already took (the notice lookup, build spec
   * T8): the flow skips capture and drafts from it straight away. Drafting
   * starts once per mount, even when StrictMode runs the effect twice.
   */
  initialNotice?: CapturedNotice | null
  /**
   * The notice's date and time as the driver left them on the notice
   * screen. Every draft uses them, one from another photo after a failed
   * draft included: it is still a photo of that notice.
   */
  noticeWhen?: NoticeWhen | null
  /** The back link's label key. Default: back to the record, or home without one. */
  backLabelKey?: string
}

type Stage =
  | { name: 'capture' }
  | { name: 'drafting' }
  | { name: 'review'; draft: AppealDraft; ticketPhoto: string }
  | { name: 'error'; message: string }

type DraftOutcome = { ok: true; draft: AppealDraft; ticketPhoto: string } | { ok: false; message: string }

/** Draft from a resized notice photo. Never throws: a failure comes back as its message. */
async function draftFrom(
  notice: CapturedNotice,
  session: ParkingSession | null,
  noticeWhen: NoticeWhen | null,
): Promise<DraftOutcome> {
  try {
    const base64 = notice.dataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')
    const draft = await draftAppeal(base64, notice.mediaType, session, noticeWhen)
    return { ok: true, draft, ticketPhoto: notice.dataUrl }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export default function AppealFlow({ session, onBack, initialNotice = null, noticeWhen = null, backLabelKey }: Props) {
  const { t, i18n } = useTranslation()
  // With a notice photo already in hand there is nothing to capture: the
  // first paint is the drafting screen.
  const [stage, setStage] = useState<Stage>(() => (initialNotice ? { name: 'drafting' } : { name: 'capture' }))
  useScreenTitleFocus(stage.name)
  const [editedLetter, setEditedLetter] = useState<string>('')
  // The letter's box is as tall as the letter: no scroll inside the page's
  // scroll (design audit F43).
  const letterRef = useAutoGrow(editedLetter)
  const [copied, setCopied] = useState(false)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const libraryInputRef = useRef<HTMLInputElement>(null)
  const backLabel = t(backLabelKey ?? (session ? 'common.backToSession' : 'common.backToHome'))

  const showOutcome = (outcome: DraftOutcome) => {
    if (outcome.ok) {
      setEditedLetter(outcome.draft.appeal_letter)
      setStage({ name: 'review', draft: outcome.draft, ticketPhoto: outcome.ticketPhoto })
    } else {
      setStage({ name: 'error', message: outcome.message })
    }
  }

  // The initial notice is drafted once per mount. StrictMode runs this
  // effect twice (mount, simulated unmount, mount) on the same component,
  // so the draft request is kept in a ref and the second run only attaches
  // to it: one model call, and the outcome still reaches the screen. Each
  // run's cleanup stops only its own listener, so a real unmount never
  // sets state.
  const initialDraft = useRef<Promise<DraftOutcome> | null>(null)
  useEffect(() => {
    if (!initialNotice) return
    if (!initialDraft.current) initialDraft.current = draftFrom(initialNotice, session, noticeWhen)
    let active = true
    void initialDraft.current.then((outcome) => {
      if (active) showOutcome(outcome)
    })
    return () => {
      active = false
    }
    // Mount only: a later prop change never starts a second draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleFile = async (file: File) => {
    setStage({ name: 'drafting' })
    let notice: CapturedNotice
    try {
      notice = await resizeImageFile(file)
    } catch (err) {
      setStage({ name: 'error', message: err instanceof Error ? err.message : String(err) })
      return
    }
    showOutcome(await draftFrom(notice, session, noticeWhen))
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editedLetter)
      setCopied(true)
      setTimeout(() => setCopied(false), 2400)
    } catch {
      /* clipboard unavailable in some PWA contexts — user can still select + copy manually */
    }
  }

  const [pdfError, setPdfError] = useState<string | null>(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  const handleDownloadPdf = async () => {
    if (stage.name !== 'review' || !session) return
    setPdfError(null)
    setPdfBusy(true)
    try {
      const pdfMod = await import('../lib/pdf')
      // Prefetch the locale's Noto Sans font, and any the edited letter and
      // the record's own text need, so every script prints in the letter and
      // the evidence summary. Idempotent and cached.
      const { prefetchPdfFont } = await import('../lib/pdf-fonts')
      await prefetchPdfFont(i18n.language, session, stage.draft, editedLetter)
      // Cross-device: cloud-synced photos arrive as HTTPS presigned URLs.
      // jsPDF's addImage only works with data URLs — materialize first
      // (only the photos the appeal PDF draws).
      const sessionForPdf = await pdfMod.materializeRemotePhotos(session, 'appeal')
      pdfMod.downloadAppealPdf({
        session: sessionForPdf,
        draft: stage.draft,
        editedLetter,
        ticketPhoto: stage.ticketPhoto,
        t,
        locale: i18n.language,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[pdf] appeal export failed:', err)
      setPdfError(message)
    } finally {
      setPdfBusy(false)
    }
  }

  // Every stage sits inside App's main landmark, so none renders another
  // (one main on the page, audit A11Y-16).
  if (stage.name === 'drafting') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <BrandMark className="w-20 h-20 mb-5 animate-pulse" />
        <ScreenTitle className="font-display text-2xl font-extrabold text-paper-50">
          {t('appeal.draftingHeader')}
        </ScreenTitle>
        <p className="text-sm mt-2" style={{ color: '#A9CFBE' }}>
          {t('appeal.draftingSub')}
        </p>
      </div>
    )
  }

  if (stage.name === 'error') {
    return (
      <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
        <BackButton onClick={onBack}>{t('common.back')}</BackButton>
        <div className="w-16 h-16 rounded-full bg-accent-100 border-2 border-accent-500 text-accent-700 flex items-center justify-center mb-4 mx-auto">
          <Icon name="warning" className="w-8 h-8" />
        </div>
        <ScreenTitle className="font-display text-2xl font-extrabold text-paper-50 text-center">
          {t('appeal.errorHeader')}
        </ScreenTitle>
        <p role="alert" className="text-sm mt-3 mb-6 break-words text-center" style={{ color: '#A9CFBE' }}>{stage.message}</p>
        <button
          onClick={() => setStage({ name: 'capture' })}
          className="bg-brand-500 hover:bg-brand-600 active:bg-brand-700 text-white font-semibold py-3.5 rounded-xl shadow-sm shadow-brand-900/10 transition-colors"
        >
          {t('appeal.tryDifferentPhoto')}
        </button>
      </div>
    )
  }

  if (stage.name === 'review') {
    return (
      <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
        <BackButton onClick={onBack}>
          {backLabel}
        </BackButton>

        <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-2">
          {t('appeal.reviewHeader')}
        </ScreenTitle>
        {/* The draft is written in English for the council, whatever the
            app's language: its summary, notes and subject are marked as
            English for screen readers (audit A11Y-06). */}
        <p lang="en" className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
          {stage.draft.ticket_summary}
        </p>

        {/* No verdict label: the model's evidence_strength ("strong
            evidence" and the like) is never shown. ParkProof doesn't rate a
            case or predict an outcome (copy rules). */}

        <Card className="mb-4">
          <h3 className="text-xs uppercase tracking-widest font-semibold text-ink-600 mb-2">
            {t('appeal.strategy')}
          </h3>
          <p lang="en" className="text-sm text-ink-800 leading-relaxed">
            {stage.draft.notes}
          </p>
        </Card>

        <Card className="mb-4">
          <h3 className="text-xs uppercase tracking-widest font-semibold text-ink-600 mb-2">
            {t('appeal.subjectLine')}
          </h3>
          <p lang="en" className="font-display text-base font-bold text-ink-900">
            {stage.draft.appeal_subject}
          </p>
        </Card>

        {/* The caution comes before the letter, so it is read before the
            letter is copied or downloaded (design audit F43: it sat under
            the buttons). */}
        <p className="text-xs mb-4 leading-relaxed" style={{ color: '#A9CFBE' }}>
          {t('appeal.reviewDisclaimer')}
        </p>

        <Card className="mb-6">
          <div className="flex items-baseline justify-between mb-2">
            <h3 id="appeal-letter-label" className="text-xs uppercase tracking-widest font-semibold text-ink-600">
              {t('appeal.letter')}
            </h3>
            <button
              onClick={() => setEditedLetter(stage.draft.appeal_letter)}
              className="min-h-[44px] inline-flex items-center -my-1.5 text-xs text-ink-600 hover:text-ink-900 underline"
            >
              {t('appeal.resetDraft')}
            </button>
          </div>
          {/* ParkProof drafts the letter in English, for the council, in any
              app language: lang="en" has a screen reader voice set to the
              driver's language read it as English (WCAG 3.1.2). The box
              grows with the letter (useAutoGrow), so the page is the only
              thing that scrolls; its rows are the shortest it gets. */}
          <Textarea
            ref={letterRef}
            value={editedLetter}
            onChange={(e) => setEditedLetter(e.target.value)}
            rows={6}
            lang="en"
            aria-labelledby="appeal-letter-label"
            className="text-sm bg-paper-50 rounded-xl p-3 leading-relaxed focus:ring-2 focus:ring-brand-500/20 resize-none overflow-hidden"
          />
        </Card>

        <div className="flex flex-col gap-2">
          <Button onClick={handleCopy}>
            {copied ? t('appeal.copied') : t('appeal.copyToClipboard')}
          </Button>
          <span role="status" aria-live="polite" className="sr-only">
            {copied ? t('appeal.copied') : ''}
          </span>
          {/* The evidence PDF attaches the saved parking session — only
              offered when there is one. The standalone path (no session) keeps
              copy-to-clipboard as the way out. */}
          {session && (
            // aria-disabled, not disabled, while it builds: it keeps focus,
            // so a failure below is read out from where the driver is (audit A11Y-05).
            <button
              onClick={pdfBusy ? undefined : handleDownloadPdf}
              aria-disabled={pdfBusy}
              className="bg-white border border-paper-300 hover:border-brand-500 hover:text-brand-700 aria-disabled:opacity-60 text-ink-900 font-medium py-3.5 rounded-xl transition-colors"
            >
              {pdfBusy ? t('appeal.downloadingPdf') : t('appeal.downloadPdf')}
            </button>
          )}
        </div>
        {/* The PDF's failure, in an alert region that is here before it
            (audit A11Y-04), so a screen reader says it. Empty, it takes no
            room. */}
        <div role="alert">
          {pdfError && (
            <div className="gf-card mt-3 bg-accent-50 p-3 text-sm">
              <p className="font-display font-bold text-ink-900 mb-1">
                {t('session.pdfErrorHeader')}
              </p>
              <p className="text-xs text-ink-700 leading-relaxed mt-1">{t('session.pdfErrorHelp')}</p>
            </div>
          )}
        </div>
      </div>
    )
  }

  // capture stage
  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onBack}>
        {backLabel}
      </BackButton>

      <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-1">
        {t('appeal.captureHeader')}
      </ScreenTitle>
      <p className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {session ? t('appeal.captureIntro') : t('appeal.captureIntroStandalone')}
      </p>

      <div className="flex flex-col gap-3">
        <button
          onClick={() => cameraInputRef.current?.click()}
          className="border-2 border-dashed border-brand-300 hover:border-brand-500 hover:bg-brand-50/50 bg-white rounded-xl py-8 px-4 flex flex-col items-center text-brand-600 transition-colors"
        >
          <Icon name="camera" className="w-10 h-10 mb-2" />
          <span className="text-sm font-semibold text-ink-900">{t('scanner.takePhoto')}</span>
          <span className="text-xs text-ink-600 mt-1 text-center">{t('appeal.captureTakePhotoSub')}</span>
        </button>
        <button
          onClick={() => libraryInputRef.current?.click()}
          className="border-2 border-dashed border-accent-300 hover:border-accent-500 hover:bg-accent-50/50 bg-white rounded-xl py-8 px-4 flex flex-col items-center text-accent-700 transition-colors"
        >
          <Icon name="gallery" className="w-10 h-10 mb-2" />
          <span className="text-sm font-semibold text-ink-900">{t('scanner.fromLibrary')}</span>
          <span className="text-xs text-ink-600 mt-1 text-center">{t('appeal.captureFromLibrarySub')}</span>
        </button>
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleFile(f)
          e.target.value = ''
        }}
      />
      <input
        ref={libraryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleFile(f)
          e.target.value = ''
        }}
      />

      <p className="text-xs mt-6 text-center leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('appeal.captureDisclaimer')}
      </p>
    </div>
  )
}
