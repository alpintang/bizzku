import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { t } from '@/lib/i18n';

/** The logo stays readable for this long before the circle starts to close. */
const MIN_HOLD_MS = 400;
/** Safety net: the splash never blocks the app for longer than this. */
const MAX_HOLD_MS = 2500;
/** The circle close, plus a little slack for the animation end event. */
const CLOSE_MS = 950;

/**
 * The Bizzku splash. A green circle much larger than the screen holds the
 * cream wordmark in the middle. When the app is ready the circle scales down
 * to nothing at the centre, and it clips the wordmark on its way in.
 */
export function Splash({ ready = true }: { ready?: boolean }) {
  const { loading } = useAuth();
  const mountedAt = useRef(0);
  const [phase, setPhase] = useState<'hold' | 'leaving' | 'gone'>('hold');

  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);

  // Start the close when the first session read and the first screen's chunk
  // are both done, but keep the logo on screen for at least MIN_HOLD_MS so the
  // splash is not a flicker.
  useEffect(() => {
    if (loading || !ready) return;
    const waited = Date.now() - mountedAt.current;
    const timer = window.setTimeout(
      () => setPhase((current) => (current === 'hold' ? 'leaving' : current)),
      Math.max(0, MIN_HOLD_MS - waited),
    );
    return () => window.clearTimeout(timer);
  }, [loading, ready]);

  // Never hold the screen, even if the session read hangs. If the splash has
  // already closed, this does nothing: a plain `setPhase('leaving')` here made
  // the overlay come back a second time, about 2.5 s after the page opened.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setPhase((current) => (current === 'hold' ? 'leaving' : current)),
      MAX_HOLD_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  // Remove the overlay once the circle has closed. The timer also covers a
  // reduced-motion user, where the animation is turned off in CSS.
  useEffect(() => {
    if (phase !== 'leaving') return;
    const timer = window.setTimeout(() => setPhase('gone'), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === 'gone') return null;

  return (
    <div
      className="splash-veil"
      data-leaving={phase === 'leaving' ? 'true' : 'false'}
      onAnimationEnd={() => setPhase('gone')}
    >
      <p className="sr-only" role="status">
        {t('common.loading')}
      </p>
      <div className="absolute inset-0 flex items-center justify-center">
        <img src="/brand/bizzku-yellow.svg" alt="" className="h-9 w-auto sm:h-11" />
      </div>
    </div>
  );
}
