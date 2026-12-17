import { formatSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { shopColor, type ShopSeries } from '@/lib/salesReport';

/**
 * Point line graph: one coloured line per shop, with a dot for every period.
 * The legend gives each shop its colour.
 */
export function SalesLineChart({ series }: { series: ShopSeries[] }) {
  const width = 720;
  const height = 280;
  const padLeft = 12;
  const padRight = 12;
  const padTop = 22;
  const padBottom = 38;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;
  const labels = series[0]?.points.map((point) => point.label) ?? [];
  const count = labels.length;
  const max = Math.max(1, ...series.flatMap((shop) => shop.points.map((point) => point.salesSen)));

  const xAt = (index: number) =>
    count <= 1 ? padLeft + plotWidth / 2 : padLeft + (plotWidth * index) / (count - 1);
  const yAt = (value: number) => padTop + plotHeight - (value / max) * plotHeight;
  const labelEvery = Math.max(1, Math.ceil(count / 7));

  return (
    <div className="flex flex-col gap-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-72 w-full"
        role="img"
        aria-label={t('sales.chartLabel')}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((step) => (
          <line
            key={step}
            x1={padLeft}
            x2={width - padRight}
            y1={padTop + plotHeight - plotHeight * step}
            y2={padTop + plotHeight - plotHeight * step}
            stroke="currentColor"
            strokeOpacity={0.15}
            strokeDasharray={step === 0 ? undefined : '4 6'}
          />
        ))}

        {series.map((shop, shopIndex) => {
          const color = shopColor(shopIndex);
          const points = shop.points
            .map((point, index) => `${xAt(index)},${yAt(point.salesSen)}`)
            .join(' ');
          return (
            <g key={shop.businessId}>
              {count > 1 ? (
                <polyline
                  points={points}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}
              {shop.points.map((point, index) => (
                <circle
                  key={point.key}
                  cx={xAt(index)}
                  cy={yAt(point.salesSen)}
                  r={series.length > 4 ? 3.5 : 4.5}
                  fill={color}
                  stroke="var(--color-paper)"
                  strokeWidth={1.5}
                >
                  <title>{`${shop.businessName} · ${point.label}: ${formatSen(point.salesSen)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}

        {labels.map((label, index) =>
          index % labelEvery === 0 || index === count - 1 ? (
            <text
              key={`${label}-${index}`}
              x={xAt(index)}
              y={height - 12}
              textAnchor="middle"
              className="fill-ink-soft text-[11px] dark:fill-cream/80"
            >
              {label}
            </text>
          ) : null,
        )}
      </svg>

      {series.length > 0 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-xs">
          {series.map((shop, index) => (
            <li key={shop.businessId} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: shopColor(index) }}
              />
              <span className="font-medium">{shop.businessName}</span>
              <span className="text-ink-soft dark:text-cream/80">{formatSen(shop.salesSen)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
