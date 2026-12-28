import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resizeImageFile } from '../lib/image'
import { haversineMeters } from '../lib/geo'
import { loadSessions } from '../lib/storage'
import { analyseSignPhoto, type QualityResult } from '../lib/photo-quality'
import { captureMetaFor, type PhotoCaptureMeta } from '../lib/session-photos'
import { useBackLayer } from '../lib/use-back-nav'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import Icon from './Icon'
import Button from './ui/Button'
import BackButton from './ui/BackButton'
import ReuseCard from './ReuseCard'
import RecentScansPicker from './RecentScansPicker'
import type { ParkingSession } from '../types'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  /**
   * `meta` is when and how the sign photo came in (camera or library),
   * taken when the file was picked. The logger puts it on the photo's
   * PhotoRef when it stores the photo.
   */
  onCapture: (
    dataUrl: string,
    mediaType: string,
    coords: { lat: number; lng: number } | null,
    meta: PhotoCaptureMeta,
  ) => void
  onReuseSession: (session: ParkingSession) => void
  /**
   * Triggered when the user picks "No sign here" instead of the camera/
   * library path. Skips Claude entirely and routes the App.tsx state machine
   * straight to the SessionLogger in `no-sign` mode.
   *
   * `ambientPhoto` is optional — null when the user explicitly chose to
   * skip the surroundings photo. `ambientMeta` is its capture metadata.
   */
  onNoSignScan: (
    coords: { lat: number; lng: number } | null,
    ambientPhoto: string | null,
    ambientMeta: PhotoCaptureMeta | null,
  ) => void
  onCancel: () => void
  /**
   * A workday stop's scan (build spec T6b items 5 and 6): a fresh photo of
   * the new sign is mandatory. The re-check offers (ReuseCard and the
   * recent-scans picker), the photo library and "No sign here" are hidden,
   * so the stop can only be read from a photo taken now.
   */
  workdayLeg?: boolean
}

const PROXIMITY_METERS = 40
const FRESHNESS_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
const MAX_ACCURACY_M = 100 // anything coarser is treated as "no usable GPS" (covers IP-based desktop geo)
const PICKER_LIMIT = 3

type GpsState = 'pending' | 'proximity-checked' | 'unavailable'

interface ProximityMatch {
  session: ParkingSession
  distanceMeters: number
}

/**
 * A record a re-check may start from. Not a no-sign record (no rules to
 * refresh), not a shared copy (T7: someone else's reading, with no sign
 * photo on this device), and never a workday stop (T6b item 5): a re-check
 * would give a car that hasn't moved a new arrival time.
 */
function canRecheck(s: ParkingSession): boolean {
  return !s.no_sign && !s.shared_from && !(typeof s.workday_id === 'string' && s.workday_id !== '')
}

function findRecentMatch(
  coords: { lat: number; lng: number },
  now: number = Date.now(),
): ProximityMatch | null {
  const sessions = loadSessions()
  let best: ProximityMatch | null = null
  for (const s of sessions) {
    if (!s.location) continue
    // Offering "reuse this read" for a record that can't be re-checked
    // would be a UX lie (and for a workday stop, a hazard). Skip.
    if (!canRecheck(s)) continue
    if (now - new Date(s.arrived_at).getTime() > FRESHNESS_MS) continue
    const distance = haversineMeters(coords, s.location)
    if (distance > PROXIMITY_METERS) continue
    if (!best || new Date(s.arrived_at).getTime() > new Date(best.session.arrived_at).getTime()) {
      best = { session: s, distanceMeters: distance }
    }
  }
  return best
}

function loadRecentSessions(): ParkingSession[] {
  const now = Date.now()
  return loadSessions()
    // Same filter as the proximity match: the picker offers "reuse a recent
    // scan", and there's nothing to reuse from a no-sign session.
    .filter((s) => canRecheck(s) && now - new Date(s.arrived_at).getTime() <= FRESHNESS_MS)
    .sort(
      (a, b) => new Date(b.arrived_at).getTime() - new Date(a.arrived_at).getTime(),
    )
    .slice(0, PICKER_LIMIT)
}

