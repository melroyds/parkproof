import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { CHAIN_KIND_KEYS, PHOTO_ROLE_KEYS } from '../lib/chain-view'
import { formatInZone } from '../lib/time-format'
import { useAppLanguage } from '../lib/use-app-language'
import { DEFAULT_TIMEZONE, timezoneForCoords } from '../lib/timezone'
import { verifyUrlForLocale } from '../lib/verify-url'
import type { EvidenceFileCheck as Checked, EvidenceFileCheckOptions, FileCheckOutcome } from '../lib/evidence-file-check'
import type { LinkCheck } from '../lib/verify'
import Icon from './Icon'
import BackButton from './ui/BackButton'
import Button from './ui/Button'
import ScreenTitle from './ui/ScreenTitle'

/** The check, loaded on the first file so the app's main chunk doesn't carry the verifier. */
type CheckModule = typeof import('../lib/evidence-file-check')

interface Props {
  /** Back where it was opened from: Home (the /verify link), or About (backViewFor in App). */
  onBack: () => void
  backLabelKey: 'common.backToHome' | 'common.back' | 'common.backToHistory'
  /** Test hook: keys to trust instead of ParkProof's published key. */
  checkOptions?: EvidenceFileCheckOptions
}

type State =
  | { phase: 'idle' }
  | { phase: 'checking'; name: string }
  | { phase: 'done'; name: string; outcome: FileCheckOutcome; mod: CheckModule | null }

/** What each outcome that isn't a result says, in the alert region. */
const PROBLEM_KEYS: Readonly<Record<Exclude<FileCheckOutcome['kind'], 'checked'>, string>> = {
  too_big: 'fileCheck.tooBig',
  pdf: 'fileCheck.isPdf',
  unreadable: 'fileCheck.unreadable',
  unavailable: 'chain.checkUnavailable',
  failed: 'chain.checkFailed',
}

const SAGE = '#A9CFBE'
const MINT = '#7BE3A4'
const AMBER = '#FCD34D'
const GLASS = { background: 'rgba(255,255,255,0.055)' }
/** A file name is the reader's own text: shown as text, and never longer than this. */
const NAME_MAX = 120

/**
 * "Check an evidence file" (design audit F31), the screen /verify's button
 * opens (/app/?check=open), also reached from About. Whoever was given a
 * record's evidence file picks it (or drops it on the screen), and the
 * browser verifier checks it here: each signed part's signature against
 * ParkProof's published key, its place in the chain, and each photo in the
 * file against its signed fingerprint (lib/evidence-file-check.ts). The file
 * isn't uploaded: it is read in this browser, and nothing is sent.
 *
 * The words are the record screen's check's (ChainPanel), except where those
 * say "this device": here they say "this file". A PDF can't be checked here,
 * and the screen says so before and after a pick, with the way to /verify.
 * No welcome screen, no records and no sign-in come first, and the screen
 * keeps nothing: leaving it drops the result.
 */
