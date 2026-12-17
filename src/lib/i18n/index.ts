import en, { type TranslationCatalog, type TranslationKey } from './en';

/** Add more catalogs here when Bahasa Malaysia is ready. */
const catalogs: Record<string, TranslationCatalog> = { en };

let active: TranslationCatalog = catalogs.en ?? en;

export function setLocale(locale: string): void {
  active = catalogs[locale] ?? catalogs.en ?? en;
}

export function t(key: TranslationKey): string {
  return active[key] ?? key;
}

export function tList(key: TranslationKey): string[] {
  return t(key)
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);
}

export type { TranslationKey };
