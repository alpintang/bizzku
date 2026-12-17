import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Theme as AstryxTheme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '@/astryx-themes';
import { ThemeProvider, useTheme } from '@/lib/theme-provider';
import { Wordmark } from '@/components/Brand';
import { Splash } from '@/components/Splash';
import { prefetchAppChunks, preloadRoute } from '@/routes/chunks';
import { t } from '@/lib/i18n';

/**
 * Fallback while a route chunk downloads. It waits a moment before it shows, so
 * a fast chunk never reads as a second loading screen after the splash.
 */
export function PageLoader() {
  return (
    <div
      className="page-loader flex min-h-64 items-center justify-center p-8"
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">{t('common.loading')}</span>
      <Wordmark tone="blue" className="h-9 w-auto motion-safe:animate-pulse" />
    </div>
  );
}

export default function RootShell() {
  const { pathname } = useLocation();
  const [firstScreen, setFirstScreen] = useState(false);

  // Fetch the first screen's chunk while the splash still covers the page.
  useEffect(() => {
    if (firstScreen) return;
    let alive = true;
    void preloadRoute(pathname).finally(() => {
      if (alive) setFirstScreen(true);
    });
    return () => {
      alive = false;
    };
  }, [pathname, firstScreen]);

  // Once the first app screen is up, quietly fetch the other app screens. A tap
  // on a nav link then shows the page at once, with no second loader.
  useEffect(() => {
    if (!firstScreen || !pathname.startsWith('/app')) return;
    prefetchAppChunks();
  }, [firstScreen, pathname]);

  return (
    <ThemeProvider>
      <ThemedShell firstScreen={firstScreen} />
    </ThemeProvider>
  );
}

/** Astryx components follow the same light or dark choice as the app. */
function ThemedShell({ firstScreen }: { firstScreen: boolean }) {
  const { theme } = useTheme();
  return (
    <AstryxTheme theme={themes[defaultThemeSlug]} mode={theme}>
      <Splash ready={firstScreen} />
      <Suspense fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    </AstryxTheme>
  );
}
