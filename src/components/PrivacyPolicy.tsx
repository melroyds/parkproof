import { Trans, useTranslation } from 'react-i18next'
import { verifyUrlForLocale } from '../lib/verify-url'
import { privacyLastUpdatedLabel } from '../lib/privacy-version'
import BackButton from './ui/BackButton'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  onBack: () => void
}

/**
 * Plain-English privacy policy, in-app. Renders the same content whether
 * the user is signed in or not (anonymous mode still uses Claude + Nominatim).
 *
 * Update when the data flow changes — this is the source of truth users see,
 * not a separate marketing page.
 */
export default function PrivacyPolicy({ onBack }: Props) {
  const { t, i18n } = useTranslation()
  const verifyHref = verifyUrlForLocale(i18n.language)
  // The day the policy's text last changed, never today's date, in the
  // app's language (design audit F25).
  const formattedDate = privacyLastUpdatedLabel(i18n.resolvedLanguage ?? i18n.language)

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-2xl mx-auto w-full">
      <BackButton onClick={onBack}>
        {t('common.back')}
      </BackButton>

      <ScreenTitle className="font-display text-3xl font-extrabold text-paper-50 mb-1">{t('privacy.header')}</ScreenTitle>
      <p className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>
        {t('privacy.lastUpdated', { date: formattedDate })}
      </p>

      <article className="prose space-y-4 text-sm leading-relaxed" style={{ color: '#D7E8DF' }}>
        <Section title={t('privacy.anonymousHeader')}>
          <p>{t('privacy.anonymousIntro')}</p>
          <p>{t('privacy.anonymousThings')}</p>
          <ul className="list-disc pl-6 space-y-1">
            {/* What the AI is sent (T4 item 8): with each scan, the photo,
                its location and the saved permit types; and fine notice
                photos (the appeal draft now, the notice lookup in T8). */}
            {/* With each scan and re-check, the app's language goes too
                (design audit F4), so the reading's questions and notes can
                come back in it. On its own line in the same item, so no
                language needs a space it doesn't use between sentences.
                Each sentence is an element of its own, so either can be
                found whole (the e2e suite's E10 finds the first). */}
            <li>
              <span>
                <Trans i18nKey="privacy.anonymousAnthropic" components={{ strong: <strong /> }} />
              </span>
              <span className="block mt-1">{t('privacy.anonymousScanLanguage')}</span>
            </li>
            <li>
              <Trans i18nKey="privacy.anonymousFineNotice" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.anonymousNominatim" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.anonymousCloudwatch" components={{ strong: <strong /> }} />
            </li>
            {/* Push reminders: their text can mention a permit time (T4 item 6). */}
            <li>
              <Trans i18nKey="privacy.anonymousPush" components={{ strong: <strong /> }} />
            </li>
            {/* Weekly reminders by push (T5b) stay on the server while they
                are on, unlike a record's reminders above, which go once sent. */}
            <li>
              <Trans i18nKey="privacy.anonymousWeeklyPush" components={{ strong: <strong /> }} />
            </li>
          </ul>
          {/* A permit used for a park stays with its record (T4 item 6, N3). */}
          <p>
            <Trans i18nKey="privacy.anonymousPermits" components={{ strong: <strong /> }} />
          </p>
        </Section>

        <Section title={t('privacy.signedInHeader')}>
          <p>{t('privacy.signedInIntro')}</p>
          <p>{t('privacy.signedInThings')}</p>
          <ul className="list-disc pl-6 space-y-1">
            <li>
              <Trans i18nKey="privacy.signedInEmail" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.signedInSessions" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.signedInPermits" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.signedInPhotos" components={{ strong: <strong /> }} />
            </li>
          </ul>
        </Section>

        <Section title={t('privacy.federationHeader')}>
          <p>{t('privacy.federationCopy1')}</p>
          <p>{t('privacy.federationCopy2')}</p>
          <p>
            <Trans
              i18nKey="privacy.federationCopy3"
              // Two named link components — Trans replaces <apple>…</apple>
              // and <google>…</google> in the translated string with these
              // anchor elements. Lets the JSON copy carry inline links
              // without each locale needing different markup.
              components={{
                apple: (
                  <a
                    href="https://account.apple.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#7BE3A4] hover:text-paper-50 underline"
                  />
                ),
                google: (
                  <a
                    href="https://myaccount.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#7BE3A4] hover:text-paper-50 underline"
                  />
                ),
              }}
            />
          </p>
        </Section>

        <Section title={t('privacy.locationHeader')}>
          <p>
            <Trans i18nKey="privacy.locationCopy" components={{ strong: <strong /> }} />
          </p>
        </Section>

        <Section title={t('privacy.dontHeader')}>
          <ul className="list-disc pl-6 space-y-1">
            <li>{t('privacy.dontSell')}</li>
            <li>{t('privacy.dontShare')}</li>
            <li>{t('privacy.dontAds')}</li>
            <li>{t('privacy.dontTrack')}</li>
            <li>{t('privacy.dontFingerprint')}</li>
          </ul>
        </Section>

        <Section title={t('privacy.rightsHeader')}>
          <p>{t('privacy.rightsSignedIn')}</p>
          <ul className="list-disc pl-6 space-y-1">
            <li>
              <Trans i18nKey="privacy.rightsExport" components={{ strong: <strong /> }} />
            </li>
            <li>
              <Trans i18nKey="privacy.rightsDelete" components={{ strong: <strong /> }} />
            </li>
            <li>{t('privacy.rightsDeleteOtherDevices')}</li>
            {/* What a record's delete keeps: its tombstone on the server
                ("Deleted records" in lambda/cloud-sync.js), so the driver's
                other devices remove it too. */}
            <li>{t('privacy.rightsDeletedRecords')}</li>
            <li>
              <Trans i18nKey="privacy.rightsCorrect" components={{ strong: <strong /> }} />
            </li>
          </ul>
          <p>{t('privacy.rightsAnonymous')}</p>
        </Section>

        <Section title={t('privacy.photosHeader')}>
          <p>{t('privacy.photosCopy')}</p>
        </Section>

        <Section title={t('privacy.signingHeader')}>
          <p>
            <Trans
              i18nKey="privacy.signingCopy"
              components={{
                // PEM lives at site ROOT (/parkproof-public-key.pem),
                // not under /app/. The deploy.sh layering step copies
                // it into dist/ alongside the marketing landing so the
                // canonical URL referenced in the PDF + /verify page
                // resolves correctly.
                a: (
                  <a
                    href="/parkproof-public-key.pem"
                    className="text-[#7BE3A4] hover:text-paper-50 underline break-all"
                  />
                ),
                code: <code className="font-mono text-xs" />,
              }}
            />
          </p>
          {/* A link on its own line, so a 44 px target: py-3 -my-3 keep the line its own height. */}
          <p className="mt-3">
            <a
              href={verifyHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] inline-flex items-center py-3 -my-3 text-[#7BE3A4] hover:text-paper-50 underline font-medium"
            >
              {t('privacy.verifyLinkLabel')}
            </a>
          </p>
        </Section>

        <Section title={t('privacy.contactHeader')}>
          <p>
            <Trans
              i18nKey="privacy.contactCopy"
              components={{
                a: <a href="mailto:hello@parkproof.com.au" className="text-[#7BE3A4] underline" />,
              }}
            />
          </p>
          <p>
            <Trans
              i18nKey="privacy.complaintCopy"
              components={{
                a: (
                  <a
                    href="https://www.oaic.gov.au/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#7BE3A4] underline"
                  />
                ),
              }}
            />
          </p>
        </Section>
      </article>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-lg font-bold text-paper-50 mb-2 mt-6 first:mt-0">
        {title}
      </h3>
      <div className="space-y-2">{children}</div>
    </section>
  )
}
