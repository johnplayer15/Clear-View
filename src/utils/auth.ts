const CREDENTIALS_STORAGE_KEY = 'clearframe_auth_credentials_v1';
const PRIVATE_USERS_STORAGE_KEY = 'clearframe_private_users_v1';
const LOGIN_GATE_STORAGE_KEY = 'clearframe_login_gate_enabled_v1';
const SESSION_ISOLATION_STORAGE_KEY = 'clearframe_session_isolation_v1';
const SESSION_ID_STORAGE_KEY = 'clearframe_active_session_id_v1';
const AUTH_SALT = 'clearframe-naave-2026-salt';

export type AuthRole = 'admin' | 'user';

export interface AuthSession {
  username: string;
  role: AuthRole;
}

export interface ManagedUserSummary {
  username: string;
  createdAt: number;
}

interface StoredCredentials {
  username: string;
  hashHex: string;
}

interface StoredManagedUser {
  username: string;
  hashHex: string;
  createdAt: number;
}

export function isLoginGateEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(LOGIN_GATE_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setLoginGateEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(LOGIN_GATE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function isSessionIsolationEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(SESSION_ISOLATION_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setSessionIsolationEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SESSION_ISOLATION_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

let inMemorySessionFallback: string | null = null;

export function getActiveSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = generateSessionId();
    window.sessionStorage.setItem(SESSION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    if (!inMemorySessionFallback) {
      inMemorySessionFallback = generateSessionId();
    }
    return inMemorySessionFallback;
  }
}

export function rotateActiveSessionId(): string {
  const next = generateSessionId();
  inMemorySessionFallback = next;
  try {
    window.sessionStorage.setItem(SESSION_ID_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  return next;
}

async function sha256Hex(input: string): Promise<string> {
  const salted = `${AUTH_SALT}:${input}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(salted);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback deterministic FNV-1a mix if SubtleCrypto is unavailable in non-HTTPS contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function readStoredCredentials(): StoredCredentials | null {
  try {
    const raw = window.localStorage.getItem(CREDENTIALS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCredentials>;
    if (typeof parsed.username === 'string' && typeof parsed.hashHex === 'string') {
      return { username: parsed.username, hashHex: parsed.hashHex };
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredManagedUsers(): StoredManagedUser[] {
  try {
    const raw = window.localStorage.getItem(PRIVATE_USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (u): u is StoredManagedUser =>
        Boolean(u) &&
        typeof u.username === 'string' &&
        typeof u.hashHex === 'string' &&
        typeof u.createdAt === 'number'
    );
  } catch {
    return [];
  }
}

function writeStoredManagedUsers(users: StoredManagedUser[]): void {
  window.localStorage.setItem(PRIVATE_USERS_STORAGE_KEY, JSON.stringify(users));
}

export function hasCustomCredentials(): boolean {
  return readStoredCredentials() !== null;
}

export function getActiveUsernameHint(): string {
  return readStoredCredentials()?.username ?? 'admin';
}

export async function verifyLogin(username: string, password: string): Promise<AuthSession | null> {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return null;

  const stored = readStoredCredentials();
  const candidateHash = await sha256Hex(`${cleanUser}:${password}`);

  if (stored) {
    if (cleanUser === stored.username && candidateHash === stored.hashHex) {
      return { username: cleanUser, role: 'admin' };
    }
  } else {
    const defaultHash = await sha256Hex('admin:admin');
    if (cleanUser === 'admin' && candidateHash === defaultHash) {
      return { username: 'admin', role: 'admin' };
    }
  }

  const users = readStoredManagedUsers();
  const matchedUser = users.find((u) => u.username === cleanUser && u.hashHex === candidateHash);
  if (matchedUser) {
    return { username: matchedUser.username, role: 'user' };
  }

  return null;
}

export async function verifyCredentials(username: string, password: string): Promise<boolean> {
  const session = await verifyLogin(username, password);
  return session !== null;
}

export async function updateCredentials(newUsername: string, newPassword: string): Promise<void> {
  const cleanUser = newUsername.trim();
  if (!cleanUser) {
    throw new Error('Username cannot be empty.');
  }
  if (cleanUser.toLowerCase() === 'guest') {
    throw new Error('"guest" is reserved for direct sessions.');
  }
  if (newPassword.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }
  const existingUsers = readStoredManagedUsers();
  if (existingUsers.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
    throw new Error('This username is already assigned to a private user.');
  }
  const hashHex = await sha256Hex(`${cleanUser}:${newPassword}`);
  const payload: StoredCredentials = { username: cleanUser, hashHex };
  window.localStorage.setItem(CREDENTIALS_STORAGE_KEY, JSON.stringify(payload));
}

export function resetDefaultCredentials(): void {
  window.localStorage.removeItem(CREDENTIALS_STORAGE_KEY);
}

export function listManagedUsers(): ManagedUserSummary[] {
  return readStoredManagedUsers()
    .map(({ username, createdAt }) => ({ username, createdAt }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function addManagedUser(username: string, password: string): Promise<ManagedUserSummary> {
  const cleanUser = username.trim();
  if (!cleanUser || cleanUser.length < 2) {
    throw new Error('Username must be at least 2 characters.');
  }
  if (cleanUser.toLowerCase() === 'guest') {
    throw new Error('"guest" is reserved for direct access.');
  }
  const adminUser = getActiveUsernameHint();
  if (cleanUser.toLowerCase() === adminUser.toLowerCase()) {
    throw new Error(`"${cleanUser}" is already the admin account.`);
  }
  if (password.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }

  const existing = readStoredManagedUsers();
  if (existing.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
    throw new Error(`User "${cleanUser}" already exists.`);
  }

  const hashHex = await sha256Hex(`${cleanUser}:${password}`);
  const record: StoredManagedUser = {
    username: cleanUser,
    hashHex,
    createdAt: Date.now(),
  };
  writeStoredManagedUsers([record, ...existing]);
  return { username: record.username, createdAt: record.createdAt };
}

export function deleteManagedUser(username: string): void {
  const next = readStoredManagedUsers().filter((u) => u.username !== username);
  writeStoredManagedUsers(next);
}
