import { MarketingFooter } from './MarketingFooter.tsx';
import { CopyableEmail } from './CopyableEmail.tsx';
import { APP_BASE_URL, assetUrl, routeUrl } from '../../lib/paths.ts';

type LegalKind = 'privacy' | 'terms';

interface LegalPageProps {
  kind: LegalKind;
}

const paragraphClass = 'mt-3 text-[13px] leading-6 text-[#A2A2A8]';
const sectionClass = 'mt-9';

function PrivacyPolicy() {
  return (
    <>
      <p className={paragraphClass}>
        This notice explains how Sentcut handles information when you use the Sentcut website and
        video editor. Sentcut is operated from Helsinki, Finland. For privacy questions or requests,
        email <CopyableEmail linkClassName="text-[#E7E7E9] underline" />.
      </p>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Information we handle</h2>
        <p className={paragraphClass}>
          When you create an account, we process your email address and account identifier. If you
          sign in with Google, Google provides the account details needed to authenticate you.
        </p>
        <p className={paragraphClass}>
          Projects can contain titles, scripts, character names, message text, voice choices,
          acting directions, timing, editing settings and export preferences. When you request
          text-to-speech, the text and voice-generation settings needed for that request are sent to
          <a
            className="text-[#E7E7E9] underline"
            href="https://inworld.ai/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            {' '}Inworld AI
          </a>
          . Generated audio is returned to Sentcut for use in your project.
        </p>
        <p className={paragraphClass}>
          Media you upload is stored in this browser for local editing. Account projects and
          associated records are stored using Supabase. Your browser also keeps necessary sign-in
          session data, project layout preferences and temporary settings-copy data. If you contact
          support, we process the details you choose to send.
        </p>
        <p className={paragraphClass}>
          If you subscribe, Stripe processes your billing details and payment method. Sentcut
          receives subscription status and related billing records, but does not store your full
          payment card details.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">How information is used</h2>
        <p className={paragraphClass}>
          We use information to provide sign-in, save and restore projects, generate requested
          audio, render and export videos, maintain security, troubleshoot failures and respond to
          support requests. We do not currently use the service for targeted advertising or
          behavioral analytics.
        </p>
        <p className={paragraphClass}>
          Information is shared only with service providers needed to operate authentication,
          cloud storage, application hosting, voice generation and subscription payments, and when
          disclosure is required by law or needed to protect the service and its users. Providers
          process information under their own terms and privacy practices. See the{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://supabase.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Supabase privacy notice
          </a>{' '}
          and{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://inworld.ai/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Inworld AI privacy notice
          </a>
          , and{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://stripe.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Stripe privacy policy
          </a>
          .
        </p>
        <p className={paragraphClass}>
          We use reasonable technical and organizational measures to protect information. No
          internet service or storage system can be guaranteed completely secure.
        </p>
        <p className={paragraphClass}>
          Sentcut currently loads its interface font from Google Fonts. Your browser requests those
          font files directly from Google, which may receive technical request data such as your IP
          address and browser details. See{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google’s privacy information
          </a>
          .
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Storage, retention and deletion</h2>
        <p className={paragraphClass}>
          Local projects and uploaded media remain in the browser where they were created until
          removed by you or cleared from that browser. They are not automatically erased from
          another device when you delete local data here.
        </p>
        <p className={paragraphClass}>
          You can request deletion of a signed-in account from Account settings. The deletion flow
          removes the account and associated cloud records and stored files, and clears Sentcut
          project and media data in the current browser. Backups maintained by infrastructure
          providers may persist for their ordinary backup-retention period. Deleting your Sentcut
          account may not delete information held separately by third-party services; contact those
          providers directly about their data.
        </p>
        <p className={paragraphClass}>
          If you cannot access your account, contact{' '}
          <CopyableEmail linkClassName="text-[#E7E7E9] underline" />{' '}
          from the account email and describe your request.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Your choices and rights</h2>
        <p className={paragraphClass}>
          Depending on your location and applicable law, you may have the right to access, correct,
          delete, restrict or receive a copy of personal information, and to object to certain
          processing. You may also complain to your local data protection authority. In Finland,
          the supervisory authority is the{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://tietosuoja.fi/en/home"
            target="_blank"
            rel="noopener noreferrer"
          >
            Office of the Data Protection Ombudsman
          </a>
          .
        </p>
        <p className={paragraphClass}>
          Some service providers may process information outside the European Economic Area. Where
          required, applicable safeguards are used for international transfers. Contact us for
          further information about the providers involved in a particular feature.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Changes to this notice</h2>
        <p className={paragraphClass}>
          We may update this notice as Sentcut changes. The current version will be published on
          this page. Material changes will be highlighted in the product where appropriate.
        </p>
      </section>
    </>
  );
}

function TermsOfService() {
  return (
    <>
      <p className={paragraphClass}>
        These terms apply to your use of Sentcut, a video-editing service operated from Helsinki,
        Finland. By using Sentcut, you agree to these terms. If you do not agree, do not use the
        service. Questions: <CopyableEmail linkClassName="text-[#E7E7E9] underline" />.
      </p>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Using Sentcut</h2>
        <p className={paragraphClass}>
          You must use Sentcut lawfully, keep your sign-in credentials secure and provide accurate
          account information. You are responsible for activity under your account and for
          maintaining copies of important work.
        </p>
        <p className={paragraphClass}>
          Do not misuse the service, interfere with its operation, attempt unauthorized access, or
          upload content that is unlawful, harmful, deceptive or infringes another person’s rights.
          We may restrict access when reasonably necessary to protect users, comply with law or
          address misuse.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Your content</h2>
        <p className={paragraphClass}>
          You retain your rights in scripts, media and other content you provide. You give Sentcut
          permission to host, process, reproduce and transmit that content only as needed to operate
          the features you use, including saving projects, generating requested speech and creating
          exports. You are responsible for having the rights and permissions needed for your
          content, voices, music and other materials.
        </p>
        <p className={paragraphClass}>
          Voice generation and other connected services may have separate terms and usage
          restrictions. You are responsible for reviewing and following those rules, and for
          obtaining any consent required to use a person’s name, voice or likeness. Sentcut uses
          Supabase for hosted application services and Inworld AI for voice generation; see the{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://supabase.com/terms"
            target="_blank"
            rel="noopener noreferrer"
          >
            Supabase terms
          </a>{' '}
          and{' '}
          <a
            className="text-[#E7E7E9] underline"
            href="https://inworld.ai/terms"
            target="_blank"
            rel="noopener noreferrer"
          >
            Inworld AI terms
          </a>
          .
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Exports and third-party platforms</h2>
        <p className={paragraphClass}>
          You are responsible for reviewing exported videos before sharing them and for complying
          with the rules of any platform where you publish them.
        </p>
        <p className={paragraphClass}>
          Sentcut Pro is a recurring subscription billed through Stripe. The price, billing
          interval and trial length are shown before checkout. After the 7-day free trial, the
          subscription renews automatically and Stripe charges the payment method on file for each
          billing period until you cancel. You can manage or cancel your subscription in account
          settings. Cancellation takes effect immediately and ends access to the paid editor.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Availability and changes</h2>
        <p className={paragraphClass}>
          We work to keep Sentcut available and your projects intact, but the service may be
          interrupted, changed or discontinued. Features may depend on third-party services and
          browser capabilities. We may update these terms; continued use after an update takes
          effect means you accept the revised terms, except where applicable law requires another
          process.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Disclaimers and liability</h2>
        <p className={paragraphClass}>
          Sentcut is provided as available. To the extent permitted by law, we do not promise that
          the service will be uninterrupted, error-free or suitable for every purpose. Nothing in
          these terms excludes rights or remedies that cannot lawfully be excluded.
        </p>
        <p className={paragraphClass}>
          To the extent permitted by applicable law, Sentcut is not liable for indirect or
          consequential loss, lost profits, or loss of data that could reasonably have been backed
          up. These terms do not limit liability where such limitation is prohibited by law.
        </p>
      </section>

      <section className={sectionClass}>
        <h2 className="text-[16px] font-medium text-white">Governing law and contact</h2>
        <p className={paragraphClass}>
          These terms are governed by the laws of Finland, without limiting any mandatory consumer
          protections that apply where you live. Disputes are subject to the competent courts,
          without affecting non-waivable consumer rights. Sentcut is operated from Helsinki,
          Finland. Contact <CopyableEmail linkClassName="text-[#E7E7E9] underline" />.
        </p>
      </section>
    </>
  );
}

export function LegalPage({ kind }: LegalPageProps) {
  const title = kind === 'privacy' ? 'Privacy policy' : 'Terms of service';
  return (
    <main className="h-full overflow-y-auto bg-[#0B0B0C] lowercase">
      <div className="mx-auto max-w-[760px] px-5 pb-16 sm:px-8">
        <header className="sticky top-0 z-10 -mx-5 flex h-[64px] items-center justify-between border-b border-white/[0.08] bg-[#0B0B0C]/95 px-5 backdrop-blur sm:-mx-8 sm:px-8">
          <a href={APP_BASE_URL} aria-label="sentcut home" className="inline-flex items-center">
            <img
              src={assetUrl('brand/sentcut-logo-white.svg')}
              alt="sentcut"
              className="h-[22px] w-auto"
            />
          </a>
          <nav aria-label="legal pages" className="flex items-center gap-4 text-[11px]">
            <a
              href={routeUrl('privacy')}
              aria-current={kind === 'privacy' ? 'page' : undefined}
              className={kind === 'privacy' ? 'text-white' : 'text-[#77777E] hover:text-white'}
            >
              privacy
            </a>
            <a
              href={routeUrl('terms')}
              aria-current={kind === 'terms' ? 'page' : undefined}
              className={kind === 'terms' ? 'text-white' : 'text-[#77777E] hover:text-white'}
            >
              terms
            </a>
          </nav>
        </header>
        <article className="py-10 sm:py-14">
          <p className="text-[11px] tracking-[0.16em] text-[#77777E]">sentcut · helsinki, finland</p>
          <h1 className="mt-3 text-[32px] font-medium tracking-[-0.035em] text-white sm:text-[40px]">
            {title}
          </h1>
          <p className="mt-2 text-[11px] text-[#77777E]">Last updated: 31 December 2026</p>
          {kind === 'privacy' ? <PrivacyPolicy /> : <TermsOfService />}
        </article>
      </div>
      <MarketingFooter />
    </main>
  );
}
