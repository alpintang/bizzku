import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * Draws a QR code for a short link, in the browser. No network call.
 * The quiet zone (margin) keeps phone scanners reliable on dark backgrounds.
 */
export function QrCode({
  value,
  size = 160,
  label,
  className,
}: {
  value: string;
  size?: number;
  label: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc(null);
      });
    return () => {
      alive = false;
    };
  }, [value, size]);

  if (!src) return null;

  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={label}
      className={`rounded-lg bg-cream p-1 ${className ?? ''}`}
    />
  );
}
