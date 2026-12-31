import { MarketingFooter } from './MarketingFooter.tsx';
import { CopyableEmail } from './CopyableEmail.tsx';
import { APP_BASE_URL, assetUrl, routeUrl } from '../../lib/paths.ts';

export function ContactPage() {
  return (
    <main className="flex h-full flex-col overflow-y-auto bg-[#0B0B0C] lowercase">
      <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col px-5 sm:px-8">
        <header className="sticky top-0 z-10 -mx-5 flex h-[64px] items-center justify-between border-b border-white/[0.08] bg-[#0B0B0C]/95 px-5 backdrop-blur sm:-mx-8 sm:px-8">
          <a href={APP_BASE_URL} aria-label="sentcut home" className="inline-flex items-center">
            <img
              src={assetUrl('brand/sentcut-logo-white.svg')}
              alt="sentcut"
              className="h-[22px] w-auto"
            />
          </a>
          <nav aria-label="legal pages" className="flex items-center gap-4 text-[11px]">
            <a href={routeUrl('privacy')} className="text-[#77777E] hover:text-white">
              privacy
            </a>
            <a href={routeUrl('terms')} className="text-[#77777E] hover:text-white">
              terms
            </a>
          </nav>
        </header>
        <article className="py-10 sm:py-14">
          <h1 className="text-[32px] font-medium tracking-[-0.035em] text-white sm:text-[40px]">
            contact
          </h1>
          <div className="mt-5">
            <CopyableEmail linkClassName="text-[14px] text-[#D6D6DA] underline underline-offset-4 hover:text-white" />
          </div>
        </article>
      </div>
      <div className="mt-auto w-full">
        <MarketingFooter showLogo={false} />
      </div>
    </main>
  );
}
