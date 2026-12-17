import { formatSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import type { SalesPoint } from '@/lib/salesReport';

/** Bars on a ruled field. One colour, the money label on the tallest bar. */
export function SalesChart({ points }: { points: SalesPoint[] }) {
  const max = Math.max(1, ...points.map((point) => point.salesSen));
  const width = 720;
  const height = 260;
  const padLeft = 8;
  const padBottom = 34;
  const plot = height - padBottom;
  const slot = (width - padLeft * 2) / points.length;
  const barWidth = Math.max(6, Math.min(38, slot * 0.62));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-64 w-full"
      role="img"
      aria-label={t('sales.chartLabel')}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((step) => (
        <line
          key={step}
          x1={padLeft}
          x2={width - padLeft}
          y1={plot - plot * step}
          y2={plot - plot * step}
          stroke="currentColor"
          strokeOpacity={0.15}
          strokeDasharray={step === 0 ? undefined : '4 6'}
        />
      ))}
      {points.map((point, index) => {
        const barHeight = (point.salesSen / max) * (plot - 26);
        const top = point.salesSen === max && max > 1;
        const x = padLeft + slot * index + (slot - barWidth) / 2;
        return (
          <g key={point.key}>
            <rect
              x={x}
              y={plot - barHeight}
              width={barWidth}
              height={Math.max(2, barHeight)}
              rx={4}
              className="fill-brand dark:fill-cream"
            >
              <title>{`${point.label}: ${formatSen(point.salesSen)}`}</title>
            </rect>
            {top ? (
              <text
                x={x + barWidth / 2}
                y={plot - barHeight - 8}
                textAnchor="middle"
                className="fill-ink text-[11px] font-bold dark:fill-cream"
              >
                {formatSen(point.salesSen)}
              </text>
            ) : null}
            {index % Math.ceil(points.length / 8) === 0 || index === points.length - 1 ? (
              <text
                x={x + barWidth / 2}
                y={height - 12}
                textAnchor="middle"
                className="fill-ink-soft text-[11px] dark:fill-cream/80"
              >
                {point.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
