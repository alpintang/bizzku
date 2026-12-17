import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { RiAccountCircleLine, RiLogoutBoxLine, RiPriceTag3Line } from '@remixicon/react';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { initials, readProfile } from '@/lib/account';
import { t } from '@/lib/i18n';

/**
 * The picture beside the theme button. Its code opens a small menu with the
 * account, the plans and the way out.
 */
export function AccountMenu() {
  const { session } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  // Where the menu lands on screen. It is fixed to the viewport, so a narrow
  // header that wraps to a second row can never push it off the page.
  const [spot, setSpot] = useState({ top: 0, right: 12 });
  // A move to another screen closes the menu, without an effect.
  const [shownPath, setShownPath] = useState(pathname);
  const root = useRef<HTMLDivElement>(null);
  const avatar = useRef<HTMLButtonElement>(null);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = avatar.current?.getBoundingClientRect();
    if (!rect) return;
    // Sit under the picture, but never past the page edge.
    const width = Math.min(224, window.innerWidth - 24);
    const right = Math.min(
      Math.max(12, Math.round(window.innerWidth - rect.right)),
      Math.round(window.innerWidth - width - 12),
    );
    setSpot({ top: Math.round(rect.bottom + 8), right });
    setOpen(true);
  };

  if (pathname !== shownPath) {
    setShownPath(pathname);
    setOpen(false);
  }

  const profile = readProfile(session?.user ?? null);
  const email = session?.user.email ?? '';

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    // A fixed menu does not follow the button, so a scroll or a resize closes it.
    const onMove = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  const signOut = async () => {
    setOpen(false);
    await supabase.auth.signOut();
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={avatar}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('account.menuLabel')}
        onClick={toggle}
        className="cta cta-enter flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
      >
        {profile.avatarUrl ? (
          <img
            src={profile.avatarUrl}
            alt=""
            width={44}
            height={44}
            className="h-11 w-11 rounded-full border border-cream/40 object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-cream/20 text-sm font-bold text-cream"
          >
            {initials(profile.name, email)}
          </span>
        )}
      </button>

      {open ? (
        <div
          role="menu"
          style={{ top: spot.top, right: spot.right }}
          className="fixed z-50 flex w-56 max-w-[calc(100vw-1.5rem)] flex-col gap-0.5 rounded-xl border border-line bg-cream p-1.5 text-ink shadow-xl dark:border-night-line dark:bg-night-soft dark:text-cream"
        >
          <div className="flex flex-col px-3 py-2">
            <span className="text-sm font-semibold">{profile.name || t('account.menuLabel')}</span>
            <span className="truncate text-xs text-ink-soft dark:text-cream/80">{email}</span>
          </div>

          <Link
            role="menuitem"
            to="/account"
            className="cta cta-enter flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-cream-deep dark:hover:bg-night-line"
          >
            <RiAccountCircleLine className="h-5 w-5" aria-hidden="true" />
            {t('account.menuAccount')}
          </Link>
          <Link
            role="menuitem"
            to="/account#plans"
            className="cta cta-enter flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-cream-deep dark:hover:bg-night-line"
          >
            <RiPriceTag3Line className="h-5 w-5" aria-hidden="true" />
            {t('account.menuPlans')}
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => void signOut()}
            className="cta cta-cancel flex min-h-11 items-center gap-2 rounded-lg px-3 text-start text-sm font-semibold hover:bg-cream-deep dark:hover:bg-night-line"
          >
            <RiLogoutBoxLine className="h-5 w-5" aria-hidden="true" />
            {t('account.menuLogOut')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
