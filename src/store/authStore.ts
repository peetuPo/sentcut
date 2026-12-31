import { create } from 'zustand';
import { apiUrl } from '../lib/paths.ts';
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts';

export type AuthMode = 'supabase' | 'local';

export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  mode: AuthMode;
}

interface AuthState {
  user: AppUser | null;
  loading: boolean;
  initialized: boolean;
  authError: string | null;
  init: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<{ needsConfirmation: boolean }>;
  signInWithGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updateAccount: (updates: { displayName?: string; email?: string; password?: string }) => Promise<void>;
  deleteCloudAccount: () => Promise<void>;
  enterLocalWorkspace: () => void;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const LOCAL_SESSION_KEY = 'mvs.local_workspace_active';
const LOCAL_USER: AppUser = {
  id: 'local-workspace',
  email: 'Local workspace',
  displayName: 'Local workspace',
  mode: 'local',
};

let authListenerAttached = false;

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: false,
  initialized: false,
  authError: null,

  init: async () => {
    if (!isSupabaseConfigured || !supabase) {
      const localActive = localStorage.getItem(LOCAL_SESSION_KEY) === '1';
      set({
        user: localActive ? LOCAL_USER : null,
        initialized: true,
        loading: false,
      });
      return;
    }

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        set({ authError: error.message, initialized: true, user: null });
        return;
      }

      const sessionUser = data.session?.user;
      set({
        user: sessionUser
          ? {
              id: sessionUser.id,
              email: sessionUser.email ?? '',
              displayName:
                (sessionUser.user_metadata?.full_name as string | undefined) ||
                (sessionUser.user_metadata?.name as string | undefined) ||
                sessionUser.email ||
                'Account',
              mode: 'supabase',
            }
          : null,
        initialized: true,
      });

      if (!authListenerAttached) {
        authListenerAttached = true;
        supabase.auth.onAuthStateChange((_event, session) => {
          const u = session?.user;
          set({
            user: u
              ? {
                  id: u.id,
                  email: u.email ?? '',
                  displayName:
                    (u.user_metadata?.full_name as string | undefined) ||
                    (u.user_metadata?.name as string | undefined) ||
                    u.email ||
                    'Account',
                  mode: 'supabase',
                }
              : null,
            initialized: true,
          });
        });
      }
    } catch (err) {
      set({
        authError: err instanceof Error ? err.message : 'Unable to check session.',
        initialized: true,
      });
    }
  },

  signInWithEmail: async (email, password) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    set({ loading: true, authError: null });
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      set({ authError: message });
      throw err;
    } finally {
      set({ loading: false });
    }
  },

  signUpWithEmail: async (email, password, displayName) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    set({ loading: true, authError: null });
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: displayName.trim() },
          emailRedirectTo: window.location.origin,
        },
      });
      if (error) throw error;
      return { needsConfirmation: !data.session };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create account.';
      set({ authError: message });
      throw err;
    } finally {
      set({ loading: false });
    }
  },

  signInWithGoogle: async () => {
    if (!supabase) throw new Error('Supabase is not configured.');
    set({ loading: true, authError: null });
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) throw error;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in failed.';
      set({ authError: message, loading: false });
      throw err;
    }
  },

  resetPassword: async (email) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    set({ loading: true, authError: null });
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not send reset email.';
      set({ authError: message });
      throw err;
    } finally {
      set({ loading: false });
    }
  },

  updateAccount: async (updates) => {
    if (!supabase) throw new Error('Account settings are unavailable.');
    const attributes: {
      email?: string;
      password?: string;
      data?: { full_name: string };
    } = {};
    if (updates.email) attributes.email = updates.email.trim();
    if (updates.password) attributes.password = updates.password;
    if (updates.displayName !== undefined) {
      attributes.data = { full_name: updates.displayName.trim() };
    }

    set({ loading: true, authError: null });
    try {
      const { data, error } = await supabase.auth.updateUser(attributes);
      if (error) throw error;
      if (data.user) {
        set({
          user: {
            id: data.user.id,
            email: data.user.email ?? '',
            displayName:
              (data.user.user_metadata?.full_name as string | undefined) ||
              data.user.email ||
              'Account',
            mode: 'supabase',
          },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update account settings.';
      set({ authError: message });
      throw err;
    } finally {
      set({ loading: false });
    }
  },

  deleteCloudAccount: async () => {
    if (!supabase) throw new Error('Account deletion is unavailable.');
    set({ loading: true, authError: null });
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error('Sign in again before deleting your account.');

      const response = await fetch(apiUrl('/api/account/delete'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || 'Could not complete account deletion.');
      }

      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
      if (signOutError) {
        set({ user: null, initialized: true });
        throw new Error(
          'Your account was deleted, but this browser could not clear its saved sign-in. Please clear site data before using Sentcut again.'
        );
      }
      localStorage.removeItem(LOCAL_SESSION_KEY);
      set({ user: null, initialized: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not complete account deletion.';
      set({ authError: message });
      throw err;
    } finally {
      set({ loading: false });
    }
  },

  enterLocalWorkspace: () => {
    localStorage.setItem(LOCAL_SESSION_KEY, '1');
    set({ user: LOCAL_USER, authError: null });
  },

  signOut: async () => {
    set({ loading: true, authError: null });
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
      localStorage.removeItem(LOCAL_SESSION_KEY);
      set({ user: null });
    } finally {
      set({ loading: false });
    }
  },

  clearError: () => set({ authError: null }),
}));