export default function EvidenceFileCheck({ onBack, backLabelKey, checkOptions }: Props) {
  const { t, i18n } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<State>({ phase: 'idle' })
  // One check at a time: a file picked or dropped while one runs is ignored.
  const busy = useRef(false)
  // A check that ends after the screen has gone lands nowhere.
  const mounted = useRef(true)
  const options = useRef(checkOptions)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const checkFile = async (file: File) => {
    if (busy.current) return
    busy.current = true
    const name = file.name.length > NAME_MAX ? `${file.name.slice(0, NAME_MAX - 1)}…` : file.name
    setState({ phase: 'checking', name })
    let outcome: FileCheckOutcome
    let mod: CheckModule | null = null
    try {
      mod = await import('../lib/evidence-file-check')
      outcome = await mod.checkEvidenceFile(file, options.current)
    } catch (err) {
      console.warn('[file-check] could not check the file:', err)
      outcome = { kind: 'failed' }
    } finally {
      busy.current = false
    }
    if (mounted.current) setState({ phase: 'done', name, outcome, mod })
  }

  const choose = () => {
    if (busy.current) return
    inputRef.current?.click()
  }

  // A file dropped anywhere on the screen is checked, instead of the
  // browser opening it in place of the app.
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    // An array in today's browsers, a DOMStringList in older Safari.
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault()
  }
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    e.preventDefault()
    void checkFile(file)
  }

  const checking = state.phase === 'checking'
  const done = state.phase === 'done' ? state : null
  const result = done && done.outcome.kind === 'checked' && done.mod ? { check: done.outcome.check, mod: done.mod } : null
  const problem = done && done.outcome.kind !== 'checked' ? PROBLEM_KEYS[done.outcome.kind] : null

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full" onDragOver={onDragOver} onDrop={onDrop}>
      <BackButton onClick={onBack}>{t(backLabelKey)}</BackButton>
      <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-1">{t('fileCheck.title')}</ScreenTitle>
      <p className="text-sm leading-relaxed mb-5" style={{ color: SAGE }}>
        {t('fileCheck.intro')}
      </p>

      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        data-testid="evidence-file-input"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void checkFile(file)
        }}
      />
      <Button type="button" onClick={choose} aria-disabled={checking || undefined} className="w-full gap-2">
        <Icon name="check" className="w-5 h-5" strokeWidth={2.5} />
        {checking ? t('chain.checking') : t('fileCheck.choose')}
      </Button>
      <p className="text-xs leading-relaxed mt-3" style={{ color: SAGE }}>
        <Trans
          i18nKey="fileCheck.pdfNote"
          components={{
            // A new tab, as the record screen's link to the same page: an
            // installed app would otherwise leave its own window for it.
            a: (
              <a
                href={verifyUrlForLocale(i18n.language)}
                target="_blank"
                rel="noreferrer"
                className="text-[#7BE3A4] hover:text-paper-50 underline"
              />
            ),
          }}
        />
      </p>

      {/* On the page before their words, so a screen reader reads them out (CLAUDE.md, A11Y-04). */}
      <div role="alert" className="mt-4 empty:mt-0">
        {problem && (
          <p className="text-sm leading-relaxed font-semibold flex items-start gap-2" style={{ color: AMBER }}>
            <Icon name="warning" className="w-4 h-4 mt-0.5 text-amber-300" strokeWidth={2.25} />
            <span>{t(problem)}</span>
          </p>
        )}
      </div>
      <div role="status" className="mt-4 empty:mt-0">
        {result && done && <Summary name={done.name} check={result.check} mod={result.mod} />}
      </div>

      {result && <Details check={result.check} mod={result.mod} />}

      <p className="text-xs leading-relaxed mt-8" style={{ color: SAGE }}>
        {t('chain.intro')}
      </p>
    </div>
  )
}

/** The file's name and the one-line result: what the status region reads out. */
function Summary({ name, check, mod }: { name: string; check: Checked; mod: CheckModule }) {
  const { t } = useTranslation()
  const summary = mod.fileCheckSummary(check)
  const allMatched = summary.key === 'chain.checkValid'
  return (
    <>
      <p className="text-xs break-all" style={{ color: SAGE }}>
        {name}
      </p>
      <p
        className="text-sm leading-relaxed font-semibold mt-1"
        style={{ color: check.overall === 'valid' ? (allMatched ? MINT : SAGE) : check.overall === 'unsigned' ? SAGE : AMBER }}
      >
        {summary.count !== undefined ? t(summary.key, { count: summary.count }) : t(summary.key)}
      </p>
    </>
  )
}

/** One line under a part or a photo, with its icon. */
function Line({ text, tone }: { text: string; tone: 'plain' | 'good' | 'warn' }) {
  return (
    <p className="text-xs leading-relaxed mt-1.5 flex items-start gap-1.5 text-paper-50">
      {tone === 'good' && <Icon name="check" className="w-3.5 h-3.5 mt-px text-[#7BE3A4]" strokeWidth={2.5} />}
      {tone === 'warn' && <Icon name="warning" className="w-3.5 h-3.5 mt-px text-amber-300" strokeWidth={2.25} />}
      <span>{text}</span>
    </p>
  )
}

