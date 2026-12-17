import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, type MembershipWithBusiness } from '@/auth/AuthProvider';
import {
  businessPinKey,
  deleteBusiness,
  fetchPinEnabled,
  removeBusinessLogo,
  removeStaticQr,
  renameBusiness,
  saveBusinessLogoSize,
  saveTaxEnabled,
  setBusinessPin,
  uploadBusinessLogo,
  uploadStaticQr,
} from '@/lib/businesses';
import {
  billingKey,
  fetchBilling,
  fetchGatewayConfigured,
  gatewayKey,
  saveGatewayKeys,
} from '@/lib/billing';
import {
  fetchPreorderSettings,
  pickupUrl,
  preorderSettingsKey,
  savePreorderSettings,
  type PreorderSettings,
} from '@/lib/preorder';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/base/switch/switch';
import { Field } from '@/components/ui/Field';
import { PinInput } from '@/components/ui/PinInput';
import { usePinGate } from '@/components/application/pin-gate';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Wordmark } from '@/components/Brand';
import type { Business } from '@/lib/db.types';
import { InviteCard } from './InviteCard';
import {
  saveUiSettings,
  themeOption,
  UI_THEMES,
  type CategoryLayout,
  type UiTheme,
} from '@/lib/uiSettings';

export default function SettingsPage() {
  const { business, memberships, refresh, session } = useAuth();
  const userId = session?.user.id ?? '';
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const businessId = business?.id ?? '';
  const returned = params.get('payment') === 'return';
  const focus = params.get('focus');
  const [highlight, setHighlight] = useState('');

  const { data } = useQuery({
    queryKey: billingKey(userId),
    queryFn: () => fetchBilling(userId),
    enabled: Boolean(userId),
    // After Bayarcash sends the payer back, the callback may still be landing.
    refetchInterval: returned ? 3_000 : false,
  });

  const gateway = useQuery({
    queryKey: gatewayKey(businessId),
    queryFn: () => fetchGatewayConfigured(businessId),
    enabled: Boolean(businessId) && data?.plan === 'paid',
  });

  const preorder = useQuery({
    queryKey: preorderSettingsKey(businessId),
    queryFn: () => fetchPreorderSettings(businessId),
    enabled: Boolean(businessId) && data?.plan === 'paid',
  });

  // Open the card that quick search points to, after Pro cards have loaded.
  useEffect(() => {
    if (!focus) return;
    let timer = 0;
    let attempts = 0;
    const scroll = () => {
      const target = document.getElementById(`setting-${focus}`);
      if (!target) {
        if (attempts < 12) {
          attempts += 1;
          timer = window.setTimeout(scroll, 100);
        }
        return;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setHighlight(focus);
      timer = window.setTimeout(() => setHighlight(''), 2000);
    };
    scroll();
    return () => window.clearTimeout(timer);
  }, [focus, data?.plan, preorder.data]);

  if (!business) return null;

  const paid = data?.plan === 'paid';

  return (
    <section className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">{t('nav.settings')}</h1>

      {returned ? <Alert tone="success">{t('billing.returned')}</Alert> : null}

      <SettingsGroup>
        <SettingAnchor id="setting-business" active={highlight === 'business'}>
          <BusinessCard
            business={business}
            memberships={memberships}
            paid={paid}
            onRenamed={() => void refresh()}
          />
        </SettingAnchor>

        <SettingAnchor id="setting-appearance" active={highlight === 'appearance'}>
          <AppearanceCard business={business} onSaved={() => void refresh()} />
        </SettingAnchor>

        <SettingAnchor id="setting-invite" active={highlight === 'invite'}>
          <InviteCard businessId={business.id} />
        </SettingAnchor>

        <SettingAnchor id="setting-pin" active={highlight === 'pin'}>
          <PinCard businessId={business.id} />
        </SettingAnchor>

        <SettingAnchor id="setting-tax" active={highlight === 'tax'}>
          <TaxCard business={business} onSaved={() => void refresh()} />
        </SettingAnchor>

        <SettingAnchor id="setting-static-qr" active={highlight === 'static-qr'}>
          <StaticQrCard business={business} onSaved={() => void refresh()} />
        </SettingAnchor>
      </SettingsGroup>

      <SettingsGroup
        title={t('settings.groupPro')}
        body={t('settings.groupProBody')}
        action={
          <Link
            to="/account/plans"
            className="cta cta-enter text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
          >
            {t('settings.seePlans')}
          </Link>
        }
      >
        <SettingAnchor id="setting-logo" active={highlight === 'logo'}>
          <LogoCard business={business} paid={paid} onSaved={() => void refresh()} />
        </SettingAnchor>

        <SettingAnchor id="setting-gateway" active={highlight === 'gateway'}>
          {paid ? (
            <GatewayCard
              businessId={business.id}
              configured={gateway.data === true}
              onSaved={() =>
                void queryClient.invalidateQueries({ queryKey: gatewayKey(business.id) })
              }
            />
          ) : (
            <LockedProCard title={t('gateway.title')} body={t('gateway.proOnly')} />
          )}
        </SettingAnchor>

        <SettingAnchor id="setting-preorder" active={highlight === 'preorder'}>
          {paid ? (
            preorder.data ? (
              <PreorderCard
                businessId={business.id}
                slug={business.slug}
                settings={preorder.data}
                gateway={gateway.data === true}
                onSaved={() =>
                  void queryClient.invalidateQueries({
                    queryKey: preorderSettingsKey(business.id),
                  })
                }
              />
            ) : null
          ) : (
            <LockedProCard title={t('preorder.settings')} body={t('preorder.proOnly')} />
          )}
        </SettingAnchor>
      </SettingsGroup>

      <SettingsGroup title={t('settings.groupDanger')}>
        <SettingAnchor id="setting-danger" active={highlight === 'danger'}>
          <DeleteBusinessCard
            business={business}
            onDeleted={async () => {
              await refresh();
              void navigate('/app/pos', { replace: true });
            }}
          />
        </SettingAnchor>
      </SettingsGroup>
    </section>
  );
}

/** Moves a settings card into place when quick search opens it. */
function SettingAnchor({
  id,
  active,
  children,
}: {
  id: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className={
        'scroll-mt-4 rounded-2xl transition-shadow ' + (active ? 'ring-2 ring-brand' : '')
      }
    >
      {children}
    </div>
  );
}

/** A titled section on the settings page: Pro, Free or Danger zone. */
function SettingsGroup({
  title,
  body,
  action,
  children,
}: {
  title?: string;
  body?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      {title || action ? (
        <header className="flex flex-wrap items-end justify-between gap-2 border-b border-line pb-2 dark:border-night-line">
          <div className="flex flex-col gap-0.5">
            {title ? <h2 className="text-xl font-semibold">{title}</h2> : null}
            {body ? <p className="text-sm text-ink-soft dark:text-cream/90">{body}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** A Pro card for a Free account: the name and what Pro adds. */
function LockedProCard({ title, body }: { title: string; body: string }) {
  return (
    <article className="flex flex-col gap-2 rounded-2xl border border-line p-4 dark:border-night-line">
      <h2 className="text-lg font-semibold">{title}</h2>
      <Alert>{body}</Alert>
    </article>
  );
}

/** The business name, and how many businesses the account uses. */
function BusinessCard({
  business,
  memberships,
  paid,
  onRenamed,
}: {
  business: Business;
  memberships: MembershipWithBusiness[];
  paid: boolean;
  onRenamed: () => void;
}) {
  const { guard } = usePinGate();
  const [name, setName] = useState(business.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const owned = memberships.filter((membership) => membership.role === 'owner').length;

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await renameBusiness(business.id, name);
      setSaved(true);
      onRenamed();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('business.renameFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('business.rename')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">
          {paid ? `${owned} ${t('business.proOwned')}` : `${owned} ${t('business.owned')}`}
        </p>
      </header>

      {saved ? <Alert tone="success">{t('business.renamed')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          guard(() => void save());
        }}
      >
        <div className="min-w-56 flex-1">
          <Field
            label={t('business.rename')}
            value={name}
            maxLength={80}
            autoComplete="off"
            name="dapurly-business-name"
            data-form-type="other"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          loading={busy}
          disabled={!name.trim() || name.trim() === business.name}
          cta="save"
        >
          {t('business.renameSave')}
        </Button>
      </form>

      {!paid ? (
        <p className="text-xs text-ink-soft dark:text-cream/85">{t('business.limitShort')}</p>
      ) : null}
    </article>
  );
}

/** The business logo in the top-left corner, and its height. Pro only. */
function LogoCard({
  business,
  paid,
  onSaved,
}: {
  business: Business;
  paid: boolean;
  onSaved: () => void;
}) {
  const [size, setSize] = useState(business.logo_size ?? 28);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await uploadBusinessLogo(file, business.id);
      await saveBusinessLogoSize(business.id, size);
      setSaved(t('settings.logoSaved'));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.logoFailed'));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const saveSize = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await saveBusinessLogoSize(business.id, size);
      setSaved(t('settings.logoSizeSaved'));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.logoSizeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await removeBusinessLogo(business.id);
      setSaved(t('settings.logoRemoved'));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.logoFailed'));
    } finally {
      setBusy(false);
    }
  };

  if (!paid) {
    return (
      <article className="flex flex-col gap-2 rounded-2xl border border-line p-4 dark:border-night-line">
        <header className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{t('settings.logo')}</h2>
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('settings.logoBody')}</p>
        </header>
        <Alert>{t('settings.logoProOnly')}</Alert>
      </article>
    );
  }

  // The preview shows the logo directly on the header colour, as staff see it
  // at the top left.
  const shownSize = Math.min(96, Math.max(16, size || 28));

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('settings.logo')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('settings.logoBody')}</p>
      </header>

      {saved ? <Alert tone="success">{saved}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('settings.logoPreview')}</span>
        <div className="flex min-h-24 items-center overflow-x-auto rounded-2xl bg-brand px-4 py-3 text-cream">
          {business.logo_url ? (
            <img
              src={business.logo_url}
              alt={business.name}
              style={{ height: shownSize }}
              className="w-auto min-w-0 max-w-[min(60vw,16rem)] object-contain"
            />
          ) : (
            <span className="inline-flex items-center gap-3">
              <Wordmark tone="yellow" className="h-7 w-auto" />
              <span className="text-xs text-cream/85">{t('settings.logoNone')}</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => void pick(event.target.files?.[0])}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            {business.logo_url ? t('settings.logoChange') : t('settings.logoAdd')}
          </Button>
          {business.logo_url ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void remove()}>
              {t('settings.logoRemove')}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40">
          <Field
            label={t('settings.logoSize')}
            type="number"
            min={16}
            max={96}
            inputMode="numeric"
            value={String(size)}
            hint={t('settings.logoSizeHint')}
            onChange={(event) => setSize(Number(event.target.value) || 28)}
          />
        </div>
        <Button
          type="button"
          loading={busy}
          disabled={size === (business.logo_size ?? 28)}
          cta="save"
          onClick={() => void saveSize()}
        >
          {t('common.save')}
        </Button>
      </div>
    </article>
  );
}

/** Turns the 6-digit PIN on, changes it, or turns it off. */
function PinCard({ businessId }: { businessId: string }) {
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const pin = useQuery({
    queryKey: businessPinKey(businessId),
    queryFn: () => fetchPinEnabled(businessId),
    enabled: Boolean(businessId),
  });

  const enabled = pin.data === true;

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await work();
      setSaved(done);
      setCurrent('');
      setNext('');
      await queryClient.invalidateQueries({ queryKey: businessPinKey(businessId) });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : t('business.pinFailed');
      setError(/not correct/i.test(message) ? t('business.pinWrong') : message);
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (next.length !== 6) {
      setError(t('business.pinFormat'));
      return;
    }
    void run(
      () => setBusinessPin(businessId, next, enabled ? current : undefined),
      t('business.pinSaved'),
    );
  };

  const turnOff = () => {
    void run(() => setBusinessPin(businessId, null, current), t('business.pinRemoved'));
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('business.pin')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('business.pinBody')}</p>
      </header>

      {saved ? <Alert tone="success">{saved}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Alert>{enabled ? t('business.pinOn') : t('business.pinOff')}</Alert>

      {enabled ? (
        <PinInput
          label={t('business.pinCurrent')}
          value={current}
          onChange={setCurrent}
          mask
          disabled={busy}
        />
      ) : null}
      <PinInput label={t('business.pinNew')} value={next} onChange={setNext} disabled={busy} />

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          loading={busy}
          disabled={next.length !== 6 || (enabled && current.length !== 6)}
          cta="save"
          onClick={save}
        >
          {enabled ? t('business.pinSave') : t('business.pinTurnOn')}
        </Button>
        {enabled ? (
          <Button
            type="button"
            variant="secondary"
            disabled={busy || current.length !== 6}
            onClick={turnOff}
          >
            {t('business.pinTurnOff')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

/** Deleting a business: type its name, and the PIN when one is on. */
function DeleteBusinessCard({
  business,
  onDeleted,
}: {
  business: Business;
  onDeleted: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-accent/50 p-4 dark:border-accent/70">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-accent-deep dark:text-accent-soft">
          {t('business.dangerTitle')}
        </h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('business.dangerBody')}</p>
      </header>
      <div>
        <Button type="button" variant="danger" cta="cancel" onClick={() => setOpen(true)}>
          {t('business.delete')}
        </Button>
      </div>

      {open ? (
        <DeleteBusinessDialog
          business={business}
          onClose={() => setOpen(false)}
          onDeleted={onDeleted}
        />
      ) : null}
    </article>
  );
}

function DeleteBusinessDialog({
  business,
  onClose,
  onDeleted,
}: {
  business: Business;
  onClose: () => void;
  onDeleted: () => void | Promise<void>;
}) {
  const [confirmName, setConfirmName] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pinOn = useQuery({
    queryKey: businessPinKey(business.id),
    queryFn: () => fetchPinEnabled(business.id),
    enabled: Boolean(business.id),
  });
  const needsPin = pinOn.data === true;

  const nameOk = confirmName.trim() === business.name;
  const pinOk = !needsPin || pin.length === 6;

  const remove = async () => {
    if (!nameOk || !pinOk) return;
    setBusy(true);
    setError(null);
    try {
      await deleteBusiness(business.id, confirmName.trim(), needsPin ? pin : undefined);
      await onDeleted();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : t('business.deleteFailed');
      setError(/not correct/i.test(message) ? t('business.pinWrong') : message);
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      role="alertdialog"
      size="sm"
      isDismissable={!busy}
      onOpenChange={(isOpen) => (!isOpen && !busy ? onClose() : undefined)}
      aria-label={t('business.deleteTitle')}
    >
      <ModalHeader
        title={t('business.deleteTitle')}
        description={t('business.deleteBody')}
        tone="danger"
      />
      <ModalBody>
        <div className="flex flex-col gap-3">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={`${t('business.deleteType')}: ${business.name}`}
            value={confirmName}
            autoComplete="off"
            onChange={(event) => setConfirmName(event.target.value)}
          />
          {needsPin ? (
            <PinInput
              label={t('business.pinCurrent')}
              value={pin}
              onChange={setPin}
              mask
              disabled={busy}
            />
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="danger"
          loading={busy}
          disabled={!nameOk || !pinOk}
          cta="cancel"
          onClick={() => void remove()}
        >
          {t('business.deleteConfirm')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * Pickup hours for the public /p/<slug> page. Pickup orders are paid online, so
 * this card asks for payment keys first.
 */
function PreorderCard({
  businessId,
  slug,
  settings,
  gateway,
  onSaved,
}: {
  businessId: string;
  slug: string;
  settings: PreorderSettings;
  gateway: boolean;
  onSaved: () => void;
}) {
  const { guard } = usePinGate();
  const [form, setForm] = useState<PreorderSettings>(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await savePreorderSettings(businessId, form);
      setSaved(true);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('preorder.failed'));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pickupUrl(slug));
      setCopied(true);
    } catch {
      setError(t('tables.copyFailed'));
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('preorder.settings')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('preorder.settingsBody')}</p>
      </header>

      {saved ? <Alert tone="success">{t('preorder.saved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {!gateway ? <Alert>{t('preorder.needKeys')}</Alert> : null}

      <Switch
        isSelected={form.is_enabled}
        isDisabled={!gateway}
        onChange={(value) => setForm({ ...form, is_enabled: value })}
        size="md"
      >
        {t('preorder.enable')}
      </Switch>

      <div className="grid grid-cols-2 gap-3">
        <Field
          label={t('preorder.openTime')}
          type="time"
          value={form.open_time}
          onChange={(event) => setForm({ ...form, open_time: event.target.value })}
        />
        <Field
          label={t('preorder.lastTime')}
          type="time"
          value={form.last_order_time}
          onChange={(event) => setForm({ ...form, last_order_time: event.target.value })}
        />
        <Field
          label={t('preorder.lead')}
          type="number"
          inputMode="numeric"
          value={String(form.lead_minutes)}
          onChange={(event) => setForm({ ...form, lead_minutes: Number(event.target.value) || 0 })}
        />
        <Field
          label={t('preorder.days')}
          type="number"
          inputMode="numeric"
          value={String(form.max_days)}
          onChange={(event) => setForm({ ...form, max_days: Number(event.target.value) || 1 })}
        />
      </div>

      <Button
        type="button"
        loading={busy}
        disabled={form.is_enabled && !gateway}
        cta="save"
        onClick={() => guard(() => void save())}
      >
        {t('common.save')}
      </Button>

      <div className="flex flex-col gap-1 text-sm">
        <span className="text-ink-soft dark:text-cream/90">{t('preorder.link')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <code className="break-all rounded-lg bg-cream-deep px-2 py-1 text-xs dark:bg-night-soft">
            {pickupUrl(slug)}
          </code>
          <button
            type="button"
            className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary dark:text-primary-soft underline-offset-4 hover:underline"
            onClick={() => void copy()}
          >
            {copied ? t('preorder.copied') : t('preorder.copy')}
          </button>
        </div>
      </div>
    </article>
  );
}

/**
 * Writes the business's own Bayarcash keys once. They go straight to Vault and
 * the browser can never read them back, so the fields always start empty.
 */
function GatewayCard({
  businessId,
  configured,
  onSaved,
}: {
  businessId: string;
  configured: boolean;
  onSaved: () => void;
}) {
  const { guard } = usePinGate();
  const [pat, setPat] = useState('');
  const [portalKey, setPortalKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const reset = () => {
    setPat('');
    setPortalKey('');
    setSecretKey('');
    setError(null);
    setSaved(false);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveGatewayKeys(businessId, pat, portalKey, secretKey);
      setPat('');
      setPortalKey('');
      setSecretKey('');
      setSaved(true);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('gateway.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('gateway.title')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('gateway.body')}</p>
      </header>

      {saved ? <Alert tone="success">{t('gateway.saved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Alert>{configured ? t('gateway.configured') : t('gateway.notConfigured')}</Alert>

      <Field
        label={t('gateway.pat')}
        type="password"
        autoComplete="new-password"
        name="dapurly-gateway-pat"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        value={pat}
        onChange={(event) => setPat(event.target.value)}
      />
      <Field
        label={t('gateway.portal')}
        type="password"
        autoComplete="new-password"
        name="dapurly-gateway-portal"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        value={portalKey}
        onChange={(event) => setPortalKey(event.target.value)}
      />
      <Field
        label={t('gateway.secret')}
        type="password"
        autoComplete="new-password"
        name="dapurly-gateway-secret"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        value={secretKey}
        onChange={(event) => setSecretKey(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          loading={busy}
          disabled={!pat.trim() || !portalKey.trim() || !secretKey.trim()}
          cta="save"
          onClick={() => guard(() => void save())}
        >
          {t('gateway.save')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy || (!pat && !portalKey && !secretKey)}
          onClick={reset}
        >
          {t('gateway.reset')}
        </Button>
      </div>
    </article>
  );
}

/** SST (6%, or 8% on alcoholic items) is added to every order when on. */
function TaxCard({ business, onSaved }: { business: Business; onSaved: () => void }) {
  const { guard } = usePinGate();
  const saved = Boolean(business.tax_enabled);
  const [enabled, setEnabled] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await saveTaxEnabled(business.id, enabled);
      setDone(true);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.taxFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('settings.taxes')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('settings.taxesBody')}</p>
      </header>

      {done ? <Alert tone="success">{t('settings.taxSaved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <Switch
        isSelected={enabled}
        onChange={(value) => {
          setEnabled(value);
          setDone(false);
        }}
        size="md"
      >
        {t('settings.taxEnable')}
      </Switch>
      <p className="text-xs text-ink-soft dark:text-cream/85">{t('settings.taxNote')}</p>

      <div>
        <Button
          type="button"
          loading={busy}
          disabled={enabled === saved}
          cta="save"
          onClick={() => guard(() => void save())}
        >
          {t('common.save')}
        </Button>
      </div>
    </article>
  );
}

/** The static DuitNow QR shown at the cashier when the customer scans to pay. */
function StaticQrCard({ business, onSaved }: { business: Business; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await uploadStaticQr(file, business.id);
      setDone(t('settings.staticQrSaved'));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.staticQrFailed'));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await removeStaticQr(business.id);
      setDone(t('settings.staticQrRemoved'));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.staticQrFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('settings.staticQr')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('settings.staticQrBody')}</p>
      </header>

      {done ? <Alert tone="success">{done}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {business.static_qr_url ? (
        <img
          src={business.static_qr_url}
          alt={t('settings.staticQr')}
          className="h-48 w-auto self-start rounded-xl border border-line bg-background-primary-default object-contain p-2 dark:border-night-line"
        />
      ) : (
        <p className="text-sm text-ink-soft dark:text-cream/85">{t('settings.staticQrNone')}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(event) => void pick(event.target.files?.[0])}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          {business.static_qr_url ? t('settings.staticQrChange') : t('settings.staticQrAdd')}
        </Button>
        {business.static_qr_url ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void remove()}>
            {t('settings.staticQrRemove')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

/** Theme, category layout and how the whole app looks for this shop. */
function AppearanceCard({ business, onSaved }: { business: Business; onSaved: () => void }) {
  const { guard } = usePinGate();
  const [theme, setTheme] = useState<UiTheme>(themeOption(business.ui_theme).id);
  const [layout, setLayout] = useState<CategoryLayout>(
    business.category_layout ?? themeOption(business.ui_theme).layout,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const pickTheme = (next: UiTheme) => {
    setTheme(next);
    // Each theme carries its own category layout. It can still be changed below.
    setLayout(themeOption(next).layout);
    setSaved(false);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveUiSettings(business.id, theme, layout);
      setSaved(true);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('settings.failed'));
    } finally {
      setBusy(false);
    }
  };

  const blurbs: Record<UiTheme, string> = {
    dapurly: t('settings.themeBizzku'),
    minimal: t('settings.themeMinimal'),
    liquid_glass: t('settings.themeLiquidGlass'),
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('settings.appearance')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('settings.appearanceBody')}</p>
      </header>

      {saved ? <Alert tone="success">{t('settings.saved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="pb-1 text-sm font-semibold">{t('settings.theme')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {UI_THEMES.map((option) => {
            const active = theme === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => guard(() => pickTheme(option.id))}
                className={
                  'cta cta-enter flex flex-col gap-1 rounded-2xl border p-3 text-start ' +
                  (active
                    ? 'border-ink bg-ink text-cream dark:border-cream dark:bg-cream dark:text-ink'
                    : 'border-line hover:border-ink dark:border-night-line dark:hover:border-cream/50')
                }
              >
                <span className="flex w-full items-center justify-between gap-2 text-sm font-bold">
                  {option.name}
                  <span
                    aria-hidden="true"
                    className={
                      'inline-block size-4 border ' +
                      (option.id === 'minimal'
                        ? 'rounded-none border-current'
                        : option.id === 'liquid_glass'
                          ? 'rounded-md border-current backdrop-blur'
                          : 'rounded-full border-current')
                    }
                  />
                </span>
                <span className="text-xs opacity-80">{blurbs[option.id]}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="pb-1 text-sm font-semibold">{t('settings.layout')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              { id: 'list', label: t('settings.layoutList'), body: t('settings.layoutListBody') },
              {
                id: 'boxes',
                label: t('settings.layoutBoxes'),
                body: t('settings.layoutBoxesBody'),
              },
            ] as Array<{ id: CategoryLayout; label: string; body: string }>
          ).map((option) => {
            const active = layout === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setLayout(option.id);
                  setSaved(false);
                }}
                className={
                  'cta cta-enter flex flex-col gap-1 rounded-2xl border p-3 text-start ' +
                  (active
                    ? 'border-brand bg-brand/10 dark:border-cream dark:bg-cream/10'
                    : 'border-line hover:border-ink dark:border-night-line dark:hover:border-cream/50')
                }
              >
                <span className="text-sm font-bold">{option.label}</span>
                <span className="text-xs text-ink-soft dark:text-cream/85">{option.body}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <p className="text-xs text-ink-soft dark:text-cream/85">{t('settings.forEveryone')}</p>

      <div>
        <Button
          type="button"
          loading={busy}
          disabled={
            theme === themeOption(business.ui_theme).id &&
            layout === (business.category_layout ?? themeOption(business.ui_theme).layout)
          }
          cta="save"
          onClick={() => guard(() => void save())}
        >
          {t('common.save')}
        </Button>
      </div>
    </article>
  );
}
