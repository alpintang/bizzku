import { t, tList } from '@/lib/i18n';

function PlanCard({
  name,
  price,
  features,
  highlighted,
}: {
  name: string;
  price: string;
  features: string[];
  highlighted?: boolean;
}) {
  return (
    <section
      className={
        'card-lift flex flex-col gap-4 rounded-2xl border p-6 ' +
        (highlighted
          ? 'border-brand bg-cream dark:border-brand dark:bg-night-soft'
          : 'border-line bg-cream/60 dark:border-night-line dark:bg-night-soft')
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg">{name}</h3>
        {highlighted ? (
          <span className="rounded-full bg-brand px-2.5 py-1 text-xs font-semibold text-cream">
            {t('pricing.pick')}
          </span>
        ) : null}
      </div>
      <p className="money text-4xl">{price}</p>
      <ul className="flex flex-col gap-2 text-base text-ink-soft dark:text-cream/90">
        {features.map((feature) => (
          <li key={feature} className="flex gap-3">
            <span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-accent" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Pricing() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <PlanCard
          name={t('pricing.free')}
          price={t('pricing.freePrice')}
          features={tList('pricing.freeFeatures')}
        />
        <PlanCard
          name={t('pricing.paid')}
          price={t('pricing.paidPrice')}
          features={tList('pricing.paidFeatures')}
          highlighted
        />
      </div>
      <p className="text-sm text-ink-soft dark:text-cream/90">{t('pricing.noLimits')}</p>
    </div>
  );
}
