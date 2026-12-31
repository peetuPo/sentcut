import { ArrowUpRight } from '@phosphor-icons/react';
import { APP_BASE_URL, assetUrl, routeUrl } from '../../lib/paths.ts';

export function MarketingFooter({
  showCallToAction = false,
  showLogo = true,
}: {
  showCallToAction?: boolean;
  showLogo?: boolean;
}) {
  return (
    <footer className="mx-auto w-full max-w-[1160px] px-5 sm:px-8">
      {(showLogo || showCallToAction) && (
        <div
          className={`flex flex-col gap-8 py-12 sm:py-16 ${
            showCallToAction
              ? 'lg:flex-row lg:items-center lg:justify-between lg:gap-10'
              : 'items-center'
          }`}
        >
          {showLogo && (
            <a
              href={APP_BASE_URL}
              aria-label="sentcut home"
              className={showCallToAction ? 'order-2 lg:order-1' : 'flex w-full justify-center'}
            >
              <img
                src={assetUrl('brand/sentcut-logo-white.svg')}
                alt="sentcut"
                className={
                  showCallToAction
                    ? 'w-[min(88vw,640px)] lg:w-[min(55vw,640px)]'
                    : 'w-[min(70vw,420px)]'
                }
              />
            </a>
          )}
          {showCallToAction && (
            <div className="order-1 self-center text-center lg:order-2 lg:max-w-[420px] lg:flex-1 lg:self-end lg:text-right">
              <h2 className="text-[36px] font-medium tracking-[-0.045em] text-white sm:text-[48px]">
                got a story?
              </h2>
              <p className="mt-3 text-[14px] text-[#A2A2A8] sm:text-[16px]">
                turn it into your next post.
              </p>
              <a
                href={routeUrl('signup')}
                className="mt-7 inline-flex h-[44px] items-center gap-2 rounded-[6px] bg-[#F2F2F3] px-5 text-[13px] font-medium text-[#101012] transition-colors hover:bg-white"
              >
                make your first video
                <ArrowUpRight size={15} weight="bold" />
              </a>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-row items-center justify-between gap-3 border-t border-white/[0.08] py-5 text-[10px] text-[#77777E] sm:text-[11px]">
        <span className="shrink-0 whitespace-nowrap">sentcut · helsinki, finland</span>
        <nav aria-label="legal" className="flex shrink-0 flex-nowrap items-center gap-x-3 sm:gap-x-5">
          <a href={routeUrl('privacy')} target="_blank" rel="noopener" className="whitespace-nowrap hover:text-white">
            privacy
          </a>
          <a href={routeUrl('terms')} target="_blank" rel="noopener" className="whitespace-nowrap hover:text-white">
            terms
          </a>
          <a href={routeUrl('contact')} className="whitespace-nowrap hover:text-white">
            contact
          </a>
        </nav>
      </div>
    </footer>
  );
}
