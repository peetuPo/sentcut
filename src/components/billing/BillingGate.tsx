import { useEffect, useState, type ReactNode } from 'react';
import { Leaf } from '@phosphor-icons/react';
import { useToastStore } from '../../store/toastStore.ts';
import { useAuthStore } from '../../store/authStore.ts';
import {
  confirmCheckoutSession,
  createBillingPortalSession,
  createCheckoutSession,
  fetchBillingStatus,
  formatBillingInterval,
  formatBillingPrice,
  type BillingStatus,
} from '../../lib/billing.ts';
import { APP_BASE_URL, assetUrl } from '../../lib/paths.ts';
import { Button } from '../ui/Button.tsx';

interface BillingGateProps {
  children: ReactNode;
}

export function BillingGate({ children }: BillingGateProps) {
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);
  const showToast = useToastStore((state) => state.show);
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.mode !== 'supabase') return;
    let mounted = true;
    let successToastShown = false;

    const loadStatus = async () => {
      setError(null);
      let confirmationError: string | null = null;
      const url = new URL(window.location.href);
      const checkoutSessionId = url.searchParams.get('session_id');

      if (checkoutSessionId) {
        try {
          await confirmCheckoutSession(checkoutSessionId);
        } catch (err) {
          confirmationError =
            err instanceof Error ? err.message : 'Could not confirm your checkout.';
        }
      }

      try {
        const nextStatus = await fetchBillingStatus();
        if (!mounted) return;
        setStatus(nextStatus);
        if (checkoutSessionId && nextStatus.hasAccess) {
          url.searchParams.delete('billing');
          url.searchParams.delete('session_id');
          window.history.replaceState(
            window.history.state,
            '',
            `${url.pathname}${url.search}${url.hash}`
          );
          if (nextStatus.hasAccess && !successToastShown) {
            showToast('Your subscription is active.');
            successToastShown = true;
          }
        } else if (checkoutSessionId) {
          setError(
            confirmationError ??
              'Checkout returned successfully, but subscription access is not active yet. Refresh this page to retry confirmation.'
          );
        }
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Could not load subscription details.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void loadStatus();
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadStatus();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [showToast, user?.id, user?.mode]);

  const startSubscription = async () => {
    setBusy(true);
    setError(null);
    try {
      const nextUrl =
        status?.needsPaymentAction && status.hasCustomer
          ? await createBillingPortalSession()
          : await createCheckoutSession();
      window.location.assign(nextUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start subscription checkout.');
      setBusy(false);
    }
  };

  if (user?.mode !== 'supabase' || status?.hasAccess) return <>{children}</>;

  if (loading && !status) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-[#141416]">
        <p className="text-[13px] text-[#A2A2A8]">checking subscription…</p>
      </main>
    );
  }

  return (
    <main className="flex h-full w-full flex-col overflow-y-auto bg-[#141416] px-5">
      <header className="mx-auto flex h-[64px] w-full max-w-[1080px] shrink-0 items-center justify-between">
        <a href={APP_BASE_URL} aria-label="sentcut home">
          <img src={assetUrl('brand/sentcut-logo-white.svg')} alt="sentcut" className="h-[22px] w-auto" />
        </a>
        <Button variant="secondary" disabled={busy} onClick={() => void signOut()}>
          Sign out
        </Button>
      </header>
      <section className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-10">
        <h1 className="mt-2 text-[28px] font-medium tracking-[-0.035em] text-white">
          {status?.needsPaymentAction ? 'Update your payment details' : 'Start your subscription'}
        </h1>
        <p className="mt-3 text-[13px] leading-6 text-[#A2A2A8]">
          {status?.needsPaymentAction
            ? 'Your existing subscription needs attention. Update the payment method in Stripe to restore editor access.'
            : `Subscribe to unlock the full editor. Your account is ${user.email}.`}
        </p>

        {status && !status.needsPaymentAction && (
          <div className="mt-7">
            <p className="text-[17px] font-medium text-[#A2A2A8]">
              {formatBillingPrice(status.price)} / {formatBillingInterval(status.price)}
            </p>
            {status.trialDays > 0 ? (
              <p className="mt-2 text-[12px] text-[#A2A2A8]">
                Includes a {status.trialDays}-day free trial. Payment details are collected now;
                billing starts after the trial.
              </p>
            ) : (
              <p className="mt-2 text-[12px] text-[#A2A2A8]">
                Your payment method will be charged by Stripe when you subscribe.
              </p>
            )}
          </div>
        )}

        <p className="mt-5 flex items-start gap-2 text-[12px] leading-5 text-[#A2A2A8]">
          <Leaf size={17} weight="fill" className="mt-0.5 shrink-0 text-[#72C78A]" aria-hidden="true" />
          <span>
            sentcut will contribute{' '}
            <strong className="font-semibold text-white">1.5% of your subscription</strong> to
            removing CO₂ from the atmosphere.
          </span>
        </p>

        {error && (
          <p role="alert" className="mt-5 text-[12px] leading-5 text-[#E88A8A]">
            {error}
          </p>
        )}
        <Button
          variant="primary"
          fullWidth
          disabled={busy || !status}
          className="mt-7"
          onClick={() => void startSubscription()}
        >
          {busy
            ? 'Opening Stripe…'
            : status?.needsPaymentAction
            ? 'Update payment method in Stripe'
            : status?.trialDays
            ? `Start ${status.trialDays}-day free trial`
            : 'Subscribe securely with Stripe'}
        </Button>
        <p className="mt-4 text-[11px] leading-5 text-[#77777E]">
          Cancel anytime. Cancellation takes effect immediately and ends editor access.
        </p>
        <button
          type="button"
          className="mt-5 self-start text-[11px] text-[#8E8E93] underline hover:text-white"
          disabled={loading}
          onClick={() => window.location.reload()}
        >
          Refresh subscription status
        </button>
      </section>
    </main>
  );
}
