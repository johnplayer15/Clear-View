import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Eye, EyeOff, Lock, Moon, Sun, User } from 'lucide-react';
import { verifyLogin, type AuthSession } from '../utils/auth.ts';
import { DotSolarSystem } from './DotSolarSystem.tsx';

interface LoginPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: (next: 'dark' | 'light') => void;
  onLoginSuccess: (session: AuthSession) => void;
  onBackToStudio?: () => void;
}

export function LoginPage({ theme, onToggleTheme, onLoginSuccess, onBackToStudio }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const session = await verifyLogin(username, password);
      if (!session) {
        setError('Invalid username or password.');
        return;
      }
      onLoginSuccess(session);
    } catch {
      setError('Authentication failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-zinc-100 text-zinc-950 dark:bg-[#050505] dark:text-zinc-50 transition-colors duration-200">
      {/* Dot-Matrix Solar System Canvas Background */}
      <DotSolarSystem theme={theme} />

      {/* Top Bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-[1280px] items-center justify-between gap-8 px-6 py-5">
        <div className="flex items-center gap-4">
          <span className="font-doto text-xl font-bold tracking-tight text-zinc-950 dark:text-white whitespace-nowrap shrink-0">
            CLEARFRAME
          </span>
          {onBackToStudio && (
            <button
              type="button"
              onClick={onBackToStudio}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300/80 bg-white/85 px-3 py-1.5 text-xs font-medium text-zinc-700 backdrop-blur-md transition-colors hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950/85 dark:text-zinc-300 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Studio</span>
            </button>
          )}
        </div>

        {/* Black / White Theme Switcher */}
        <div
          role="group"
          aria-label="Theme mode"
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-300/80 bg-white/85 p-1 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/85"
        >
          <button
            type="button"
            onClick={() => onToggleTheme('light')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              theme === 'light'
                ? 'bg-zinc-950 text-white'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            <span>White</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleTheme('dark')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              theme === 'dark'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            <span>Black</span>
          </button>
        </div>
      </header>

      {/* Main Login Area: Right-aligned on desktop so Solar System Sun is completely unobstructed */}
      <main className="relative z-10 mx-auto flex w-full max-w-[1280px] flex-1 items-center justify-center px-6 py-8 lg:justify-end lg:pr-16">
        <div className="w-full max-w-[400px] rounded-2xl border border-zinc-300/90 bg-white/88 p-7 shadow-xl shadow-black/5 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/88 dark:shadow-black/50">
          <div>
            <p className="font-mono-tabular text-xs font-semibold uppercase tracking-widest text-[#D71921]">
              Studio Access
            </p>
            <h1 className="font-doto mt-2 text-3xl font-bold tracking-tight text-zinc-950 dark:text-white">
              Sign In
            </h1>
            <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
              Enter your studio credentials to compress, resize, and upscale images.
            </p>
          </div>

          {error && (
            <div className="mt-5 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#D71921]" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
              >
                Username
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  required
                  className="w-full rounded-xl border border-zinc-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:placeholder:text-zinc-500 dark:focus:border-white"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full rounded-xl border border-zinc-300 bg-white py-2.5 pr-10 pl-10 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:placeholder:text-zinc-500 dark:focus:border-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 px-5 py-3 font-doto text-sm font-bold tracking-wide text-white transition-colors hover:bg-[#D71921] disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#D71921] dark:hover:text-white"
            >
              <span>{isSubmitting ? 'Verifying...' : 'Enter Studio'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-zinc-200 pt-4 font-mono-tabular text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <span>Default login</span>
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">admin / admin</span>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-zinc-200/80 bg-white/75 backdrop-blur-md dark:border-zinc-900 dark:bg-black/75">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center justify-between gap-2 px-6 py-4 text-xs text-zinc-600 dark:text-zinc-400 sm:flex-row">
          <span className="font-doto font-bold text-zinc-950 dark:text-white">CLEARFRAME</span>
          <p className="font-doto font-semibold tracking-wide text-zinc-900 dark:text-zinc-100">
            Developed by NAAVE SOLUTIONS 2026
          </p>
        </div>
      </footer>
    </div>
  );
}
