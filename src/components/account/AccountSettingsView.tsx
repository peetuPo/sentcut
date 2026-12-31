import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, UserCircle } from '@phosphor-icons/react';
import { useAuthStore } from '../../store/authStore.ts';
import { clearCurrentBrowserAccountData } from '../../lib/accountData.ts';
import {
  createBillingPortalSession,
  createCheckoutSession,
  fetchBillingStatus,
  formatBillingInterval,
  formatBillingPrice,
  type BillingStatus,
} from '../../lib/billing.ts';
import { routeUrl } from '../../lib/paths.ts';
import { Button } from '../ui/Button.tsx';

interface AccountSettingsViewProps {
  onBack: () => void;
  backLabel: string;
}

const sectionClass =
  'grid gap-4 border-b border-[#29292E] py-6 sm:grid-cols-[minmax(170px,0.8fr)_minmax(0,1.2fr)] sm:gap-10 sm:py-7';
const sectionTitleClass = 'text-[13px] font-medium text-[#E7E7E9]';
const sectionDescriptionClass = 'mt-1.5 text-[11px] leading-5 text-[#8E8E93]';
const fieldClass =
  'box-border h-[38px] w-full min-w-0 max-w-full rounded-[6px] bg-[#1C1C1F] px-3 text-[12px] text-[#F2F2F3] ring-1 ring-[#2C2C31] focus:outline-none focus:ring-[#65656C]';

