import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import type { AuthMode } from '../types';

interface AdminAuthGateProps {
  mode: AuthMode;
  onAuthenticated: (token: string) => void;
}

export function AdminAuthGate({ mode, onAuthenticated }: AdminAuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = mode === 'unclaimed';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Authentication failed');
        return;
      }

      onAuthenticated(data.token);
    } catch {
      setError('Network error while authenticating.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:py-20">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
            {isSetup ? <ShieldCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {isSetup ? 'Set Initial Admin Password' : 'Admin Console Sign In'}
            </h1>
            <p className="text-xs text-slate-500">
              {isSetup
                ? 'First-run setup while ADMIN_PASSWORD is unset'
                : 'Enter your administrator password'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700">
              {isSetup ? 'New Password' : 'Password'}
            </label>
            <input
              id="admin-password"
              type="password"
              required
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSetup ? 'Minimum 6 characters' : 'Enter password'}
              className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="admin-password-confirm" className="block text-sm font-medium text-slate-700">
                Confirm Password
              </label>
              <input
                id="admin-password-confirm"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            {submitting
              ? isSetup
                ? 'Saving Password...'
                : 'Signing In...'
              : isSetup
                ? 'Set Password and Continue'
                : 'Sign In'}
          </button>
        </form>

        {isSetup && (
          <p className="mt-4 text-xs leading-relaxed text-slate-500">
            For production Cloud Run deployments, set the <span className="font-mono">ADMIN_PASSWORD</span>{' '}
            environment variable to override this stored credential.
          </p>
        )}
      </div>
    </div>
  );
}
