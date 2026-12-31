import { useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { UI_EASE } from '../../config/app.ts';
import { isSupabaseConfigured } from '../../lib/supabase.ts';
import { APP_BASE_URL, assetUrl, routeUrl } from '../../lib/paths.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { Button } from '../ui/Button.tsx';
import { HeroShowcase } from '../marketing/HeroShowcase.tsx';

type AuthModeTab = 'signin' | 'signup' | 'reset';

interface AuthViewProps {
  initialMode?: 'signin' | 'signup';
}

export function AuthView({ initialMode = 'signin' }: AuthViewProps) {
  const [mode, setMode] = useState<AuthModeTab>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailEditable, setEmailEditable] = useState(false);
  const [passwordEditable, setPasswordEditable] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const loading = useAuthStore((s) => s.loading);
  const authError = useAuthStore((s) => s.authError);
  const signInWithEmail = useAuthStore((s) => s.signInWithEmail);
  const signUpWithEmail = useAuthStore((s) => s.signUpWithEmail);
  const resetPassword = useAuthStore((s) => s.resetPassword);
  const enterLocalWorkspace = useAuthStore((s) => s.enterLocalWorkspace);
  const clearError = useAuthStore((s) => s.clearError);

  const switchMode = (next: AuthModeTab) => {
    setMode(next);
    setNotice(null);
    setLocalError(null);
    setAcceptedTerms(false);
    clearError();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    setLocalError(null);
    clearError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Enter a valid email address.');
      return;
    }

    if (mode !== 'reset' && password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'signup' && !acceptedTerms) {
      setLocalError('Review and accept the Terms of service and Privacy policy to continue.');
      return;
    }

    try {
      if (mode === 'signin') {
        await signInWithEmail(trimmedEmail, password);
      } else if (mode === 'signup') {
        const result = await signUpWithEmail(trimmedEmail, password, '');
        if (result.needsConfirmation) {
          setNotice('Check your email to confirm your account, then sign in.');
          setMode('signin');
          setPassword('');
        }
      } else {
        await resetPassword(trimmedEmail);
        setNotice('Password reset instructions have been sent to your email.');
      }
    } catch {
      // Error surfaced through authError in store
    }
  };

  const displayedError = localError ?? authError;

  return (
    <main className="min-h-screen w-full overflow-y-auto bg-[#141416]">
      <div className="flex min-h-screen flex-col lg:flex-row">
        <section className="flex min-h-screen w-full flex-col px-4 sm:px-6 lg:w-1/2 lg:px-12">
          <header className="flex h-[64px] shrink-0 items-center justify-between">
          <a href={APP_BASE_URL} aria-label="Sentcut home">
            <img src={assetUrl('brand/sentcut-logo-white.svg')} alt="Sentcut" className="h-[22px] w-auto" />
          </a>
          <a href={APP_BASE_URL} className="text-[12px] text-[#8E8E93] hover:text-white">
            Back to home
          </a>
          </header>
          <div className="flex flex-1 items-start justify-center py-8 lg:items-center">
            <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: UI_EASE }}
        className="w-full max-w-[360px]"
      >
        <h1 className="text-[15px] font-medium text-[#F2F2F3]">
          {mode === 'signin'
            ? 'Sign in'
            : mode === 'signup'
            ? 'Create account'
            : 'Reset password'}
        </h1>
        <p className="mt-1 text-[12px] text-[#8E8E93]">
          {isSupabaseConfigured
            ? mode === 'signin'
              ? 'Enter your credentials to open your projects.'
              : mode === 'signup'
              ? 'Create an account to save and sync your projects.'
              : 'We will email you a link to reset your password.'
            : 'Account sign-in is unavailable right now. You can still use a local workspace in this browser.'}
        </p>

        {!isSupabaseConfigured ? (
          <div className="mt-5 flex flex-col gap-3">
            <div className="rounded-[6px] bg-[#1C1C1F] p-3 text-[11px] leading-relaxed text-[#8E8E93]">
              Sign-in and cloud project sync are not available at the moment. Contact{' '}
              <a className="text-[#F2F2F3] underline" href="mailto:sentcut.support@gmail.com">
                support
              </a>{' '}
              if you need help.
            </div>
            <Button variant="primary" fullWidth onClick={enterLocalWorkspace}>
              Continue in local workspace
            </Button>
            <p className="text-[11px] text-[#55555A]">
              Local workspace stores projects in this browser only.
            </p>
          </div>
        ) : (
          <>
            <form
              onSubmit={handleSubmit}
              className="mt-5 flex flex-col gap-3"
              autoComplete="off"
              noValidate
            >
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#8E8E93]">Email</span>
                <input
                  type="email"
                  autoComplete="off"
                  readOnly={!emailEditable}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onFocus={() => setEmailEditable(true)}
                  className="h-[32px] w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] placeholder-[#55555A] ring-1 ring-transparent transition-colors focus:bg-[#222226] focus:ring-[#3A3A41] focus:outline-none"
                />
              </label>

              {mode !== 'reset' && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-[#8E8E93]">Password</span>
                  <input
                    type="password"
                    autoComplete="off"
                    readOnly={!passwordEditable}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={() => setPasswordEditable(true)}
                    className="h-[32px] w-full rounded-[6px] bg-[#1C1C1F] px-2.5 text-[12px] text-[#F2F2F3] placeholder-[#55555A] ring-1 ring-transparent transition-colors focus:bg-[#222226] focus:ring-[#3A3A41] focus:outline-none"
                  />
                </label>
              )}

              {mode === 'signup' && (
                <label className="flex cursor-pointer items-start gap-2 text-[10px] leading-4 text-[#8E8E93]">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(event) => setAcceptedTerms(event.target.checked)}
                    className="mt-0.5 accent-white"
                  />
                  <span>
                    I agree to the{' '}
                    <a
                      href={routeUrl('terms')}
                      target="_blank"
                      rel="noopener"
                      className="text-[#E7E7E9] underline"
                      onClick={(event) => event.stopPropagation()}
                    >
                      Terms of service
                    </a>{' '}
                    and acknowledge the{' '}
                    <a
                      href={routeUrl('privacy')}
                      target="_blank"
                      rel="noopener"
                      className="text-[#E7E7E9] underline"
                      onClick={(event) => event.stopPropagation()}
                    >
                      Privacy policy
                    </a>
                    .
                  </span>
                </label>
              )}

              {displayedError && (
                <div
                  role="alert"
                  className="rounded-[6px] bg-[rgba(200,75,75,0.14)] px-2.5 py-2 text-[11px] text-[#E88A8A]"
                >
                  {displayedError}
                </div>
              )}

              {notice && (
                <div className="rounded-[6px] bg-[#1C1C1F] px-2.5 py-2 text-[11px] text-[#F2F2F3]">
                  {notice}
                </div>
              )}

              <Button type="submit" variant="primary" fullWidth disabled={loading} className="mt-1 h-[32px]">
                {loading
                  ? 'Please wait...'
                  : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'signup'
                  ? 'Create account'
                  : 'Send reset link'}
              </Button>
            </form>

            <div className="mt-4 flex items-center justify-between text-[11px] text-[#8E8E93]">
              {mode === 'signin' ? (
                <>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="transition-colors hover:text-[#F2F2F3]"
                  >
                    Forgot password?
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="transition-colors hover:text-[#F2F2F3]"
                  >
                    Create account
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="transition-colors hover:text-[#F2F2F3]"
                >
                  Back to sign in
                </button>
              )}
            </div>
          </>
        )}
            </motion.div>
          </div>
          <footer className="flex justify-center gap-5 py-5 text-[11px] text-[#696970]">
          <a href={routeUrl('privacy')} target="_blank" rel="noopener" className="hover:text-white">
            Privacy
          </a>
          <a href={routeUrl('terms')} target="_blank" rel="noopener" className="hover:text-white">
            Terms
          </a>
          </footer>
        </section>
        <aside className="hidden min-h-screen w-1/2 items-center justify-center overflow-hidden bg-[#0B0B0C] px-8 lg:flex">
          <HeroShowcase className="relative mx-auto h-[560px] w-full max-w-[800px]" />
        </aside>
      </div>
    </main>
  );
}