/** Every signed part with its result, the parts the file says aren't signed, then every photo. */
function Details({ check, mod }: { check: Checked; mod: CheckModule }) {
  const { t } = useTranslation()
  // The record's own zone, from link 0's signed place, as the record screen
  // reads its times (the zone's name is always shown with the time), in the
  // app's language as there (design audit F25).
  const language = useAppLanguage()
  const zone = check.place ? timezoneForCoords(check.place.lat, check.place.lng) : DEFAULT_TIMEZONE
  const time = (iso: string | null) => (iso ? formatInZone(iso, zone, { language }) : '')

  const linkLines = (link: LinkCheck): ReactNode[] => {
    const out: ReactNode[] = []
    if (link.status === 'dev_key') {
      // Its time line already says it is a development key, not ParkProof's.
      out.push(<Line key="time" text={t('chain.devKeySignedAt', { time: time(link.signed_at) })} tone="warn" />)
    } else {
      if (link.status === 'valid') out.push(<Line key="time" text={t('chain.signedAt', { time: time(link.signed_at) })} tone="plain" />)
      out.push(<Line key="result" text={t(mod.fileLinkStatusKey(link))} tone={link.status === 'valid' ? 'good' : 'warn'} />)
    }
    if (link.forked) out.push(<Line key="fork" text={t('verifier.fork')} tone="warn" />)
    return out
  }

  // Signed parts and the parts not signed, by seq; at one seq, signed first.
  const rows = [
    ...check.verification.links.map((link, i) => ({ seq: link.seq, order: 0, key: `link:${link.addendum_id ?? 'link-0'}:${i}`, link })),
    ...check.partsNotSigned.map((part, i) => ({ seq: part.seq, order: 1, key: `part:${i}`, part })),
  ].sort((a, b) => a.seq - b.seq || a.order - b.order)
  const photos = check.verification.photos

  return (
    <>
      <h2 className="text-xs uppercase tracking-widest font-semibold mt-6 mb-2" style={{ color: SAGE }}>
        {t('chain.heading')}
      </h2>
      <ol className="space-y-2">
        {rows.map((row) => (
          <li key={row.key} className="gf-card px-4 py-3" style={GLASS}>
            <p className="text-sm font-display font-bold text-paper-50">
              {t(CHAIN_KIND_KEYS['link' in row ? row.link.kind : row.part.kind])}
            </p>
            {'link' in row ? (
              linkLines(row.link)
            ) : (
              <Line
                text={t(row.part.state === 'pending' ? 'verifier.link.pending' : 'verifier.link.rejected')}
                tone={row.part.state === 'pending' ? 'plain' : 'warn'}
              />
            )}
          </li>
        ))}
      </ol>

      {photos.length + check.unsignedPhotos.length > 0 && (
        <>
          <h2 className="text-xs uppercase tracking-widest font-semibold mt-6 mb-2" style={{ color: SAGE }}>
            {t('chain.photosHeading')}
          </h2>
          <ul className="space-y-2">
            {photos.map((photo) => {
              const status = mod.filePhotoStatus(photo)
              return (
                <li key={`${photo.role}/${photo.sha256}`} className="gf-card px-4 py-3" style={GLASS}>
                  <p className="text-sm font-display font-bold text-paper-50">{t(PHOTO_ROLE_KEYS[photo.role])}</p>
                  <Line
                    text={status.fingerprint !== undefined ? t(status.key, { fingerprint: status.fingerprint }) : t(status.key)}
                    tone={photo.status === 'matches' ? 'good' : photo.status === 'differs' ? 'warn' : 'plain'}
                  />
                </li>
              )
            })}
            {check.unsignedPhotos.map((photo) => (
              <li key={`unsigned/${photo.sha256}`} className="gf-card px-4 py-3" style={GLASS}>
                <p className="text-sm font-display font-bold text-paper-50">{t(PHOTO_ROLE_KEYS[photo.role])}</p>
                <Line text={t(mod.FILE_PHOTO_UNSIGNED_KEY)} tone="warn" />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
