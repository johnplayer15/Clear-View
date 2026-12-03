const CREDENTIALS_STORAGE_KEY = 'clearframe_auth_credentials_v1';
const LOGIN_GATE_STORAGE_KEY = 'clearframe_login_gate_enabled_v1';
const AUTH_SALT = 'clearframe-naave-2026-salt';

// Precomputed SHA-256 hex of `${AUTH_SALT}:admin:admin` verified dynamically when default is active
interface StoredCredentials {
  username: string;
  hashHex: string;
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

export function hasCustomCredentials(): boolean {
  return readStoredCredentials() !== null;
}

export function getActiveUsernameHint(): string {
  return readStoredCredentials()?.username ?? 'admin';
}

export async function verifyCredentials(username: string, password: string): Promise<boolean> {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return false;

  const stored = readStoredCredentials();
  const candidateHash = await sha256Hex(`${cleanUser}:${password}`);

  if (stored) {
    return cleanUser === stored.username && candidateHash === stored.hashHex;
  }

  const defaultHash = await sha256Hex('admin:admin');
  return cleanUser === 'admin' && candidateHash === defaultHash;
}

export async function updateCredentials(newUsername: string, newPassword: string): Promise<void> {
  const cleanUser = newUsername.trim();
  if (!cleanUser) {
    throw new Error('Username cannot be empty.');
  }
  if (newPassword.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }
  const hashHex = await sha256Hex(`${cleanUser}:${newPassword}`);
  const payload: StoredCredentials = { username: cleanUser, hashHex };
  window.localStorage.setItem(CREDENTIALS_STORAGE_KEY, JSON.stringify(payload));
}

export function resetDefaultCredentials(): void {
  window.localStorage.removeItem(CREDENTIALS_STORAGE_KEY);
}
