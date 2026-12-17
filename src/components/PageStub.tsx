import { t } from '@/lib/i18n';

export function PageStub({ title, note }: { title: string; note?: string }) {
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-sm text-ink-soft dark:text-cream/90">{note ?? t('common.phaseStub')}</p>
    </section>
  );
}
