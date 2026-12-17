import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { businessPinKey, fetchPinEnabled, verifyBusinessPin } from '@/lib/businesses';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { PinInput } from '@/components/ui/PinInput';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';

type Action = () => void | Promise<void>;

interface PinGateValue {
  /** True when this business has a PIN. */
  enabled: boolean;
  /** True after the right PIN was entered in this session. */
  unlocked: boolean;
  /**
   * Runs an action. When a PIN is on and the session is still locked, the PIN
   * prompt opens first and the action runs after it is accepted.
   */
  guard: (action: Action) => void;
}

const PinGateContext = createContext<PinGateValue | null>(null);

export function usePinGate(): PinGateValue {
  const value = useContext(PinGateContext);
  if (!value) throw new Error('usePinGate must be used inside PinGateProvider');
  return value;
}

/**
 * Locks menu editing and destructive actions behind the business's 6-digit PIN.
 * The session unlocks until the page is reloaded or the business changes.
 */
export function PinGateProvider({
  businessId,
  children,
}: {
  businessId: string;
  children: ReactNode;
}) {
  const status = useQuery({
    queryKey: businessPinKey(businessId),
    queryFn: () => fetchPinEnabled(businessId),
    enabled: Boolean(businessId),
  });

  const [unlockedFor, setUnlockedFor] = useState<string | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const enabled = status.data === true;
  const unlocked = enabled && unlockedFor === businessId;

  const guard = useCallback(
    (action: Action) => {
      if (!enabled || unlockedFor === businessId) {
        void action();
        return;
      }
      setPin('');
      setError(null);
      setPending(() => action);
    },
    [enabled, unlockedFor, businessId],
  );

  const close = () => {
    setPending(null);
    setPin('');
    setError(null);
  };

  const submit = async () => {
    if (pin.length !== 6) {
      setError(t('business.pinFormat'));
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const ok = await verifyBusinessPin(businessId, pin);
      if (!ok) {
        setError(t('business.pinWrong'));
        return;
      }
      const action = pending;
      setUnlockedFor(businessId);
      setPending(null);
      setPin('');
      await action?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('business.lockFailed'));
    } finally {
      setBusy(false);
    }
  };

  const value = useMemo<PinGateValue>(
    () => ({ enabled, unlocked, guard }),
    [enabled, unlocked, guard],
  );

  return (
    <PinGateContext.Provider value={value}>
      {children}

      {pending ? (
        <Modal
          isOpen
          size="sm"
          onOpenChange={(open) => (!open && !busy ? close() : undefined)}
          aria-label={t('business.lockTitle')}
        >
          <ModalHeader title={t('business.lockTitle')} />
          <ModalBody>
            <div className="flex flex-col gap-3">
              {error ? <Alert tone="error">{error}</Alert> : null}
              <PinInput
                value={pin}
                onChange={setPin}
                mask
                autoFocus
                invalid={Boolean(error)}
                disabled={busy}
                onEnter={() => void submit()}
              />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              loading={busy}
              disabled={pin.length !== 6}
              cta="enter"
              onClick={() => void submit()}
            >
              {t('business.lockOpen')}
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}
    </PinGateContext.Provider>
  );
}
