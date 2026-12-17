import { useEffect, useRef, useState } from 'react';

/**
 * A loading placeholder block.
 * The shimmer comes from `.skeleton` in `src/styles/index.css`.
 */
export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton rounded-lg ${className}`} />;
}

/** Rows that stand in for a list while it loads. */
export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-16 w-full" />
      ))}
    </div>
  );
}

/** Cards that stand in for a grid while it loads. */
export function SkeletonTiles({ tiles = 6 }: { tiles?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
      aria-hidden="true"
    >
      {Array.from({ length: tiles }, (_, index) => (
        <Skeleton key={index} className="h-24 w-full rounded-2xl" />
      ))}
    </div>
  );
}

/**
 * True when the screen should show a skeleton.
 * A load that finishes in under 150 ms shows content straight away.
 * A skeleton that does appear stays for at least one second, so it never flickers.
 */
export function useSkeleton(loading: boolean, delay = 150, hold = 1000): boolean {
  const [show, setShow] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (loading) {
      const timer = window.setTimeout(() => {
        shownAt.current = Date.now();
        setShow(true);
      }, delay);
      return () => window.clearTimeout(timer);
    }

    const wait = shownAt.current ? Math.max(0, hold - (Date.now() - shownAt.current)) : 0;
    const timer = window.setTimeout(() => setShow(false), wait);
    return () => window.clearTimeout(timer);
  }, [loading, delay, hold]);

  return show;
}
