import type { Business } from '@/lib/db.types';

/**
 * The Bizzku wordmark and monogram, from the Brand Kit.
 * The name is custom lettering, so it is always the supplied file, never type.
 * Yellow leads on Bizz Blue; Blue or Midnight sit on light surfaces.
 * The supplied files carry their own 2s clear space.
 */
export type WordmarkTone = 'yellow' | 'blue' | 'midnight' | 'white' | 'black';

const FILES: Record<WordmarkTone, string> = {
  yellow: '/brand/bizzku-yellow.svg',
  blue: '/brand/bizzku-blue.svg',
  midnight: '/brand/bizzku-midnight.svg',
  white: '/brand/bizzku-white.svg',
  black: '/brand/bizzku-black.svg',
};

export function Wordmark({
  tone,
  className = 'h-8 w-auto',
}: {
  tone?: WordmarkTone;
  className?: string;
}) {
  if (tone) {
    return <img src={FILES[tone]} alt="Bizzku" className={className} />;
  }

  return (
    <>
      <img src={FILES.blue} alt="Bizzku" className={`${className} dark:hidden`} />
      <img
        src={FILES.white}
        alt=""
        aria-hidden="true"
        className={`${className} hidden dark:block`}
      />
    </>
  );
}

export function Monogram({ className = 'size-10' }: { className?: string }) {
  return <img src="/brand/bz-blue.svg" alt="" aria-hidden="true" className={className} />;
}

/**
 * The business logo when one is set and the account is on Pro, otherwise the
 * Bizzku wordmark. The logo sits directly on the header, so a transparent
 * file shows the header colour behind it.
 */
export function BusinessLogo({ business, paid }: { business: Business; paid: boolean }) {
  if (!paid || !business.logo_url) return <Wordmark tone="yellow" className="h-7 w-auto" />;

  const height = Math.min(96, Math.max(16, business.logo_size ?? 28));

  return (
    <img
      src={business.logo_url}
      alt={business.name}
      style={{ height }}
      className="inline-block w-auto min-w-0 max-w-[min(60vw,16rem)] object-contain"
    />
  );
}
