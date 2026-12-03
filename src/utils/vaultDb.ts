import type { ResultRecord, UploadRecord } from '../types.ts';

export const UPLOAD_DELETE_AFTER_DOWNLOAD_MS = 3 * 60 * 1000; // 3 minutes
export const RESULT_DELETE_AFTER_DOWNLOAD_MS = 5 * 60 * 1000; // 5 minutes
export const ABANDONED_TTL_MS = 60 * 60 * 1000; // 60 minutes if never downloaded

const DB_NAME = 'clearframe-ephemeral-vault';
const DB_VERSION = 1;
const UPLOADS_STORE = 'uploads';
const RESULTS_STORE = 'results';

// Fallback in-memory stores when IndexedDB is unavailable
const memUploads = new Map<string, UploadRecord>();
const memResults = new Map<string, ResultRecord>();

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(UPLOADS_STORE)) {
          db.createObjectStore(UPLOADS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(RESULTS_STORE)) {
          db.createObjectStore(RESULTS_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[] | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putToStore<T>(storeName: string, item: T): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteFromStore(storeName: string, id: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface VaultScope {
  ownerUser: string;
  sessionId: string;
  isolateBySession: boolean;
}

function matchesVaultScope(
  record: { ownerUser?: string; sessionId?: string },
  scope?: VaultScope
): boolean {
  if (!scope) return true;
  if (scope.isolateBySession) {
    return record.sessionId === scope.sessionId && record.ownerUser === scope.ownerUser;
  }
  return record.ownerUser === scope.ownerUser;
}

export async function loadVaultState(scope?: VaultScope): Promise<{
  uploads: UploadRecord[];
  results: ResultRecord[];
}> {
  const [dbUploads, dbResults] = await Promise.all([
    getAllFromStore<UploadRecord>(UPLOADS_STORE),
    getAllFromStore<ResultRecord>(RESULTS_STORE),
  ]);

  const uploads = dbUploads ?? Array.from(memUploads.values());
  const results = dbResults ?? Array.from(memResults.values());

  // Sync in-memory mirror
  for (const u of uploads) memUploads.set(u.id, u);
  for (const r of results) memResults.set(r.id, r);

  // Enforce TTL expirations across all persisted records first so orphaned sessions still auto-purge
  const cleaned = await enforceVaultExpirations(uploads, results);

  if (!scope) {
    return cleaned;
  }

  return {
    uploads: cleaned.uploads.filter((u) => matchesVaultScope(u, scope)),
    results: cleaned.results.filter((r) => matchesVaultScope(r, scope)),
  };
}

/**
 * Admin-only loader returning all users' sessions & files currently in temporary storage before deletion.
 */
export async function loadAllVaultRecordsForAdmin(): Promise<{
  uploads: UploadRecord[];
  results: ResultRecord[];
}> {
  return loadVaultState(undefined);
}

export async function enforceVaultExpirations(
  uploads: UploadRecord[],
  results: ResultRecord[]
): Promise<{ uploads: UploadRecord[]; results: ResultRecord[] }> {
  const now = Date.now();
  const updates: Promise<void>[] = [];

  const nextUploads = uploads.map((u) => {
    if (u.deleted) return u;
    if (u.deleteAt !== null && now >= u.deleteAt) {
      const purged: UploadRecord = {
        ...u,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'downloaded-3m',
      };
      memUploads.set(purged.id, purged);
      updates.push(putToStore(UPLOADS_STORE, purged));
      return purged;
    }
    if (now >= u.abandonedAt) {
      const purged: UploadRecord = {
        ...u,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'abandoned',
      };
      memUploads.set(purged.id, purged);
      updates.push(putToStore(UPLOADS_STORE, purged));
      return purged;
    }
    return u;
  });

  const nextResults = results.map((r) => {
    if (r.deleted) return r;
    if (r.deleteAt !== null && now >= r.deleteAt) {
      const purged: ResultRecord = {
        ...r,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'downloaded-5m',
      };
      memResults.set(purged.id, purged);
      updates.push(putToStore(RESULTS_STORE, purged));
      return purged;
    }
    if (now >= r.abandonedAt) {
      const purged: ResultRecord = {
        ...r,
        blob: null,
        deleted: true,
        deletedAt: now,
        deletionReason: 'abandoned',
      };
      memResults.set(purged.id, purged);
      updates.push(putToStore(RESULTS_STORE, purged));
      return purged;
    }
    return r;
  });

  if (updates.length > 0) {
    await Promise.all(updates);
  }

  return {
    uploads: nextUploads.sort((a, b) => b.uploadedAt - a.uploadedAt),
    results: nextResults
      .filter((r) => r.deletionReason !== 'superseded')
      .sort((a, b) => b.createdAt - a.createdAt),
  };
}

export async function saveUploadRecord(record: UploadRecord): Promise<void> {
  memUploads.set(record.id, record);
  await putToStore(UPLOADS_STORE, record);
}

export async function saveResultRecord(record: ResultRecord): Promise<void> {
  memResults.set(record.id, record);
  await putToStore(RESULTS_STORE, record);
}

export async function deleteResultRecordPermanently(id: string): Promise<void> {
  memResults.delete(id);
  await deleteFromStore(RESULTS_STORE, id);
}

export async function deleteUploadRecordPermanently(id: string): Promise<void> {
  memUploads.delete(id);
  await deleteFromStore(UPLOADS_STORE, id);
}
