import { useEffect, useState, type FormEvent } from 'react';
import { UserCircle } from '@phosphor-icons/react';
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
import { Dialog } from '../ui/Dialog.tsx';

interface AccountSettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function AccountSettingsDialog({ open, onClose }: AccountSettingsDialogProps) {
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
    if (!open || !user) return;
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
  }, [open, user]);

  useEffect(() => {
    if (!open || user?.mode !== 'supabase') {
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
  }, [open, user?.id, user?.mode]);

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
        onClose();
        return;
      }

      await deleteCloudAccount();
      setDeleteComplete(true);
      try {
        await clearCurrentBrowserAccountData(user.id);
        onClose();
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
      onClose();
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
    <Dialog
      open={open}
      title={deleteComplete ? 'Account deleted' : 'Account settings'}
      onClose={() => {
        if (!closeBlocked) onClose();
      }}
      widthClass="max-w-[520px]"
      closeOnEscape={!closeBlocked}
      closeOnBackdrop={!closeBlocked}
    >
      {deleteComplete ? (
        <div className="space-y-4">
          <p className="text-[12px] leading-5 text-[#A2A2A8]">
            Your Sentcut account and associated cloud data have been deleted.
          </p>
          {localCleanupPending && (
            <>
              <p role="alert" className="text-[12px] leading-5 text-[#E88A8A]">
                {error}
              </p>
              <Button variant="secondary" fullWidth onClick={() => void retryLocalCleanup()}>
                Retry browser data cleanup
              </Button>
            </>
          )}
          {!localCleanupPending && (
            <Button variant="primary" fullWidth onClick={onClose}>
              Done
            </Button>
          )}
        </div>
      ) : !user ? (
        <p className="text-[12px] leading-5 text-[#A2A2A8]">
          Your account is no longer signed in. Close this window and return to the home page.
        </p>
      ) : (
        <div className="max-h-[70vh] min-w-0 space-y-4 overflow-x-hidden overflow-y-auto pr-1">
          <section className="flex min-w-0 items-start gap-3 rounded-[8px] border border-[#29292E] bg-[#19191C] p-3">
            <UserCircle size={20} className="mt-0.5 shrink-0 text-[#A2A2A8]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="break-all text-[12px] font-medium text-[#E7E7E9]">
                {isLocal ? 'Local workspace' : user.email}
              </p>
              {isLocal && (
                <p className="mt-1 text-[11px] text-[#8E8E93]">Stored in this browser</p>
              )}
              {isLocal && (
                <p className="mt-2 text-[12px] leading-5 text-[#A2A2A8]">
                  This workspace has no account credentials. Projects and uploaded media are kept in
                  this browser.
                </p>
              )}
            </div>
          </section>

          {!isLocal && (
            <section className="min-w-0 rounded-[8px] border border-[#29292E] bg-[#19191C] p-3">
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h3 className="text-[12px] font-medium text-[#E7E7E9]">Subscription</h3>
                  {billingLoading ? (
                    <p className="mt-2 text-[11px] text-[#8E8E93]">Loading subscription…</p>
                  ) : billingStatus ? (
                    <>
                      <p className="mt-2 text-[11px] text-[#A2A2A8]">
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
                    </>
                  ) : null}
                  {billingError && (
                    <p
                      role="alert"
                      className="mt-2 break-words text-[11px] leading-5 text-[#E88A8A]"
                    >
                      {billingError}
                    </p>
                  )}
                </div>
                <Button
                  variant="secondary"
                  className="shrink-0"
                  disabled={billingLoading || billingBusy || !billingStatus}
                  onClick={() => void handleBillingAction()}
                >
                  {billingBusy
                    ? 'Opening Stripe…'
                    : billingStatus?.hasAccess
                      ? 'Manage subscription'
                      : 'Start subscription'}
                </Button>
              </div>
            </section>
          )}

          {!isLocal && (
            <>
              <form
                onSubmit={(event) => void handleProfileSave(event)}
                className="min-w-0 space-y-2 rounded-[8px] border border-[#29292E] bg-[#19191C] p-3"
              >
                <label className="block text-[11px] text-[#8E8E93]" htmlFor="account-display-name">
                  Display name
                </label>
                <input
                  id="account-display-name"
                  autoComplete="name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  className="box-border h-[36px] w-full min-w-0 max-w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] ring-1 ring-[#2C2C31] focus:outline-none focus:ring-[#65656C]"
                />
                <Button type="submit" variant="secondary" disabled={loading}>
                  Save name
                </Button>
              </form>

              <form
                onSubmit={(event) => void handleEmailSave(event)}
                className="min-w-0 space-y-2 rounded-[8px] border border-[#29292E] bg-[#19191C] p-3"
              >
                <label className="block text-[11px] text-[#8E8E93]" htmlFor="account-email">
                  Email address
                </label>
                <input
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="box-border h-[36px] w-full min-w-0 max-w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] ring-1 ring-[#2C2C31] focus:outline-none focus:ring-[#65656C]"
                />
                <Button type="submit" variant="secondary" disabled={loading}>
                  Change email
                </Button>
              </form>

              <form
                onSubmit={(event) => void handlePasswordSave(event)}
                className="min-w-0 space-y-2 rounded-[8px] border border-[#29292E] bg-[#19191C] p-3"
              >
                <label className="block text-[11px] text-[#8E8E93]" htmlFor="account-password">
                  New password
                </label>
                <input
                  id="account-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className="box-border h-[36px] w-full min-w-0 max-w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] ring-1 ring-[#2C2C31] focus:outline-none focus:ring-[#65656C]"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  aria-label="Confirm new password"
                  placeholder="Confirm new password"
                  value={passwordConfirmation}
                  onChange={(event) => setPasswordConfirmation(event.target.value)}
                  className="box-border h-[36px] w-full min-w-0 max-w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] placeholder-[#696970] ring-1 ring-[#2C2C31] focus:outline-none focus:ring-[#65656C]"
                />
                <Button type="submit" variant="secondary" disabled={loading}>
                  Update password
                </Button>
              </form>
            </>
          )}

          {notice && (
            <p
              role="status"
              className="break-words rounded-[6px] bg-[#1D2922] px-3 py-2 text-[11px] text-[#A6D9B6]"
            >
              {notice}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="break-words rounded-[6px] bg-[rgba(200,75,75,0.14)] px-3 py-2 text-[11px] text-[#E88A8A]"
            >
              {error}
            </p>
          )}

          <section className="min-w-0 rounded-[8px] border border-[#3A2929] bg-[#191416] p-3">
            <h3 className="text-[12px] font-medium text-[#E7E7E9]">
              {isLocal ? 'Delete local workspace' : 'Delete account'}
            </h3>
            <p className="mt-1 text-[11px] leading-5 text-[#8E8E93]">
              {isLocal
                ? 'This permanently removes this browser’s local projects, media and settings.'
                : 'This permanently deletes your account and associated cloud records and files. Any active subscription will be canceled immediately. Sentcut will also clear local project and media data in this browser. Local data on other browsers or devices cannot be erased remotely.'}
            </p>
            {!deleteConfirmOpen && (
              <Button
                variant="destructive"
                className="mt-3"
                onClick={() => {
                  setDeleteConfirmOpen(true);
                  setError(null);
                }}
              >
                {isLocal ? 'Delete local data' : 'Continue to deletion'}
              </Button>
            )}
            {deleteConfirmOpen && (
              <div className="mt-3 min-w-0 space-y-3 rounded-[6px] border border-[#453232] bg-[#141113] p-3">
                <label className="block text-[11px] text-[#C4B0B0]" htmlFor="account-delete-confirm">
                  {isLocal ? 'Type DELETE to confirm' : 'Type your account email to confirm'}
                </label>
                <input
                  id="account-delete-confirm"
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                  autoComplete="off"
                  className="box-border h-[36px] w-full min-w-0 max-w-full rounded-[6px] bg-[#0F0F11] px-2.5 text-[12px] text-[#F2F2F3] ring-1 ring-[#453232] focus:outline-none focus:ring-[#8A5555]"
                />
                <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-5 text-[#A2A2A8]">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                    className="mt-1 accent-white"
                  />
                  I understand this deletion is permanent and that other browsers and devices must
                  be cleared separately.
                </label>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
                    disabled={deleteBusy || loading || !acknowledged || confirmText !== (isLocal ? 'DELETE' : user.email)}
                    onClick={() => void handleDelete()}
                  >
                    {deleteBusy ? 'Deleting…' : 'Delete permanently'}
                  </Button>
                </div>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#29292E] pt-3">
            <div className="flex flex-wrap gap-4 text-[10px] text-[#77777E]">
              <a href={routeUrl('privacy')} target="_blank" rel="noopener" className="hover:text-white">
                Privacy
              </a>
              <a href={routeUrl('terms')} target="_blank" rel="noopener" className="hover:text-white">
                Terms
              </a>
            </div>
            <Button variant="secondary" disabled={loading} onClick={() => void handleSignOut()}>
              Sign out
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
