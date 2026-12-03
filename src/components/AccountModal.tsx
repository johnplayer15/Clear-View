import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  FolderSearch,
  KeyRound,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ResultRecord, UploadRecord } from '../types.ts';
import {
  addManagedUser,
  deleteManagedUser,
  getActiveUsernameHint,
  hasCustomCredentials,
  listManagedUsers,
  resetDefaultCredentials,
  updateCredentials,
  type ManagedUserSummary,
} from '../utils/auth.ts';
import { formatBytes, formatCountdown, formatTimeClock } from '../utils/format.ts';
import {
  loadAllVaultRecordsForAdmin,
  saveResultRecord,
  saveUploadRecord,
} from '../utils/vaultDb.ts';

type AdminTab = 'settings' | 'users' | 'monitor';

interface AccountModalProps {
  loginGateEnabled: boolean;
  onToggleLoginGate: (enabled: boolean) => void;
  sessionIsolationEnabled: boolean;
  onToggleSessionIsolation: (enabled: boolean) => void;
  onClose: () => void;
  onCredentialsUpdated: (newUsername: string) => void;
  onAdminVaultMutated: () => void;
}

export function AccountModal({
  loginGateEnabled,
  onToggleLoginGate,
  sessionIsolationEnabled,
  onToggleSessionIsolation,
  onClose,
  onCredentialsUpdated,
  onAdminVaultMutated,
}: AccountModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('settings');

  // Admin credentials state
  const [username, setUsername] = useState(() => getActiveUsernameHint());
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isCustom, setIsCustom] = useState(() => hasCustomCredentials());

  // Managed private editor users
  const [managedUsers, setManagedUsers] = useState<ManagedUserSummary[]>(() => listManagedUsers());
  const [newUserName, setNewUserName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');

  // Admin-only monitor of all users' sessions & files before deletion
  const [allUploads, setAllUploads] = useState<UploadRecord[]>([]);
  const [allResults, setAllResults] = useState<ResultRecord[]>([]);
  const [isRefreshingMonitor, setIsRefreshingMonitor] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const thumbUrlsRef = useRef<Map<string, string>>(new Map());

  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const revokeUnusedThumbs = useCallback((uploads: UploadRecord[]) => {
    const activeIds = new Set(uploads.filter((u) => !u.deleted && u.blob).map((u) => u.id));
    for (const [id, url] of thumbUrlsRef.current.entries()) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url);
        thumbUrlsRef.current.delete(id);
      }
    }
    for (const u of uploads) {
      if (!u.deleted && u.blob && !thumbUrlsRef.current.has(u.id)) {
        thumbUrlsRef.current.set(u.id, URL.createObjectURL(u.blob));
      }
    }
  }, []);

  const refreshAdminMonitor = useCallback(async () => {
    setIsRefreshingMonitor(true);
    try {
      const vault = await loadAllVaultRecordsForAdmin();
      revokeUnusedThumbs(vault.uploads);
      setAllUploads(vault.uploads);
      setAllResults(vault.results);
      setNowMs(Date.now());
    } finally {
      setIsRefreshingMonitor(false);
    }
  }, [revokeUnusedThumbs]);

  useEffect(() => {
    void refreshAdminMonitor();
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    const pollTimer = window.setInterval(() => {
      void refreshAdminMonitor();
    }, 3000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(pollTimer);
      for (const url of thumbUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      thumbUrlsRef.current.clear();
    };
  }, [refreshAdminMonitor]);

  const activeUploads = useMemo(
    () => allUploads.filter((u) => !u.deleted),
    [allUploads]
  );

  const uniqueActiveSessions = useMemo(() => {
    const keys = new Set<string>();
    for (const u of activeUploads) {
      keys.add(`${u.ownerUser ?? 'unknown'}:${u.sessionId ?? 'none'}`);
    }
    return keys.size;
  }, [activeUploads]);

  const handleSubmitAdminCreds = async (e: FormEvent) => {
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
      setSavedNotice('Admin credentials updated.');
      onCredentialsUpdated(username.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update credentials.');
    }
  };

  const handleResetAdminCreds = () => {
    resetDefaultCredentials();
    setIsCustom(false);
    setUsername('admin');
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setSavedNotice('Reset admin credentials back to admin / admin.');
    onCredentialsUpdated('admin');
  };

  const handleAddPrivateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);
    try {
      const created = await addManagedUser(newUserName, newUserPassword);
      setManagedUsers(listManagedUsers());
      setNewUserName('');
      setNewUserPassword('');
      setSavedNotice(`Added private editor "${created.username}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create user.');
    }
  };

  const handleRemoveUser = (targetUsername: string) => {
    deleteManagedUser(targetUsername);
    setManagedUsers(listManagedUsers());
    setError(null);
    setSavedNotice(`Removed user "${targetUsername}".`);
  };

  const handleAdminPurgeEntry = async (upload: UploadRecord, linkedResult: ResultRecord | null) => {
    const now = Date.now();
    if (!upload.deleted) {
      await saveUploadRecord({
        ...upload,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'manual',
      });
    }
    if (linkedResult && !linkedResult.deleted) {
      await saveResultRecord({
        ...linkedResult,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'manual',
      });
    }
    await refreshAdminMonitor();
    onAdminVaultMutated();
  };

  const handleLoginGateSwitch = () => {
    const next = !loginGateEnabled;
    onToggleLoginGate(next);
    setError(null);
    setSavedNotice(
      next
        ? 'Login screen enabled. Visitors must sign in to enter.'
        : 'Login screen disabled. Visitors open directly as isolated guests.'
    );
  };

  const handleSessionIsolationSwitch = () => {
    const next = !sessionIsolationEnabled;
    onToggleSessionIsolation(next);
    setError(null);
    setSavedNotice(
      next
        ? 'Private user isolation enabled. Every user & visit only sees its own photos.'
        : 'Session sharing enabled within the same logged-in user account.'
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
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

        {/* Admin Tabs */}
        <div className="border-b border-zinc-200 bg-zinc-50 px-6 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-zinc-200/70 p-1 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => {
                setActiveTab('settings');
                setError(null);
                setSavedNotice(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'settings'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Controls</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('users');
                setError(null);
                setSavedNotice(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'users'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Private Users ({managedUsers.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('monitor');
                setError(null);
                setSavedNotice(null);
                void refreshAdminMonitor();
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'monitor'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <FolderSearch className="h-3.5 w-3.5" />
              <span>All Files ({activeUploads.length})</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#D71921]" />
              <span>{error}</span>
            </div>
          )}

          {savedNotice && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Check className="h-4 w-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* TAB 1: Security Toggles & Admin Credentials */}
          {activeTab === 'settings' && (
            <div className="space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/70">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-950 dark:text-white">
                      Login Screen
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-600 dark:text-zinc-400">
                      {loginGateEnabled
                        ? 'Active — require username and password on entry'
                        : 'Disabled — visitors open directly as isolated guests'}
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

                <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/70">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-950 dark:text-white">
                      Private User Sessions
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-600 dark:text-zinc-400">
                      {sessionIsolationEnabled
                        ? "Active — isolate every user & visit (never show others' photos)"
                        : 'Off — keep same user photos across tabs in this browser'}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={sessionIsolationEnabled}
                    aria-label="Toggle private user sessions"
                    onClick={handleSessionIsolationSwitch}
                    className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      sessionIsolationEnabled
                        ? 'border-[#D71921] bg-[#D71921]'
                        : 'border-zinc-300 bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                        sessionIsolationEnabled ? 'translate-x-8' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Admin Login Credentials
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  Update the administrator username and password (stored locally as a salted SHA-256 hash).
                </p>

                <form onSubmit={(e) => void handleSubmitAdminCreds(e)} className="mt-3.5 space-y-3">
                  <div>
                    <label htmlFor="acct-user" className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Admin Username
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        placeholder="Min 4 chars"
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
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2">
                    {isCustom ? (
                      <button
                        type="button"
                        onClick={handleResetAdminCreds}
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
                      Save Admin Credentials
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* TAB 2: Add & Manage Private Editing Users */}
          {activeTab === 'users' && (
            <div className="space-y-5">
              <div>
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Add Private Editor Account
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  Create accounts for individual users. Each user signs into an isolated workspace and cannot see other users&apos; files or the Admin Dashboard.
                </p>

                <form
                  onSubmit={(e) => void handleAddPrivateUser(e)}
                  className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12"
                >
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Username (e.g. alex)"
                    aria-label="New private user username"
                    className="sm:col-span-5 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
                  />
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="Password (min 4 chars)"
                    aria-label="New private user password"
                    className="sm:col-span-4 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
                  />
                  <button
                    type="submit"
                    className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#D71921] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#b8141b] whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Add User</span>
                  </button>
                </form>
              </div>

              <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Registered Private Editors ({managedUsers.length})
                </h3>

                {managedUsers.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    No private editor accounts created yet. Add one above so users can log in separately.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                    {managedUsers.map((u) => (
                      <div
                        key={u.username}
                        className="flex items-center justify-between gap-4 bg-white px-4 py-2.5 text-xs dark:bg-zinc-950"
                      >
                        <div>
                          <span className="font-mono-tabular font-semibold text-zinc-950 dark:text-white">
                            {u.username}
                          </span>
                          <span className="ml-2 text-zinc-500 dark:text-zinc-400">
                            Private Editor · Added {formatTimeClock(u.createdAt)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveUser(u.username)}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-zinc-800 dark:text-red-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Remove</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Admin-Only Live Monitor of All Users' Sessions & Active Files Before Deletion */}
          {activeTab === 'monitor' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-zinc-950 dark:text-white">
                    All Users&apos; Sessions &amp; Active Files (Before Deletion)
                  </h3>
                  <p className="mt-0.5 font-mono-tabular text-[11px] text-zinc-500 dark:text-zinc-400">
                    {activeUploads.length} active uploads across {uniqueActiveSessions} session
                    {uniqueActiveSessions === 1 ? '' : 's'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void refreshAdminMonitor()}
                  disabled={isRefreshingMonitor}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingMonitor ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {activeUploads.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  No active user uploads or pending files in temporary storage.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {activeUploads.map((up) => {
                    const linkedRes =
                      allResults.find((r) => r.uploadId === up.id && !r.deleted) ?? null;
                    const thumbUrl = thumbUrlsRef.current.get(up.id) ?? null;
                    const upRemaining = up.deleteAt !== null ? Math.max(0, up.deleteAt - nowMs) : null;
                    const resRemaining =
                      linkedRes && linkedRes.deleteAt !== null
                        ? Math.max(0, linkedRes.deleteAt - nowMs)
                        : null;

                    return (
                      <div
                        key={up.id}
                        className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-zinc-200 bg-checkerboard dark:border-zinc-800">
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt={up.originalName}
                                className="h-full w-full object-cover"
                              />
                            ) : null}
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono-tabular font-bold text-[#D71921]">
                                {up.ownerUser ?? 'unknown'}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-zinc-500 dark:text-zinc-400">
                                session:{(up.sessionId ?? 'local').slice(0, 8)}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs font-semibold text-zinc-950 dark:text-white">
                              {up.originalName}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono-tabular text-[11px] text-zinc-600 dark:text-zinc-400">
                              <span>
                                {up.width}×{up.height} · {formatBytes(up.sizeBytes)}
                              </span>
                              {linkedRes && (
                                <>
                                  <span>→</span>
                                  <span>
                                    {linkedRes.format.toUpperCase()} {formatBytes(linkedRes.sizeBytes)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                          <div className="space-y-0.5 text-right font-mono-tabular text-[11px]">
                            <div className="flex items-center justify-end gap-1 text-amber-700 dark:text-amber-400">
                              <Clock className="h-3 w-3" />
                              <span>
                                {upRemaining !== null
                                  ? `Source: ${formatCountdown(upRemaining)}`
                                  : 'Source: Pre-download'}
                              </span>
                            </div>
                            <div className="text-[#D71921] dark:text-[#ff4d55]">
                              {linkedRes
                                ? resRemaining !== null
                                  ? `Result: ${formatCountdown(resRemaining)}`
                                  : 'Result: Ready'
                                : 'Result: None'}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleAdminPurgeEntry(up, linkedRes)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-red-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Purge</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
