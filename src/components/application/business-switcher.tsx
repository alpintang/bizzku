import { useState } from 'react';
import {
  Button as AriaButton,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  Separator,
} from 'react-aria-components';
import { RiAddLine, RiLoginBoxLine } from '@remixicon/react';
import { useAuth } from '@/auth/AuthProvider';
import { createBusiness, FREE_BUSINESS_LIMIT } from '@/lib/businesses';
import { supabase } from '@/lib/supabase';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import {
  MENU_ITEM,
  MENU_ITEM_COMPACT,
  MENU_ITEM_INTERACTIVE,
  MENU_POPOVER_COMPACT,
  MENU_POPOVER_SURFACE,
} from '@/components/base/dropdown/menu-styles';
import { ChevronDownSmall } from '@/components/foundations/icons/chevrons';
import { cx } from '@/utils/cx';

/**
 * The business menu in the top bar. It replaces the browser's native select so
 * the owner can also add a branch from the same place.
 */
export function BusinessSwitcher() {
  const { business, memberships, selectBusiness, refresh } = useAuth();
  const [adding, setAdding] = useState(false);
  const [joining, setJoining] = useState(false);

  if (!business) return null;

  const owned = memberships.filter((membership) => membership.role === 'owner').length;

  return (
    <>
      <MenuTrigger>
        <AriaButton
          aria-label={t('business.switch')}
          className="cta cta-enter inline-flex min-h-11 max-w-[16rem] cursor-pointer items-center gap-2 rounded-full border border-cream/30 px-3 text-sm font-semibold text-cream outline-none hover:bg-cream/10 focus-visible:ring-2 focus-visible:ring-cream"
        >
          <span className="truncate">{business.name}</span>
          <ChevronDownSmall className="size-4 shrink-0 text-cream/70" />
        </AriaButton>
        <Popover
          placement="bottom start"
          offset={8}
          className={cx(MENU_POPOVER_SURFACE, MENU_POPOVER_COMPACT, 'w-64')}
        >
          <Menu
            className="flex w-full flex-col gap-1 outline-none"
            aria-label={t('business.switch')}
          >
            {memberships.map((membership) => (
              <MenuItem
                key={membership.business.id}
                id={membership.business.id}
                textValue={membership.business.name}
                className={cx(MENU_ITEM, MENU_ITEM_COMPACT, MENU_ITEM_INTERACTIVE)}
                onAction={() => selectBusiness(membership.business.id)}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body-medium text-text-primary">
                    {membership.business.name}
                  </span>
                  <span className="text-caption-1-regular text-text-secondary">
                    {t(`app.role.${membership.role}` as TranslationKey)}
                  </span>
                </span>
                {membership.business.id === business.id ? (
                  <span className="shrink-0 rounded-full bg-background-tertiary-default px-2 py-0.5 text-caption-1-semibold text-text-secondary">
                    {t('business.current')}
                  </span>
                ) : null}
              </MenuItem>
            ))}
            <Separator className="my-1 h-px bg-separator-border" />
            <MenuItem
              id="add-business"
              textValue={t('business.add')}
              className={cx(MENU_ITEM, MENU_ITEM_COMPACT, MENU_ITEM_INTERACTIVE)}
              onAction={() => setAdding(true)}
            >
              <RiAddLine className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
              <span className="text-body-medium text-text-primary">{t('business.add')}</span>
            </MenuItem>
            <MenuItem
              id="join-business"
              textValue={t('business.join')}
              className={cx(MENU_ITEM, MENU_ITEM_COMPACT, MENU_ITEM_INTERACTIVE)}
              onAction={() => setJoining(true)}
            >
              <RiLoginBoxLine
                className="size-4 shrink-0 text-foreground-icon-secondary"
                aria-hidden
              />
              <span className="text-body-medium text-text-primary">{t('business.join')}</span>
            </MenuItem>
          </Menu>
        </Popover>
      </MenuTrigger>

      {adding ? (
        <AddBusinessDialog
          owned={owned}
          onClose={() => setAdding(false)}
          onCreated={async (id) => {
            setAdding(false);
            await refresh();
            selectBusiness(id);
          }}
        />
      ) : null}

      {joining ? (
        <JoinBusinessDialog
          onClose={() => setJoining(false)}
          onJoined={async (id) => {
            setJoining(false);
            await refresh();
            selectBusiness(id);
          }}
        />
      ) : null}
    </>
  );
}

export function JoinBusinessDialog({
  onClose,
  onJoined,
}: {
  onClose: () => void;
  onJoined: (businessId: string) => void | Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const join = async () => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    setPending(null);
    const response = await supabase.rpc('join_business_by_code', { p_code: trimmed });
    setBusy(false);
    if (response.error) {
      setError(response.error.message || t('business.joinFailed'));
      return;
    }
    const result = response.data as {
      business_id: string;
      business_name: string;
      status: 'active' | 'pending';
    } | null;
    if (!result) {
      setError(t('business.joinFailed'));
      return;
    }
    if (result.status === 'active') {
      await onJoined(result.business_id);
    } else {
      setPending(`${t('business.joinPending')} (${result.business_name})`);
      setCode('');
    }
  };

  return (
    <Modal
      isOpen
      size="sm"
      onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}
      aria-label={t('business.joinTitle')}
    >
      <ModalHeader title={t('business.joinTitle')} description={t('business.joinBody')} />
      <ModalBody>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void join();
          }}
        >
          {pending ? <Alert tone="success">{pending}</Alert> : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t('business.joinCode')}
            placeholder="ABCD2345"
            maxLength={10}
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
          />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          loading={busy}
          disabled={!code.trim()}
          cta="enter"
          onClick={() => void join()}
        >
          {t('business.joinSave')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function AddBusinessDialog({
  owned,
  onClose,
  onCreated,
}: {
  owned: number;
  onClose: () => void;
  onCreated: (businessId: string) => void | Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const atLimit = owned >= FREE_BUSINESS_LIMIT;

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;

    setBusy(true);
    setError(null);
    try {
      const id = await createBusiness(trimmed);
      await onCreated(id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('business.addFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      size="sm"
      onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}
      aria-label={t('business.addTitle')}
    >
      <ModalHeader title={t('business.addTitle')} description={t('business.addBody')} />
      <ModalBody>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {atLimit ? <Alert>{t('business.limitBody')}</Alert> : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t('business.addName')}
            placeholder={t('business.addPlaceholder')}
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <p className="text-caption-1-regular text-text-secondary">
            {owned} {t('business.owned')}
          </p>
        </form>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          loading={busy}
          disabled={!name.trim()}
          cta="add"
          onClick={() => void save()}
        >
          {t('business.addSave')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
