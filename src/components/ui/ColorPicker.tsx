import { t } from '@/lib/i18n';

export const COLOUR_PRESETS = ['#B3261E', '#D97706', '#2E6B4B', '#2563EB', '#7C3AED'];

interface Props {
  value: string | null;
  onChange: (value: string | null) => void;
  label: string;
  hint?: string;
}

/** Five preset swatches plus a custom colour, shared by items and categories. */
export function ColorPicker({ value, onChange, label, hint }: Props) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
      <span className="text-sm font-semibold">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {COLOUR_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            aria-label={`${t('menu.colourPreset')} ${preset}`}
            aria-pressed={value?.toLowerCase() === preset.toLowerCase()}
            onClick={() => onChange(preset)}
            style={{ backgroundColor: preset }}
            className={
              'size-11 rounded-full border-2 ' +
              (value?.toLowerCase() === preset.toLowerCase()
                ? 'border-ink ring-2 ring-ink/30 dark:border-cream'
                : 'border-transparent')
            }
          />
        ))}
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line px-3 text-sm dark:border-night-line">
          {t('menu.colourCustom')}
          <input
            type="color"
            value={value ?? '#B3261E'}
            className="h-7 w-9 cursor-pointer border-0 bg-transparent p-0"
            onChange={(event) => onChange(event.target.value.toUpperCase())}
          />
        </label>
        {value ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-ink-soft underline-offset-4 hover:underline dark:text-cream/85"
            onClick={() => onChange(null)}
          >
            {t('menu.colourNone')}
          </button>
        ) : null}
      </div>
      {hint ? <span className="text-xs text-ink-soft dark:text-cream/80">{hint}</span> : null}
    </div>
  );
}
