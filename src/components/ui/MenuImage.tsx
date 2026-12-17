/**
 * A dish photo, or a plain placeholder when there is none.
 * AI imports never add a photo, so their rows always show the placeholder.
 */
export function MenuImage({
  url,
  alt,
  className = 'size-12',
}: {
  url: string | null;
  alt: string;
  className?: string;
}) {
  if (url) {
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        className={`${className} shrink-0 rounded-lg object-cover`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      title={alt}
      className={`${className} flex shrink-0 items-center justify-center rounded-lg border border-dashed border-line bg-cream-deep text-ink-soft dark:text-cream/90 dark:border-night-line dark:bg-night-soft dark:text-cream/75`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        className="size-6"
      >
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    </span>
  );
}