export default function SignScanner({ onCapture, onReuseSession, onNoSignScan, onCancel, workdayLeg = false }: Props) {
  const { t } = useTranslation()
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const libraryInputRef = useRef<HTMLInputElement>(null)
  // Hidden file inputs for the "no sign here" ambient-photo capture path.
  // Separate refs from the sign-photo inputs so the two flows can't bleed
  // into each other via stale state.
  const ambientCameraRef = useRef<HTMLInputElement>(null)
  const ambientLibraryRef = useRef<HTMLInputElement>(null)
  // Drives the inline panel that asks "want to photograph the surroundings?"
  // after the user picks "No sign here". 'idle' = panel hidden; 'choosing' =
  // shown; 'captured' = ambient photo taken, preview shown with Save Now
  // button. Keeping it in component state (not a separate view) keeps the
  // SignScanner the single source of truth for the scan screen UX.
  const [noSignStage, setNoSignStage] = useState<'idle' | 'choosing' | 'captured'>('idle')
  const [ambientPhoto, setAmbientPhoto] = useState<string | null>(null)
  const [ambientMeta, setAmbientMeta] = useState<PhotoCaptureMeta | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [previewMeta, setPreviewMeta] = useState<PhotoCaptureMeta | null>(null)
  const [mediaType, setMediaType] = useState<string>('image/jpeg')
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [match, setMatch] = useState<ProximityMatch | null>(null)
  const [matchDismissed, setMatchDismissed] = useState(false)
  // Initialise gpsState synchronously based on API availability — avoids the
  // pattern of an effect immediately setting state, which the rules-of-hooks
  // lint correctly flags as wasted work.
  const [gpsState, setGpsState] = useState<GpsState>(() =>
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator &&
    'permissions' in navigator
      ? 'pending'
      : 'unavailable',
  )
  const [recentSessions] = useState<ParkingSession[]>(() => loadRecentSessions())
  const [pickerDismissed, setPickerDismissed] = useState(false)
  const [quality, setQuality] = useState<QualityResult | null>(null)
  // Camera-denied heuristic. Tapping "Take a photo" fires the hidden camera
  // file input; if the user denies the permission prompt or cancels, no file
  // comes back and the CTA looks dead. We track that the camera was invoked
  // (`cameraPending`) via a ref, then when the window regains focus with still
  // no file selected after a short grace delay, we surface a non-blocking hint
  // pointing at the "From library" escape hatch. Best-effort and harmless —
  // any real file selection clears `cameraPending` before the check fires, so
  // the hint never shows on the happy path.
  const cameraPendingRef = useRef(false)
  const [cameraDenied, setCameraDenied] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  // The "No sign here" panel replaces the scan choices and has its own Back,
  // so it is a step of its own for system back (lib/back-nav.ts): a press
  // closes it, dropping a surroundings photo taken there, before the
  // screen's Back goes home.
  useBackLayer(noSignStage !== 'idle', () => {
    setAmbientPhoto(null)
    setAmbientMeta(null)
    setNoSignStage('idle')
  })
  // The scan choices, the sign photo, the "No sign here" panel and its photo
  // take each other's place, and the button that was tapped leaves with the
  // one that goes. So focus goes to the one that comes: to a photo as it
  // shows (not to Translate, where a stray Enter would send it), to the
  // panel's heading, to "No sign here" as the panel closes, and on Retake of
  // the sign photo to the button it was taken with.
  const cameraButtonRef = useRef<HTMLButtonElement>(null)
  const libraryButtonRef = useRef<HTMLButtonElement>(null)
  const noSignButtonRef = useRef<HTMLButtonElement>(null)
  const noSignHeadingRef = useRef<HTMLHeadingElement>(null)
  const photoRef = useRef<HTMLImageElement>(null)
  const signPhotoInput = useRef<'camera' | 'library'>('camera')
  const step = preview ? 'preview' : noSignStage
  useFocusAfterChange(step, (from) => {
    const signPhotoButton = signPhotoInput.current === 'camera' ? cameraButtonRef : libraryButtonRef
    const targets = {
      preview: photoRef,
      captured: photoRef,
      choosing: noSignHeadingRef,
      idle: from === 'preview' ? signPhotoButton : noSignButtonRef,
    }
    return targets[step].current
  })

  useEffect(() => {
    // Recent-sessions list is initialised lazily via useState above — no need
    // to fetch it again here. This effect is now purely GPS bootstrap.
    // If the lazy-init above already set unavailable, this effect short-circuits.
    if (gpsState === 'unavailable') return
    let cancelled = false
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((status) => {
        if (cancelled) return
        if (status.state !== 'granted') {
          setGpsState('unavailable')
          return
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return
            const c = { lat: pos.coords.latitude, lng: pos.coords.longitude }
            setCoords(c)
            // Desktop browsers often return IP-based coords with accuracy of
            // several kilometres. Treat anything coarser than MAX_ACCURACY_M
            // as "no usable GPS" so we don't render a misleading proximity
            // miss and instead show the manual picker.
            if (pos.coords.accuracy <= MAX_ACCURACY_M) {
              const found = findRecentMatch(c)
              if (found) setMatch(found)
              setGpsState('proximity-checked')
            } else {
              setGpsState('unavailable')
            }
          },
          () => {
            if (cancelled) return
            setGpsState('unavailable')
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
        )
      })
      .catch(() => {
        if (!cancelled) setGpsState('unavailable')
      })
    return () => {
      cancelled = true
    }
    // Mount-only bootstrap; gpsState is read once as a fast-exit. Re-running on
    // gpsState transitions would re-fire the GPS request unnecessarily.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Camera-denied detector. When the camera input is opened the page loses
  // focus (the OS camera/permission UI takes over). On regaining focus, if we
  // still flagged the camera as pending — i.e. no file landed and cleared the
  // flag — we treat it as a likely deny/cancel and reveal the fallback hint.
  // A short delay lets a genuine file selection's onChange win the race first.
  useEffect(() => {
    const onFocus = () => {
      if (!cameraPendingRef.current) return
      window.setTimeout(() => {
        if (cameraPendingRef.current) {
          cameraPendingRef.current = false
          setCameraDenied(true)
        }
      }, 600)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const showProximityCard = !workdayLeg && match && !matchDismissed && !preview
  // Show the picker whenever we don't have a stronger proximity match to
  // display. Covers: desktop (no real GPS), mobile away from saved spots,
  // and the "dismissed the proximity card but want another option" case.
  // Wait for the GPS check to settle first to avoid flicker.
  const showPicker =
    !workdayLeg &&
    gpsState !== 'pending' &&
    !showProximityCard &&
    !preview &&
    !pickerDismissed &&
    recentSessions.length > 0

  // Dismissing a card takes its button away too. The card for a scan made
  // here makes way for the list of recent ones, so focus goes to the list's
  // heading. After the list, and after the camera hint's x, it goes to what
  // the step shows: the camera button, or the "No sign here" panel's heading
  // or photo. A card that comes by itself moves nothing.
  const pickerHeadingRef = useRef<HTMLHeadingElement>(null)
  const card = showProximityCard ? 'scanned here' : showPicker ? 'recent scans' : 'none'
  const stepTarget = () => cameraButtonRef.current ?? noSignHeadingRef.current ?? photoRef.current
  useFocusAfterChange(card, (from) => (from === 'none' ? null : (pickerHeadingRef.current ?? stepTarget())))
  useFocusAfterChange(cameraDenied, (wasShown) => (wasShown ? stepTarget() : null))

  const handleFile = async (file: File, input: 'camera' | 'library') => {
    // Run the quality check on the ORIGINAL file (full resolution) — the
    // resize step we do for storage drops detail we want to evaluate against.
    // The two operations run in parallel so the user sees the preview at the
    // normal speed; quality just lands a tick later.
    setFileError(null)
    // Capture time and source (camera or library), taken as the file arrives.
    const meta = captureMetaFor(file, input)
    // A workday stop needs a photo taken now (T6b item 6). A desktop browser
    // ignores `capture` and opens a file chooser, and some Android choosers
    // offer Files or Gallery: a file that wasn't just taken is refused.
    if (workdayLeg && meta.source === 'library') {
      setFileError(t('workday.scan.notFresh'))
      return
    }
    try {
      const [{ dataUrl, mediaType: mt }, qualityResult] = await Promise.all([
        resizeImageFile(file),
        analyseSignPhoto(file).catch((err) => {
          console.warn('[photo-quality] analysis error, continuing:', err)
          return null
        }),
      ])
      setMediaType(mt)
      signPhotoInput.current = input
      setPreview(dataUrl)
      setPreviewMeta(meta)
      setQuality(qualityResult)
    } catch (err) {
      // An undecodable file (corrupt, zero-byte, unsupported HEIC) would
      // otherwise reject silently and leave the scan screen looking dead.
      console.warn('[scanner] could not read photo:', err)
      setFileError(t('scanner.couldntReadPhoto'))
    }
  }

  const confirm = () => {
    if (preview && previewMeta) onCapture(preview, mediaType, coords, previewMeta)
  }

  // ── No-sign flow handlers ─────────────────────────────────────────────
  // The user has pressed "No sign here" — open the inline confirmation
  // panel so they can choose between (a) taking an ambient photo of the
  // surroundings, or (b) skipping the photo and saving GPS+time only.
  const handleNoSignStart = () => {
    setNoSignStage('choosing')
  }

  // Used by both the camera and library inputs to ingest a file as an
  // ambient (surroundings) photo. Runs the same resize pipeline as the
  // sign-photo path so storage stays under the 5MB localStorage ceiling.
  const handleAmbientFile = async (file: File, input: 'camera' | 'library') => {
    setFileError(null)
    const meta = captureMetaFor(file, input)
    try {
      const { dataUrl } = await resizeImageFile(file)
      setAmbientPhoto(dataUrl)
      setAmbientMeta(meta)
      setNoSignStage('captured')
    } catch (err) {
      console.warn('[scanner] could not read ambient photo:', err)
      setFileError(t('scanner.couldntReadPhoto'))
    }
  }

  // User chose to skip the ambient photo. Hand off straight to SessionLogger
  // with no ambient evidence — only GPS + time. The user is asserting "no
  // signs were here" without visual backup; that's a valid evidence record,
  // just a weaker one in a dispute scenario.
  const handleNoSignSkip = () => {
    onNoSignScan(coords, null, null)
  }

  // User captured an ambient photo and is ready to save. Hand off both the
  // coords and the photo to SessionLogger.
  const handleNoSignSave = () => {
    onNoSignScan(coords, ambientPhoto, ambientPhoto ? ambientMeta : null)
  }

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onCancel}>{t('common.back')}</BackButton>

      <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-1">
        {t('scanner.header')}
      </ScreenTitle>
      <p className="text-sm mb-1 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('scanner.instructions')}
      </p>
      <p className="text-xs mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('scanner.privacyLine')}
      </p>
      {workdayLeg && (
        <p className="gf-card bg-white p-3 mb-4 text-sm font-semibold text-ink-900 leading-relaxed">
          {t('workday.scan.fresh')}
        </p>
      )}

      {showProximityCard && match && (
        <ReuseCard
          session={match.session}
          distanceMeters={match.distanceMeters}
          onReuse={() => onReuseSession(match.session)}
          onDismiss={() => setMatchDismissed(true)}
        />
      )}

      {showPicker && (
        <RecentScansPicker
          headingRef={pickerHeadingRef}
          sessions={recentSessions}
          onPick={onReuseSession}
          onDismiss={() => setPickerDismissed(true)}
        />
      )}

      {preview && (
        <img
          ref={photoRef}
          tabIndex={-1}
          src={preview}
          alt={t('scanner.previewAlt')}
          className="w-full rounded-lg mb-4 border border-brand-900/10 object-contain max-h-[60vh] bg-white outline-none"
        />
      )}
      {/* Pre-flight quality warning: it doesn't block, it informs. Saves a
          wasted Claude call on obvious bad input, and helps the user
          understand why a result might be low-confidence. It comes with the
          photo, so its status region stays on the page for the whole scan
          (audit A11Y-04): a region that arrives with its text isn't read
          out. Empty, it takes no room. */}
      <div role="status">
        {preview && quality && quality.verdict !== 'ok' && (
          <div className="gf-card mb-3 bg-amber-50 p-3">
            <div className="flex items-start gap-2">
              <Icon
                name="warning"
                className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-display font-bold text-ink-900">
                  {t('scanner.qualityHeader')}
                </p>
                <p className="text-xs text-ink-700 mt-0.5 leading-relaxed">
                  {/* Verdict → translation key — keeps the quality lib pure
                      (no React/i18n imports there). */}
                  {t(
                    `scanner.quality${quality.verdict.charAt(0).toUpperCase()}${quality.verdict.slice(1)}`,
                  )}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {preview ? (
        <div className="flex gap-2 mt-auto">
          <button
            onClick={() => {
              setPreview(null)
              setPreviewMeta(null)
              setQuality(null)
            }}
            className="flex-1 bg-paper-200 hover:bg-paper-300 text-ink-900 font-medium py-3 rounded-xl transition-colors border border-brand-900/10"
          >
            {t('scanner.retake')}
          </button>
          <Button onClick={confirm} variant="primary" size="sm" className="flex-1">
            {quality && quality.verdict !== 'ok' ? t('scanner.translateAnyway') : t('scanner.translate')}
          </Button>
        </div>
      ) : noSignStage === 'idle' ? (
        <>
          <div className="flex flex-col gap-3">
            <button
              ref={cameraButtonRef}
              onClick={() => {
                cameraPendingRef.current = true
                setCameraDenied(false)
                cameraInputRef.current?.click()
              }}
              className="border-2 border-dashed border-brand-400 hover:border-brand-600 hover:bg-brand-50 bg-white rounded-xl py-8 px-4 flex flex-col items-center text-brand-600 transition-colors"
            >
              <Icon name="camera" className="w-10 h-10 mb-2" />
              <span className="text-sm font-semibold text-ink-900">{t('scanner.takePhoto')}</span>
              <span className="text-xs text-ink-600 mt-1 text-center">{t('scanner.takePhotoSub')}</span>
            </button>
            {!workdayLeg && (
              <button
                ref={libraryButtonRef}
                onClick={() => libraryInputRef.current?.click()}
                className="border-2 border-dashed border-brand-900/15 hover:border-brand-400 hover:bg-brand-50 bg-white rounded-xl py-8 px-4 flex flex-col items-center text-ink-600 transition-colors"
              >
                <Icon name="gallery" className="w-10 h-10 mb-2" />
                <span className="text-sm font-semibold text-ink-900">{t('scanner.fromLibrary')}</span>
                <span className="text-xs text-ink-600 mt-1 text-center">{t('scanner.fromLibrarySub')}</span>
              </button>
            )}
          </div>
          {/* A photo that couldn't be read, and the camera-denied fallback:
              a non-blocking hint surfaced when the camera was opened but no
              photo came back (permission denied or cancelled), pointing the
              user at the still-available "From library" path above.
              Dismissible; never blocks the normal flow. Each comes while the
              driver waits on this step, so each alert region stays mounted
              with the step and is read out when its text arrives (audit
              A11Y-04). Empty, they take no room. */}
          <div role="alert">
            {fileError && (
              <p className="mt-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {fileError}
              </p>
            )}
          </div>
          <div role="alert">
            {cameraDenied && (
              <div className="gf-card mt-3 bg-amber-50 p-3">
                <div className="flex items-start gap-2">
                  <Icon
                    name="warning"
                    className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-display font-bold text-ink-900">
                      {t('scanner.cameraDeniedTitle')}
                    </p>
                    <p className="text-xs text-ink-700 mt-0.5 leading-relaxed">
                      {/* A workday stop has no library to fall back on. */}
                      {workdayLeg ? t('workday.scan.cameraDenied') : t('scanner.cameraDeniedCopy')}
                    </p>
                  </div>
                  <button
                    onClick={() => setCameraDenied(false)}
                    className="text-ink-600 hover:text-ink-900 shrink-0 text-lg leading-none transition-colors min-w-[44px] min-h-[44px] inline-flex items-center justify-center mt-1 mr-1"
                    aria-label={t('common.back')}
                  >
                    <span aria-hidden="true">&times;</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          {/* "No sign here" affordance, secondary in visual weight (text
              link, not a button) so it doesn't compete with the primary
              scan CTAs above. The user who lands here knows what they're
              looking for. Its padding makes the 44 px touch target, with
              the text 24 px below the choices (mt-3 plus 12 px), and -mx-3
              gives a long translation the full width to wrap in. */}
          {/* Workday stops need a readable sign (T6b item 7). */}
          {!workdayLeg && (
            <button
              ref={noSignButtonRef}
              onClick={handleNoSignStart}
              className="mt-3 min-h-[44px] inline-flex items-center p-3 -mx-3 text-sm underline self-center transition-colors hover:opacity-80"
              style={{ color: '#7BE3A4' }}
            >
              {t('scanner.noSignHere')}
            </button>
          )}
        </>
      ) : noSignStage === 'choosing' ? (
        // Inline panel: ask the user whether to strengthen the evidence with
        // a surroundings photo. Either path commits — the choice is purely
        // about evidence weight, not whether the session gets saved.
        <div className="flex flex-col gap-3">
          <div className="gf-card bg-brand-50 p-5">
            <h3
              ref={noSignHeadingRef}
              tabIndex={-1}
              className="font-display font-bold text-ink-900 mb-1 outline-none"
            >
              {t('scanner.noSignChooseHeader')}
            </h3>
            <p className="text-sm text-ink-700 leading-relaxed">
              {t('scanner.noSignChooseCopy')}
            </p>
          </div>
          <button
            onClick={() => ambientCameraRef.current?.click()}
            className="border-2 border-dashed border-brand-400 hover:border-brand-600 hover:bg-brand-50 bg-white rounded-xl py-6 px-4 flex flex-col items-center text-brand-600 transition-colors"
          >
            <Icon name="camera" className="w-8 h-8 mb-2" />
            <span className="text-sm font-semibold text-ink-900">
              {t('scanner.noSignTakeAmbient')}
            </span>
            <span className="text-xs text-ink-600 mt-1 text-center">
              {t('scanner.noSignTakeAmbientSub')}
            </span>
          </button>
          <button
            onClick={() => ambientLibraryRef.current?.click()}
            className="border-2 border-dashed border-brand-900/15 hover:border-brand-400 hover:bg-brand-50 bg-white rounded-xl py-6 px-4 flex flex-col items-center text-ink-600 transition-colors"
          >
            <Icon name="gallery" className="w-8 h-8 mb-2" />
            <span className="text-sm font-semibold text-ink-900">
              {t('scanner.noSignFromLibrary')}
            </span>
          </button>
          <button
            onClick={handleNoSignSkip}
            className="mt-1 bg-paper-200 hover:bg-paper-300 text-ink-900 font-medium py-3 rounded-xl transition-colors border border-brand-900/10"
          >
            {t('scanner.noSignSkip')}
          </button>
          {/* A 44 px box: -mt-3 takes it up into the gap, so the text keeps its 12 px from Skip. */}
          <button
            onClick={() => setNoSignStage('idle')}
            className="-mt-3 min-h-[44px] inline-flex items-center p-3 text-sm underline self-center transition-colors hover:opacity-80"
            style={{ color: '#7BE3A4' }}
          >
            {t('common.back')}
          </button>
        </div>
      ) : (
        // 'captured' — ambient photo taken, show preview + save button.
        <div className="flex flex-col gap-3">
          {ambientPhoto && (
            <img
              ref={photoRef}
              tabIndex={-1}
              src={ambientPhoto}
              alt={t('scanner.noSignAmbientAlt')}
              className="w-full rounded-lg border border-brand-900/10 object-contain max-h-[55vh] bg-white outline-none"
            />
          )}
          <p className="text-xs text-center" style={{ color: '#A9CFBE' }}>
            {t('scanner.noSignAmbientCaption')}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => {
                setAmbientPhoto(null)
                setAmbientMeta(null)
                setNoSignStage('choosing')
              }}
              className="flex-1 bg-paper-200 hover:bg-paper-300 text-ink-900 font-medium py-3 rounded-xl transition-colors border border-brand-900/10"
            >
              {t('scanner.retake')}
            </button>
            <Button onClick={handleNoSignSave} variant="primary" size="sm" className="flex-1">
              {t('scanner.noSignContinue')}
            </Button>
          </div>
        </div>
      )}

      {/* Ambient-photo hidden inputs — separate from the sign-photo inputs
          so the no-sign and translate flows can't accidentally share a file
          handle via stale state. */}
      <input
        ref={ambientCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleAmbientFile(file, 'camera')
          e.target.value = ''
        }}
      />
      <input
        ref={ambientLibraryRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleAmbientFile(file, 'library')
          e.target.value = ''
        }}
      />


      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) {
            // Real capture — clear the pending flag so the focus-based
            // denied detector never fires, and hide any stale hint.
            cameraPendingRef.current = false
            setCameraDenied(false)
            void handleFile(file, 'camera')
          }
          e.target.value = ''
        }}
      />
      <input
        ref={libraryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleFile(file, 'library')
          e.target.value = ''
        }}
      />
    </div>
  )
}
