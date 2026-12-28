import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../lib/use-auth'
import { deleteWordMatches } from '../lib/delete-confirm'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import { deleteAccount, exportCloudData } from '../lib/sync'
import { clearLocalRecords } from '../lib/local-wipe'
import Icon from './Icon'
import Button from './ui/Button'
import BackButton from './ui/BackButton'
import Card from './ui/Card'
import { HIT_AREA_44 } from './ui/hit-area'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  onBack: () => void
  onOpenPrivacy: () => void
  onDeleted: () => void
}

export default function AuthSettings({ onBack, onOpenPrivacy, onDeleted }: Props) {
  const { t, i18n } = useTranslation()
  const { user, signOut, accountDeletedNotice, dismissAccountDeletedNotice } = useAuth()
  const [exportStatus, setExportStatus] = useState<'idle' | 'busy' | 'error'>('idle')
  const [exportError, setExportError] = useState<string | null>(null)
  const [deleteStage, setDeleteStage] = useState<'idle' | 'confirm' | 'busy' | 'error'>('idle')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  // "I want to delete my account" gives way to the confirm step, and its
  // Cancel gives it back: focus goes to what takes the place of the button
  // tapped, the field to type the word in, or the button that opened the step
  // (audit A11Y-05).
  const deleteStartRef = useRef<HTMLButtonElement>(null)
  const deleteFieldRef = useRef<HTMLInputElement>(null)
  useFocusAfterChange(deleteStage === 'idle', (wasIdle) => (wasIdle ? deleteFieldRef : deleteStartRef).current)
  // The word to type, in the app's language; DELETE works in every language
  // (design audit F42, lib/delete-confirm.ts).
  const deleteWord = t('settings.deleteConfirmWord')
  const deleteWordTyped = deleteWordMatches(deleteConfirmText, deleteWord, i18n.resolvedLanguage ?? i18n.language)

  if (!user) {
    // Signed out while this screen is open: Sign out in another tab, or the
    // account was deleted (then that's what it says, and that the records
    // here stay: whichever device deleted it, this one included when the
    // answer to its Delete forever was lost).
    return (
      <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
        <BackButton onClick={onBack}>
          {t('common.back')}
        </BackButton>
        <p className="text-paper-50">{t(accountDeletedNotice ? 'settings.accountDeletedNotice' : 'settings.youSignedOut')}</p>
      </div>
    )
  }

  const handleExport = async () => {
    setExportStatus('busy')
    setExportError(null)
    try {
      const [data, pdfModule, fontsModule] = await Promise.all([
        exportCloudData(),
        import('../lib/pdf'),
        import('../lib/pdf-fonts'),
      ])
      // The cloud /me/export response shape matches downloadFullExportPdf's
      // FullExportPayload exactly. Renders a multi-page PDF: cover with
      // summary table, then one detail block per session with photos.
      //
      // Cross-device: the /me/export response carries photos as HTTPS
      // presigned URLs (same hydration path as /sessions/list). jsPDF's
      // addImage only works with data URLs, so materialize every session's
      // photos before handing the payload to the generator. Per-photo
      // failures are tolerated — the bad field falls back to "could not be
      // embedded" while the rest of the export renders cleanly.
      const payload = data as Parameters<
        typeof pdfModule.downloadFullExportPdf
      >[0]
      // This device's copy of each record is merged in first: the export
      // strips chain keys and holds only uploaded parts, so a departure
      // still being signed here would otherwise print as "Not signed".
      const sessions = pdfModule.withLocalEvidence(payload.sessions)
      // Prefetch the locale's Noto Sans font, and any the records' own text
      // needs, before rendering. Without this, other scripts print as boxes
      // across every session detail block in the multi-page export.
      await fontsModule.prefetchPdfFont(i18n.language, payload, sessions)
      const sessionsForPdf = await pdfModule.materializeRemotePhotosBatch(sessions)
      pdfModule.downloadFullExportPdf(
        { ...payload, sessions: sessionsForPdf },
        t,
        i18n.language,
      )
      setExportStatus('idle')
    } catch (err) {
      setExportStatus('error')
      // Never surface the raw sync/jsPDF detail; a fixed friendly line + the
      // console is enough on this low-frequency surface.
      console.error('[export] failed:', err)
      setExportError(t('errors.exportFailed'))
    }
  }

  const handleDelete = async () => {
    if (!deleteWordTyped) {
      setDeleteError(t('settings.deleteTypoError', { word: deleteWord }))
      return
    }
    setDeleteStage('busy')
    setDeleteError(null)
    try {
      await deleteAccount()
    } catch (err) {
      setDeleteStage('error')
      // Never the raw API text ("API 500: …"), which is English and means
      // nothing to a driver: a fixed line in their language, and the detail
      // in the console.
      console.error('[account] deleting the account failed:', err)
      setDeleteError(t('errors.deleteAccountFailed'))
      return
    }
    // Sign out locally (the Cognito user is already gone server-side), and
    // only then clear this device, as settings.deleteCopy promises: signed
    // out, no sync can upload or pull a record back.
    signOut()
    // The records are gone before clearLocalRecords first waits (only the
    // photo store is left to clear), so leave now rather than wait for
    // IndexedDB, which can be slow or hang.
    const wipe = clearLocalRecords()
    // This device holds none of its records now, so the account-deleted
    // notice, which says they are still here, must not show: not even for
    // a refusal still on its way to this tab. Other tabs close theirs when
    // they see the clear (AuthProvider).
    dismissAccountDeletedNotice?.()
    onDeleted()
    try {
      await wipe
    } catch (err) {
      // The account is gone either way; what's left here can still be deleted
      // record by record.
      console.warn('[account] clearing this device failed:', err)
    }
  }

  // While the account is being deleted, nothing here leaves the screen: a
  // failure would be shown to no one, and the driver would think it worked.
  const deleting = deleteStage === 'busy'

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onBack} disabled={deleting}>
        {t('common.back')}
      </BackButton>

      <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-1">{t('settings.header')}</ScreenTitle>
      <p className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('settings.intro')}
      </p>

      <Card className="mb-3">
        <h3 className="text-xs uppercase tracking-widest font-semibold text-ink-600 mb-2">
          {t('settings.signedInAs')}
        </h3>
        <p className="text-ink-900 break-words">{user.email}</p>
        <p className="text-2xs text-ink-600 font-mono mt-1 break-all">{user.userId}</p>
      </Card>

      <Card className="mb-3">
        <h3 className="font-display font-bold text-ink-900 mb-1">{t('settings.exportHeader')}</h3>
        <p className="text-xs text-ink-600 mb-3 leading-relaxed">
          {t('settings.exportCopy')}
        </p>
        {/* 40 px tall (Button's sm size): HIT_AREA_44 makes the tap area 44 px without changing the button.
            aria-disabled, not disabled, while it builds: it keeps focus (audit A11Y-05). */}
        <Button
          variant="secondary"
          size="sm"
          onClick={exportStatus === 'busy' ? undefined : handleExport}
          aria-disabled={exportStatus === 'busy'}
          className={`${HIT_AREA_44} w-full`}
        >
          {exportStatus === 'busy' ? t('settings.exportBuilding') : t('settings.exportCta')}
        </Button>
        {/* In an alert region that is here before the failure (audit
            A11Y-04), so a screen reader says it. Empty, it takes no room. */}
        <div role="alert">
          {exportError && (
            <p className="text-xs text-accent-700 mt-2 break-words">{exportError}</p>
          )}
        </div>
      </Card>

      <Card className="mb-3">
        <h3 className="font-display font-bold text-ink-900 mb-1">{t('settings.privacyHeader')}</h3>
        <p className="text-xs text-ink-600 mb-3 leading-relaxed">
          {t('settings.privacyCopy')}
        </p>
        <button
          onClick={onOpenPrivacy}
          disabled={deleting}
          className="w-full bg-white border border-ink-700 hover:bg-ink-900 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed text-ink-900 font-semibold py-3 rounded-xl transition-colors"
        >
          {t('settings.privacyCta')}
        </button>
      </Card>

      <Card className="mb-3">
        <h3 className="font-display font-bold text-ink-900 mb-1">{t('settings.signOutHeader')}</h3>
        <p className="text-xs text-ink-600 mb-3 leading-relaxed">
          {t('settings.signOutCopy')}
        </p>
        <button
          onClick={() => {
            signOut()
            onBack()
          }}
          disabled={deleting}
          className="w-full bg-paper-200 hover:bg-paper-300 disabled:opacity-60 disabled:cursor-not-allowed text-ink-900 font-semibold py-3 rounded-xl transition-colors"
        >
          {t('settings.signOutCta')}
        </button>
      </Card>

      <section className="gf-card bg-accent-50 p-5 mt-3">
        <h3 className="font-display font-bold text-ink-900 mb-1 flex items-center gap-2">
          <Icon name="warning" className="w-5 h-5 text-accent-700" />
          {t('settings.deleteHeader')}
        </h3>
        <p className="text-xs text-ink-700 mb-3 leading-relaxed">
          {t('settings.deleteCopy')}
        </p>
        {deleteStage === 'idle' && (
          <button
            ref={deleteStartRef}
            onClick={() => {
              setDeleteStage('confirm')
              setDeleteConfirmText('')
              setDeleteError(null)
            }}
            className="w-full bg-white border border-accent-500 text-accent-700 font-semibold py-3 rounded-xl hover:bg-accent-100 transition-colors"
          >
            {t('settings.deleteStart')}
          </button>
        )}
        {(deleteStage === 'confirm' || deleteStage === 'error' || deleteStage === 'busy') && (
          <div className="space-y-2">
            <label className="text-xs font-semibold text-ink-700 block">
              {t('settings.deleteConfirmLabel', { word: deleteWord })}
              <input
                ref={deleteFieldRef}
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                disabled={deleteStage === 'busy'}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className="mt-1 w-full border border-ink-400 rounded-lg px-3 py-2 text-sm font-mono focus:border-accent-500 focus:outline-none"
              />
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => setDeleteStage('idle')}
                disabled={deleteStage === 'busy'}
                className="flex-1 bg-paper-200 hover:bg-paper-300 text-ink-700 font-medium py-3 min-h-[44px] rounded-lg text-sm"
              >
                {t('common.cancel')}
              </button>
              {/* Off until the word is typed (deleteWordTyped). While it deletes, aria-disabled
                  instead: it keeps focus, so a failure is read out from
                  where the driver is (audit A11Y-05). */}
              <button
                onClick={deleteStage === 'busy' ? undefined : handleDelete}
                disabled={deleteStage !== 'busy' && !deleteWordTyped}
                aria-disabled={deleteStage === 'busy'}
                className="flex-1 bg-accent-600 hover:bg-accent-700 disabled:opacity-60 aria-disabled:opacity-60 text-white font-semibold py-3 min-h-[44px] rounded-lg text-sm"
              >
                {deleteStage === 'busy' ? t('settings.deleting') : t('settings.deleteForever')}
              </button>
            </div>
            {/* In an alert region that is here from the confirm step on,
                before the failure (audit A11Y-04), so a screen reader says
                it. Empty, it would still be spaced from the buttons above:
                empty:-mt-2 takes that space back. */}
            <div role="alert" className="empty:-mt-2">
              {deleteError && (
                <p className="text-xs text-accent-700 leading-relaxed break-words">
                  {deleteError}
                </p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
