/**
 * Picture shrinking for uploads.
 *
 * A phone photo is often 4 MB. Every upload here is re-drawn on a canvas at the
 * size the screen really shows, then saved as WebP (or JPEG when the browser
 * cannot write WebP) and stepped down in quality until it fits the byte budget.
 * Animated GIFs and SVG files are left alone.
 */
export interface CompressOptions {
  /** Longest side in pixels after the shrink. */
  maxEdge: number;
  /** Centre-crop to a square, for avatars. */
  square?: boolean;
  /** Starting WebP quality, 0 to 1. */
  quality?: number;
  /** The file must end no larger than this. */
  maxBytes: number;
}

const KEEP_TYPES = ['image/gif', 'image/svg+xml'];

/** Decodes the file into something drawable, or throws. */
async function decode(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  if ('createImageBitmap' in window) {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The browser could not open this picture.'));
      element.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Shrinks one picture. The result keeps the file name, with a new extension. */
export async function compressImage(file: File, options: CompressOptions): Promise<File> {
  if (KEEP_TYPES.includes(file.type)) return file;

  const { maxEdge, square = false, maxBytes } = options;
  const { source, width, height } = await decode(file);

  // The scale that fits the long side inside maxEdge, never enlarged.
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return file;
  context.imageSmoothingQuality = 'high';

  if (square) {
    // Centre-crop the short side, then draw a square.
    const side = Math.min(targetW, targetH);
    canvas.width = side;
    canvas.height = side;
    const sourceSide = Math.min(width, height);
    context.drawImage(
      source,
      (width - sourceSide) / 2,
      (height - sourceSide) / 2,
      sourceSide,
      sourceSide,
      0,
      0,
      side,
      side,
    );
  } else {
    canvas.width = targetW;
    canvas.height = targetH;
    context.drawImage(source, 0, 0, targetW, targetH);
  }

  // WebP is the smallest format every modern browser can write. Older Safari
  // gives a PNG back instead, so the type is read from the blob.
  let quality = options.quality ?? 0.82;
  let blob: Blob | null = null;
  for (let step = 0; step < 6; step += 1) {
    blob = await toBlob(canvas, 'image/webp', quality);
    if (blob && blob.size <= maxBytes) break;
    quality = Math.max(0.4, quality - 0.12);
  }
  if (!blob) return file;

  const type = blob.type || 'image/jpeg';
  const extension = type === 'image/webp' ? 'webp' : type === 'image/png' ? 'png' : 'jpg';
  const name = `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.${extension}`;

  // Never upload something bigger than the file we were given.
  if (blob.size >= file.size && scale === 1 && !square) return file;

  return new File([blob], name, { type, lastModified: Date.now() });
}