export function AccountSettingsView({ onBack, backLabel }: AccountSettingsViewProps) {
  const user = useAuthStore((s) => s.user);
  const loading = useAuthStore((s) => s.loading);
  const updateAccount = useAuthStore((s) => s.updateAccount);
  const deleteCloudAccount = useAuthStore((s) => s.deleteCloudAccount);
  const signOut = useAuthStore((s) => s.signOut);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteComplete, setDeleteComplete] = useState(false);
  const [localCleanupPending, setLocalCleanupPending] = useState(false);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName);
    setEmail(user.email === 'Local workspace' ? '' : user.email);
    setNewPassword('');
    setPasswordConfirmation('');
    setConfirmText('');
    setAcknowledged(false);
    setError(null);
    setNotice(null);
    setDeleteConfirmOpen(false);
    setDeleteBusy(false);
    setDeleteComplete(false);
    setLocalCleanupPending(false);
    setDeletingUserId(null);
  }, [user]);

  useEffect(() => {
    if (user?.mode !== 'supabase') {
      setBillingStatus(null);
      setBillingError(null);
      setBillingLoading(false);
      return;
    }

    let mounted = true;
    setBillingStatus(null);
    setBillingLoading(true);
    setBillingError(null);
    void fetchBillingStatus()
      .then((status) => {
        if (mounted) setBillingStatus(status);
      })
      .catch((err) => {
        if (mounted) {
          setBillingError(err instanceof Error ? err.message : 'Could not load subscription status.');
        }
      })
      .finally(() => {
        if (mounted) setBillingLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [user?.id, user?.mode]);

  const handleProfileSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!displayName.trim()) {
      setError('Enter a display name.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await updateAccount({ displayName });
      setNotice('Your profile has been updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your profile.');
    }
  };

  const handleEmailSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await updateAccount({ email });
      setNotice('Check your email for a confirmation link to finish changing your address.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your email.');
    }
  };

  const handlePasswordSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword.length < 6) {
      setError('Your new password must be at least 6 characters.');
      return;
    }
    if (newPassword !== passwordConfirmation) {
      setError('The passwords do not match.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await updateAccount({ password: newPassword });
      setNewPassword('');
      setPasswordConfirmation('');
      setNotice('Your password has been updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your password.');
    }
  };

  const handleDelete = async () => {
    if (!user || !acknowledged) return;
    const expectedText = user.mode === 'local' ? 'DELETE' : user.email;
    if (confirmText !== expectedText) {
      setError(user.mode === 'local' ? 'Type DELETE to confirm.' : 'Enter your account email exactly.');
      return;
    }
    setError(null);
    setNotice(null);
    setDeletingUserId(user.id);
    setDeleteBusy(true);

    try {
      if (user.mode === 'local') {
        await clearCurrentBrowserAccountData(user.id);
        await signOut();
        onBack();
        return;
      }

      await deleteCloudAccount();
      setDeleteComplete(true);
      try {
        await clearCurrentBrowserAccountData(user.id);
        onBack();
      } catch (err) {
        setLocalCleanupPending(true);
        setError(
          `Your account was deleted, but this browser's local data could not be fully cleared: ${
            err instanceof Error ? err.message : 'storage cleanup failed'
          }`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the deletion request.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const retryLocalCleanup = async () => {
    if (!deletingUserId) return;
    setError(null);
    try {
      await clearCurrentBrowserAccountData(deletingUserId);
      onBack();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Local data could not be cleared: ${err.message}`
          : 'Local data could not be cleared.'
      );
    }
  };

  const handleSignOut = async () => {
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out.');
    }
  };

  const handleBillingAction = async () => {
    setBillingError(null);
    setBillingBusy(true);
    try {
      const url = billingStatus?.hasAccess
        ? await createBillingPortalSession()
        : await createCheckoutSession();
      window.location.assign(url);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : 'Could not open Stripe billing.');
      setBillingBusy(false);
    }
  };

  const isLocal = user?.mode === 'local';
  const closeBlocked = deleteBusy || (deleteComplete && localCleanupPending);

  return (
    <main className="h-full w-full overflow-y-auto bg-[#0B0B0C]">
      <div className="mx-auto w-full max-w-[920px] px-5 sm:px-8">
        <header className="sticky top-0 z-20 -mx-5 flex h-[64px] items-center justify-between border-b border-[#232327] bg-[#0B0B0C]/95 px-5 backdrop-blur sm:-mx-8 sm:px-8">
          <button
            type="button"
            disabled={closeBlocked}
            onClick={onBack}
            className="group inline-flex items-center gap-2 text-[12px] text-[#A2A2A8] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowLeft size={15} weight="bold" />
            {backLabel}
          </button>
          {user && !deleteComplete && (
            <Button variant="ghost" disabled={loading} onClick={() => void handleSignOut()}>
              Sign out
            </Button>
          )}
        </header>

        <div className="mx-auto max-w-[760px] pb-16">
          {deleteComplete ? (
            <section className="py-10">
              <p className="text-[10px] uppercase tracking-[0.16em] text-[#77777E]">
                Account
              </p>
              <h1 className="mt-2 text-[28px] font-medium tracking-[-0.035em] text-white">
                Account deleted
              </h1>
              <p className="mt-3 max-w-[480px] text-[12px] leading-5 text-[#A2A2A8]">
                Your Sentcut account and associated cloud data have been deleted.
              </p>
              {localCleanupPending && (
                <>
                  <p role="alert" className="mt-5 text-[12px] leading-5 text-[#E88A8A]">
                    {error}
                  </p>
                  <Button
                    variant="secondary"
                    className="mt-4"
                    onClick={() => void retryLocalCleanup()}
                  >
                    Retry browser data cleanup
                  </Button>
                </>
              )}
            </section>
          ) : !user ? (
            <section className="py-10">
              <h1 className="text-[28px] font-medium tracking-[-0.035em] text-white">
                Account settings
              </h1>
              <p className="mt-3 text-[12px] leading-5 text-[#A2A2A8]">
                Your account is no longer signed in. Return to Projects to continue.
              </p>
            </section>
          ) : (
            <>
              <section className="border-b border-[#29292E] py-8">
                <p className="text-[10px] uppercase tracking-[0.16em] text-[#77777E]">
                  Workspace
                </p>
                <h1 className="mt-2 text-[30px] font-medium tracking-[-0.04em] text-white sm:text-[34px]">
                  Account settings
                </h1>
                <p className="mt-2 max-w-[520px] text-[12px] leading-5 text-[#8E8E93]">
                  Manage your profile, subscription, and account security.
                </p>
                <div className="mt-5 flex min-w-0 items-center gap-2 text-[12px] text-[#A2A2A8]">
                  <UserCircle size={17} className="shrink-0 text-[#77777E]" aria-hidden="true" />
                  <span className="min-w-0 break-all">
                    {isLocal ? 'Local workspace · stored in this browser' : user.email}
                  </span>
                </div>
                {isLocal && (
                  <p className="mt-2 max-w-[520px] text-[11px] leading-5 text-[#77777E]">
                    Projects and uploaded media in this workspace are kept in this browser.
                  </p>
                )}
              </section>

              {notice && (
                <p
                  role="status"
                  className="mt-5 border-l-2 border-[#65A77A] pl-3 text-[11px] leading-5 text-[#A6D9B6]"
                >
                  {notice}
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="mt-5 border-l-2 border-[#C86565] pl-3 text-[11px] leading-5 text-[#E88A8A]"
                >
                  {error}
                </p>
              )}

              {!isLocal && (
                <>
                  <section className={sectionClass}>
                    <div>
                      <h2 className={sectionTitleClass}>Subscription</h2>
                      <p className={sectionDescriptionClass}>
                        Review your plan and manage billing through Stripe.
                      </p>
                    </div>
                    <div className="min-w-0">
                      {billingLoading ? (
                        <p className="text-[11px] text-[#8E8E93]">Loading subscription…</p>
                      ) : billingStatus ? (
                        <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#E7E7E9]">
                              {formatBillingPrice(billingStatus.price)} /{' '}
                              {formatBillingInterval(billingStatus.price)}
                            </p>
                            <p className="mt-1 text-[11px] text-[#8E8E93]">
                              {billingStatus.hasAccess
                                ? billingStatus.subscriptionStatus === 'trialing'
                                  ? `Free trial${billingStatus.currentPeriodEnd ? ` ends ${new Date(billingStatus.currentPeriodEnd).toLocaleDateString()}` : ''}.`
                                  : 'Subscription active.'
                                : 'No active subscription.'}
                            </p>
                          </div>
                          <Button
                            variant="secondary"
                            disabled={billingBusy}
                            onClick={() => void handleBillingAction()}
                          >
                            {billingBusy
                              ? 'Opening Stripe…'
                              : billingStatus.hasAccess
                                ? 'Manage subscription'
                                : 'Start subscription'}
                          </Button>
                        </div>
                      ) : null}
                      {billingError && (
                        <p role="alert" className="mt-3 break-words text-[11px] leading-5 text-[#E88A8A]">
                          {billingError}
                        </p>
                      )}
                    </div>
                  </section>

                  <section className={sectionClass}>
                    <div>
                      <h2 className={sectionTitleClass}>Profile</h2>
                      <p className={sectionDescriptionClass}>
                        Choose the name shown with your account.
                      </p>
                    </div>
                    <form
                      onSubmit={(event) => void handleProfileSave(event)}
                      className="w-full max-w-[420px] space-y-3"
                    >
                      <label
                        className="block text-[11px] text-[#A2A2A8]"
                        htmlFor="account-display-name"
                      >
                        Display name
                      </label>
                      <input
                        id="account-display-name"
                        autoComplete="name"
                        value={displayName}
                        onChange={(event) => setDisplayName(event.target.value)}
                        className={fieldClass}
                      />
                      <Button type="submit" variant="secondary" disabled={loading}>
                        Save changes
                      </Button>
                    </form>
                  </section>

                  <section className={sectionClass}>
                    <div>
                      <h2 className={sectionTitleClass}>Email address</h2>
                      <p className={sectionDescriptionClass}>
                        A confirmation link will be sent when you change your email.
                      </p>
                    </div>
                    <form
                      onSubmit={(event) => void handleEmailSave(event)}
                      className="w-full max-w-[420px] space-y-3"
                    >
                      <label
                        className="block text-[11px] text-[#A2A2A8]"
                        htmlFor="account-email"
                      >
                        New email address
                      </label>
                      <input
                        id="account-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        className={fieldClass}
                      />
                      <Button type="submit" variant="secondary" disabled={loading}>
                        Change email
                      </Button>
                    </form>
                  </section>

                  <section className={sectionClass}>
                    <div>
                      <h2 className={sectionTitleClass}>Password &amp; security</h2>
                      <p className={sectionDescriptionClass}>
                        Use at least 6 characters for your new password.
                      </p>
                    </div>
                    <form
                      onSubmit={(event) => void handlePasswordSave(event)}
                      className="w-full max-w-[420px] space-y-3"
                    >
                      <label
                        className="block text-[11px] text-[#A2A2A8]"
                        htmlFor="account-password"
                      >
                        New password
                      </label>
                      <input
                        id="account-password"
                        type="password"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        className={fieldClass}
                      />
                      <input
                        type="password"
                        autoComplete="new-password"
                        aria-label="Confirm new password"
                        placeholder="Confirm new password"
                        value={passwordConfirmation}
                        onChange={(event) => setPasswordConfirmation(event.target.value)}
                        className={fieldClass}
                      />
                      <Button type="submit" variant="secondary" disabled={loading}>
                        Update password
                      </Button>
                    </form>
                  </section>
                </>
              )}

              <section className="grid gap-4 border-t border-[#3A2929] py-7 sm:grid-cols-[minmax(170px,0.8fr)_minmax(0,1.2fr)] sm:gap-10">
                <div>
                  <h2 className="text-[13px] font-medium text-[#E88A8A]">
                    {isLocal ? 'Delete local workspace' : 'Delete account'}
                  </h2>
                  <p className={sectionDescriptionClass}>
                    {isLocal
                      ? 'Permanently remove this browser’s local projects, media, and settings.'
                      : 'Permanently delete your account, cloud records, and files. Any active subscription will be canceled. This browser’s local project and media data will also be cleared.'}
                  </p>
                  {!isLocal && (
                    <p className="mt-2 text-[11px] leading-5 text-[#77777E]">
                      Local data on other browsers or devices cannot be erased remotely.
                    </p>
                  )}
                </div>
                <div>
                  {!deleteConfirmOpen && (
                    <Button
                      variant="destructive"
                      onClick={() => {
                        setDeleteConfirmOpen(true);
                        setError(null);
                      }}
                    >
                      {isLocal ? 'Delete local data' : 'Delete account'}
                    </Button>
                  )}
                  {deleteConfirmOpen && (
                    <div className="w-full max-w-[420px] space-y-3">
                      <label
                        className="block text-[11px] text-[#C4B0B0]"
                        htmlFor="account-delete-confirm"
                      >
                        {isLocal ? 'Type DELETE to confirm' : 'Type your account email to confirm'}
                      </label>
                      <input
                        id="account-delete-confirm"
                        value={confirmText}
                        onChange={(event) => setConfirmText(event.target.value)}
                        autoComplete="off"
                        className={fieldClass}
                      />
                      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-5 text-[#A2A2A8]">
                        <input
                          type="checkbox"
                          checked={acknowledged}
                          onChange={(event) => setAcknowledged(event.target.checked)}
                          className="mt-1 accent-white"
                        />
                        I understand this deletion is permanent and that other browsers and devices
                        must be cleared separately.
                      </label>
                      <div className="flex flex-col-reverse gap-2 sm:flex-row">
                        <Button
                          variant="secondary"
                          disabled={deleteBusy}
                          onClick={() => {
                            setDeleteConfirmOpen(false);
                            setConfirmText('');
                            setAcknowledged(false);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="destructive"
                          disabled={
                            deleteBusy ||
                            loading ||
                            !acknowledged ||
                            confirmText !== (isLocal ? 'DELETE' : user.email)
                          }
                          onClick={() => void handleDelete()}
                        >
                          {deleteBusy ? 'Deleting…' : 'Delete permanently'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          <footer className="flex flex-wrap gap-5 border-t border-[#232327] py-5 text-[11px] text-[#77777E]">
            <a href={routeUrl('privacy')} target="_blank" rel="noopener" className="hover:text-white">
              Privacy
            </a>
            <a href={routeUrl('terms')} target="_blank" rel="noopener" className="hover:text-white">
              Terms
            </a>
          </footer>
        </div>
      </div>
    </main>
  );
}
