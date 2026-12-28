import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  confirmForgotPassword,
  confirmSignUp,
  forgotPassword,
  resendConfirmationCode,
  signIn,
  signUp,
} from '../lib/auth'
import { federationConfigured, redirectToProvider } from '../lib/federated-auth'
import { useAuth } from '../lib/use-auth'
import { useScreenTitleFocus } from '../lib/use-focus-after-change'
import BrandMark from './BrandMark'
import Button from './ui/Button'
import BackButton from './ui/BackButton'
import Alert from './ui/Alert'
import Input from './ui/Input'
import { HIT_AREA_44 } from './ui/hit-area'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  onDone: () => void
  onCancel: () => void
}

type Stage =
  | { name: 'sign-in' }
  | { name: 'sign-up' }
  | { name: 'verify'; email: string; password: string | null }
  | { name: 'forgot' }
  | { name: 'reset'; email: string }

/** Each stage's title: the screen's h1 and the page's title (ScreenTitle). */
const STAGE_TITLE_KEYS: Record<Stage['name'], string> = {
  'sign-in': 'auth.signInHeader',
  'sign-up': 'auth.signUpHeader',
  verify: 'auth.verifyHeader',
  forgot: 'auth.forgotHeader',
  reset: 'auth.resetHeader',
}

export default function AuthFlow({ onDone, onCancel }: Props) {
  const { t } = useTranslation()
  const { refresh } = useAuth()
  const [stage, setStage] = useState<Stage>({ name: 'sign-in' })
  useScreenTitleFocus(stage.name)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const resetForms = () => {
    setError(null)
    setInfo(null)
    setBusy(false)
  }

  const goTo = (next: Stage) => {
    resetForms()
    setCode('')
    setStage(next)
  }

  // Map raw Cognito exceptions to friendly, translated copy. The error name may
  // live on err.name, err.__type, or be embedded in err.message.
  const friendlyError = (err: unknown): string => {
    const name = err instanceof Error ? err.name : ''
    const type =
      typeof err === 'object' && err !== null && '__type' in err
        ? String((err as { __type?: unknown }).__type ?? '')
        : ''
    const message = err instanceof Error ? err.message : String(err)
    const haystack = `${name} ${type} ${message}`

    if (/NotAuthorizedException/i.test(haystack)) return t('auth.errWrongCredentials')
    if (/UsernameExistsException/i.test(haystack)) return t('auth.errAccountExists')
    if (/LimitExceededException|TooManyRequestsException/i.test(haystack))
      return t('auth.errTooManyAttempts')
    if (/CodeMismatchException/i.test(haystack)) return t('auth.errCodeMismatch')
    if (/ExpiredCodeException/i.test(haystack)) return t('auth.errCodeExpired')
    if (/UserNotFoundException/i.test(haystack)) return t('auth.errUserNotFound')
    return t('auth.errGeneric')
  }

  // While one is under way, its button keeps focus (aria-disabled, audit
  // A11Y-05) and Enter in a field can still submit: each handler ignores it.
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await signIn(email.trim(), password)
      await refresh()
      onDone()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const errName = err instanceof Error ? err.name : ''
      if (/not confirmed|UserNotConfirmedException/i.test(`${errName} ${msg}`)) {
        // Resume the verify flow if they signed up but never verified.
        setInfo(t('auth.needVerifyFirst'))
        setStage({ name: 'verify', email: email.trim(), password })
      } else {
        setError(friendlyError(err))
      }
    } finally {
      setBusy(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await signUp(email.trim(), password)
      setInfo(t('auth.accountCreated'))
      setStage({ name: 'verify', email: email.trim(), password })
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (stage.name !== 'verify' || busy) return
    setBusy(true)
    setError(null)
    try {
      await confirmSignUp(stage.email, code.trim())
      // Auto-sign-in if we still have the password from the sign-up form.
      if (stage.password) {
        await signIn(stage.email, stage.password)
        await refresh()
        onDone()
      } else {
        setInfo(t('auth.emailVerified'))
        setStage({ name: 'sign-in' })
        setPassword('')
      }
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleResend = async () => {
    if (stage.name !== 'verify' || busy) return
    setBusy(true)
    setError(null)
    try {
      await resendConfirmationCode(stage.email)
      setInfo(t('auth.codeResent'))
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await forgotPassword(email.trim())
      setInfo(t('auth.resetCodeSent'))
      setStage({ name: 'reset', email: email.trim() })
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    if (stage.name !== 'reset' || busy) return
    setBusy(true)
    setError(null)
    try {
      await confirmForgotPassword(stage.email, code.trim(), newPassword)
      setInfo(t('auth.passwordReset'))
      setStage({ name: 'sign-in' })
      setPassword('')
      setNewPassword('')
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onCancel}>{t('common.back')}</BackButton>

      <div className="flex items-center gap-3 mb-1">
        <BrandMark className="w-10 h-10" />
        <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50">{t(STAGE_TITLE_KEYS[stage.name])}</ScreenTitle>
      </div>
      <p className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {stage.name === 'sign-up' && t('auth.signUpIntro')}
        {stage.name === 'sign-in' && t('auth.signInIntro')}
        {stage.name === 'verify' && t('auth.verifyIntro', { email: stage.email })}
        {stage.name === 'forgot' && t('auth.forgotIntro')}
        {stage.name === 'reset' && t('auth.resetIntro')}
      </p>

      {info && (
        <Alert variant="info" role="status" className="mb-4">
          {info}
        </Alert>
      )}
      {error && (
        <Alert variant="notice" role="alert" id="auth-error" className="mb-4 break-words">
          {error}
        </Alert>
      )}

      {(stage.name === 'sign-in' || stage.name === 'sign-up') && federationConfigured() && (
        <div className="flex flex-col gap-2 mb-5">
          <button
            type="button"
            onClick={() => redirectToProvider('SignInWithApple')}
            className="w-full bg-ink-900 hover:bg-ink-800 text-white font-semibold py-3 rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2"
          >
            <span aria-hidden></span>
            {t('auth.continueWithApple')}
          </button>
          <button
            type="button"
            onClick={() => redirectToProvider('Google')}
            className="w-full bg-white hover:bg-paper-100 border border-paper-300 text-ink-900 font-semibold py-3 rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2"
          >
            {t('auth.continueWithGoogle')}
          </button>
          <div className="flex items-center gap-3 my-2 text-xs" style={{ color: '#A9CFBE' }}>
            <div className="flex-1 h-px bg-white/10" />
            <span>{t('auth.orDivider')}</span>
            <div className="flex-1 h-px bg-white/10" />
          </div>
        </div>
      )}

      {(stage.name === 'sign-in' || stage.name === 'sign-up') && (
        <form
          onSubmit={stage.name === 'sign-in' ? handleSignIn : handleSignUp}
          className="flex flex-col gap-3"
        >
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.email')}
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1"
            />
          </label>
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.password')}
            <Input
              type="password"
              autoComplete={stage.name === 'sign-up' ? 'new-password' : 'current-password'}
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1"
            />
            {stage.name === 'sign-up' && (
              <span className="block mt-1 text-xs font-normal" style={{ color: '#A9CFBE' }}>
                {t('auth.passwordHelp')}
              </span>
            )}
          </label>
          <Button
            type="submit"
            aria-disabled={busy}
            variant="primary"
            size="sm"
            className="mt-2"
          >
            {busy
              ? stage.name === 'sign-in'
                ? t('auth.signingIn')
                : t('auth.creatingAccount')
              : stage.name === 'sign-in'
                ? t('auth.signInBtn')
                : t('auth.createAccountBtn')}
          </Button>
        </form>
      )}

      {stage.name === 'verify' && (
        <form onSubmit={handleVerify} className="flex flex-col gap-3">
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.verificationCode')}
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1 font-mono tracking-widest"
            />
          </label>
          {/* Button's sm size is 40 px tall: HIT_AREA_44 makes the tap area
              44 px without changing the button. The same for the forgot and
              reset forms' buttons below. The sign-in form's primary button
              can't take it: its chamfer clips anything past its edge. */}
          <Button
            type="submit"
            aria-disabled={busy}
            variant="secondary"
            size="sm"
            className={HIT_AREA_44}
          >
            {busy ? t('auth.verifying') : t('auth.verifyBtn')}
          </Button>
          {/* A 44 px box. Its margins take back most of the padding: the
              text sits 16 px under Verify, and the links below 24 px
              under the text. */}
          <button
            type="button"
            onClick={handleResend}
            aria-disabled={busy}
            className="text-sm text-[#7BE3A4] hover:text-paper-50 aria-disabled:opacity-50 underline self-center min-h-[44px] inline-flex items-center p-3 -mt-2 -mb-3"
          >
            {t('auth.resendCode')}
          </button>
        </form>
      )}

      {stage.name === 'forgot' && (
        <form onSubmit={handleForgot} className="flex flex-col gap-3">
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.email')}
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1"
            />
          </label>
          <Button
            type="submit"
            aria-disabled={busy}
            variant="secondary"
            size="sm"
            className={HIT_AREA_44}
          >
            {busy ? t('auth.sending') : t('auth.sendResetCode')}
          </Button>
        </form>
      )}

      {stage.name === 'reset' && (
        <form onSubmit={handleReset} className="flex flex-col gap-3">
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.codeFromEmail')}
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1 font-mono tracking-widest"
            />
          </label>
          <label className="text-sm font-semibold text-paper-50">
            {t('auth.newPassword')}
            <Input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'auth-error' : undefined}
              className="mt-1"
            />
          </label>
          <Button
            type="submit"
            aria-disabled={busy}
            variant="secondary"
            size="sm"
            className={HIT_AREA_44}
          >
            {busy ? t('auth.saving') : t('auth.resetPasswordBtn')}
          </Button>
        </form>
      )}

      {/* Bottom links, each a 44 px box, the text 24 px under the form
          (mt-3 plus 12 px). The boxes take real space rather than negative
          margins, so when the sign-in pair wraps its two lines can't overlap. */}
      <div className="mt-3 text-center text-sm" style={{ color: '#A9CFBE' }}>
        {stage.name === 'sign-in' && (
          <>
            <button onClick={() => goTo({ name: 'sign-up' })} className="min-h-[44px] inline-flex items-center text-[#7BE3A4] hover:text-paper-50 underline">
              {t('auth.noAccount')}
            </button>
            <span className="mx-2" aria-hidden="true">·</span>
            <button onClick={() => goTo({ name: 'forgot' })} className="min-h-[44px] inline-flex items-center text-[#7BE3A4] hover:text-paper-50 underline">
              {t('auth.forgotPasswordLink')}
            </button>
          </>
        )}
        {stage.name === 'sign-up' && (
          <button onClick={() => goTo({ name: 'sign-in' })} className="min-h-[44px] inline-flex items-center text-[#7BE3A4] hover:text-paper-50 underline">
            {t('auth.haveAccount')}
          </button>
        )}
        {(stage.name === 'forgot' || stage.name === 'reset' || stage.name === 'verify') && (
          <button onClick={() => goTo({ name: 'sign-in' })} className="min-h-[44px] inline-flex items-center text-[#7BE3A4] hover:text-paper-50 underline">
            {t('auth.backToSignIn')}
          </button>
        )}
      </div>

      <p className="mt-auto pt-8 text-xs text-center leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('auth.footer')}
      </p>
    </div>
  )
}
