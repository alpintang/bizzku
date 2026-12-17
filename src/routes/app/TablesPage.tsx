import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { billingKey, fetchBilling } from '@/lib/billing';
import {
  createTable,
  deleteTable,
  fetchTables,
  rotateTableToken,
  setTableActive,
  tableOrderUrl,
  tablesKey,
} from '@/lib/tables';
import { QrCode } from '@/components/QrCode';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import type { DiningTable } from '@/lib/db.types';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import { usePinGate } from '@/components/application/pin-gate';

export default function TablesPage() {
  const { business, session } = useAuth();
  const { guard } = usePinGate();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';
  const userId = session?.user.id ?? '';
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const billing = useQuery({
    queryKey: billingKey(userId),
    queryFn: () => fetchBilling(userId),
    enabled: Boolean(userId),
  });

  const tables = useQuery({
    queryKey: tablesKey(businessId),
    queryFn: () => fetchTables(businessId),
    enabled: Boolean(businessId) && billing.data?.plan === 'paid',
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: tablesKey(businessId) });

  const action = useMutation({
    mutationFn: async (work: () => Promise<void>) => work(),
    onSuccess: () => {
      setError(null);
      void refresh();
    },
    onError: (caught: Error) => setError(caught.message || t('tables.failed')),
  });

  const showSkeleton = useSkeleton(billing.isLoading);

  if (!business) return null;

  const add = () => {
    const name = label.trim();
    if (!name) return;
    action.mutate(async () => {
      await createTable(business.id, name);
      setLabel('');
    });
  };

  if (showSkeleton) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <SkeletonRows rows={3} />
      </div>
    );
  }

  if (billing.data?.plan !== 'paid') {
    return (
      <section className="flex max-w-xl flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('nav.tables')}</h1>
        <Alert>{t('tables.proOnly')}</Alert>
        <Link
          to="/app/settings"
          className="text-sm font-semibold text-primary dark:text-primary-soft underline"
        >
          {t('tables.seePlans')}
        </Link>
      </section>
    );
  }

  const list = tables.data ?? [];

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('nav.tables')}</h1>
      </header>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {copied ? <Alert tone="success">{t('tables.copied')}</Alert> : null}

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1">
          <Field
            label={t('tables.label')}
            value={label}
            maxLength={30}
            placeholder={t('tables.placeholder')}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <Button type="button" loading={action.isPending} onClick={add} cta="add">
          {t('tables.add')}
        </Button>
      </div>

      {tables.isLoading ? (
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <Alert>{t('tables.empty')}</Alert>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((table) => (
            <TableCard
              key={table.id}
              table={table}
              busy={action.isPending}
              onToggle={() => action.mutate(() => setTableActive(table.id, !table.is_active))}
              onRotate={() =>
                guard(() => {
                  if (!window.confirm(t('tables.rotateConfirm'))) return;
                  action.mutate(() => rotateTableToken(table.id));
                })
              }
              onDelete={() =>
                guard(() => {
                  if (!window.confirm(t('tables.deleteConfirm'))) return;
                  action.mutate(() => deleteTable(table.id));
                })
              }
              onCopy={() => {
                void navigator.clipboard
                  ?.writeText(tableOrderUrl(table.token))
                  .then(() => setCopied(table.id))
                  .catch(() => setError(t('tables.copyFailed')));
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TableCard({
  table,
  busy,
  onToggle,
  onRotate,
  onDelete,
  onCopy,
}: {
  table: DiningTable;
  busy: boolean;
  onToggle: () => void;
  onRotate: () => void;
  onDelete: () => void;
  onCopy: () => void;
}) {
  const url = tableOrderUrl(table.token);

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-line p-4 sm:flex-row dark:border-night-line">
      <div className="flex flex-col items-start gap-2">
        <div className="flex items-center gap-2">
          <span className="text-lg font-semibold">{table.label}</span>
          <span
            className={
              'rounded-full px-2 py-0.5 text-xs font-medium ' +
              (table.is_active
                ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                : 'bg-cream-deep text-ink-soft dark:text-cream/90 dark:bg-night-soft dark:text-cream/90')
            }
          >
            {table.is_active ? t('tables.on') : t('tables.off')}
          </span>
        </div>
        <QrCode value={url} size={128} label={t('tables.qr')} />
      </div>

      <div className="flex flex-1 flex-col gap-2">
        <code className="break-all text-xs text-ink-soft dark:text-cream/85">{url}</code>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCopy}>
            {t('tables.copy')}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onToggle}>
            {table.is_active ? t('tables.hide') : t('tables.show')}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onRotate}>
            {t('tables.rotate')}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onDelete} cta="cancel">
            {t('tables.delete')}
          </Button>
        </div>
      </div>
    </li>
  );
}
