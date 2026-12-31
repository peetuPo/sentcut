import { assetUrl } from '../../lib/paths.ts';

interface HeroShowcaseProps {
  className?: string;
}

export function HeroShowcase({
  className = 'relative mx-auto h-[380px] w-full max-w-[900px] sm:h-[560px] md:h-[680px]',
}: HeroShowcaseProps) {
  const imageFade = {
    maskImage: 'linear-gradient(to bottom, #000 0%, #000 62%, transparent 100%)',
    WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, #000 62%, transparent 100%)',
    boxShadow: '0 28px 48px rgba(0,0,0,0.58), 0 0 22px rgba(180,190,210,0.13)',
  };

  return (
    <div className={className}>
      <div className="absolute inset-0">
        <img
          src={assetUrl('brand/landing-chat-dark.png')}
          alt="dark chat-style video scene over a block-built game background"
          className="absolute left-[14%] top-[5%] z-10 w-[44%] rounded-[12px] drop-shadow-[0_24px_32px_rgba(0,0,0,0.45)] sm:left-[20%] sm:w-[36%]"
          style={{ ...imageFade, transform: 'rotate(-8deg)' }}
        />
        <img
          src={assetUrl('brand/landing-chat-light.png')}
          alt="light chat-style video scene over a block-built game background"
          className="absolute right-[12%] top-[17%] z-20 w-[44%] rounded-[12px] drop-shadow-[0_28px_40px_rgba(0,0,0,0.5)] sm:right-[20%] sm:w-[36%]"
          style={{ ...imageFade, transform: 'rotate(9deg)' }}
        />
      </div>
    </div>
  );
}
