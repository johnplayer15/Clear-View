import { useState, type FormEvent } from 'react';
import { AlertCircle, Check, KeyRound, Shield, X } from 'lucide-react';
import {
  getActiveUsernameHint,
  hasCustomCredentials,
  resetDefaultCredentials,
  updateCredentials,
} from '../utils/auth.ts';

interface AccountModalProps {
  loginGateEnabled: boolean;
  onToggleLoginGate: (enabled: boolean) => void;
  onClose: () => void;
  onCredentialsUpdated: (newUsername: string) => void;
}

export function AccountModal({
  loginGateEnabled,
  onToggleLoginGate,
  onClose,
  onCredentialsUpdated,
}: AccountModalProps) {
  const [username, setUsername] = useState(() => getActiveUsernameHint());
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [isCustom, setIsCustom] = useState(() => hasCustomCredentials());

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    try {
      await updateCredentials(username, password);
      setIsCustom(true);
      setPassword('');
      setConfirmPassword('');
      setSavedNotice('Credentials updated. Future sign-ins will require this username and password.');
      onCredentialsUpdated(username.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update credentials.');
    }
  };

  const handleReset = () => {
    resetDefaultCredentials();
    setIsCustom(false);
    setUsername('admin');
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setSavedNotice('Reset back to default credentials (admin / admin).');
    onCredentialsUpdated('admin');
  };

  const handleLoginGateSwitch = () => {
    const next = !loginGateEnabled;
    onToggleLoginGate(next);
    setError(null);
    setSavedNotice(
      next
        ? 'Login screen enabled. Signing out or reloading will require credentials.'
        : 'Login screen disabled. Studio will open directly without asking for login.'
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#D71921]" />
            <h2 className="font-doto text-base font-bold text-zinc-950 dark:text-white">
              Admin Dashboard
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Login Screen Gate Toggle */}
        <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-950 dark:text-white">
              Login Screen
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-zinc-600 dark:text-zinc-400">
              {loginGateEnabled
                ? 'Active — require username and password on entry'
                : 'Disabled — open image studio directly'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={loginGateEnabled}
            aria-label="Toggle login screen"
            onClick={handleLoginGateSwitch}
            className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
              loginGateEnabled
                ? 'border-[#D71921] bg-[#D71921]'
                : 'border-zinc-300 bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                loginGateEnabled ? 'translate-x-8' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#D71921]" />
            <span>{error}</span>
          </div>
        )}

        {savedNotice && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{savedNotice}</span>
          </div>
        )}

        <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-zinc-600 dark:text-zinc-400" />
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Access Credentials
            </h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Update your login username and password for this browser (stored locally as a SHA-256 hash).
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-3.5 space-y-3.5">
            <div>
              <label htmlFor="acct-user" className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Username
              </label>
              <input
                id="acct-user"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
              />
            </div>

            <div>
              <label htmlFor="acct-pass" className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                New Password
              </label>
              <input
                id="acct-pass"
                type="password"
                required
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 4 characters"
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
              />
            </div>

            <div>
              <label htmlFor="acct-pass-confirm" className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Confirm Password
              </label>
              <input
                id="acct-pass-confirm"
                type="password"
                required
                minLength={4}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {isCustom ? (
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-medium text-zinc-500 hover:text-[#D71921] dark:text-zinc-400"
                >
                  Reset to admin / admin
                </button>
              ) : (
                <span className="text-xs text-zinc-500 dark:text-zinc-400">Using default admin / admin</span>
              )}

              <button
                type="submit"
                className="rounded-lg bg-zinc-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#D71921] dark:bg-white dark:text-zinc-950 dark:hover:bg-[#D71921] dark:hover:text-white whitespace-nowrap shrink-0"
              >
                Save Credentials
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
