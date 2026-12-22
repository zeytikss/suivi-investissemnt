import type { CompanyDocument } from '../types/app';

const DB_NAME = 'pilotage_document_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'docs';

export interface StoredDocumentEntry {
  key: string; // `${companyId}::${docId}`
  companyId: string;
  docId: string;
  text: string;
  fileBlob?: Blob;
  fileName?: string;
  mimeType?: string;
  updatedAt: string;
}

function makeKey(companyId: string, docId: string): string {
  return `${companyId}::${docId}`;
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDocumentToVault(
  companyId: string,
  docId: string,
  payload: {
    text: string;
    fileBlob?: Blob;
    fileName?: string;
    mimeType?: string;
  }
): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const entry: StoredDocumentEntry = {
        key: makeKey(companyId, docId),
        companyId,
        docId,
        text: payload.text.slice(0, 400_000),
        ...(payload.fileBlob ? { fileBlob: payload.fileBlob } : {}),
        ...(payload.fileName ? { fileName: payload.fileName } : {}),
        ...(payload.mimeType ? { mimeType: payload.mimeType } : {}),
        updatedAt: new Date().toISOString(),
      };
      store.put(entry);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getDocumentFromVault(
  companyId: string,
  docId: string
): Promise<StoredDocumentEntry | null> {
  const db = await openVaultDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(makeKey(companyId, docId));
      req.onsuccess = () => resolve((req.result as StoredDocumentEntry) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteDocumentFromVault(companyId: string, docId: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(makeKey(companyId, docId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getStoredDocumentStatusMap(
  companyId: string,
  docIds: string[]
): Promise<Record<string, { hasText: boolean; hasFile: boolean; textLength: number }>> {
  const out: Record<string, { hasText: boolean; hasFile: boolean; textLength: number }> = {};
  if (docIds.length === 0) return out;
  const db = await openVaultDb();
  if (!db) return out;

  await Promise.all(
    docIds.map(
      (docId) =>
        new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(makeKey(companyId, docId));
            req.onsuccess = () => {
              const entry = req.result as StoredDocumentEntry | undefined;
              if (entry) {
                out[docId] = {
                  hasText: Boolean(entry.text && entry.text.trim().length > 0),
                  hasFile: Boolean(entry.fileBlob),
                  textLength: entry.text ? entry.text.length : 0,
                };
              }
              resolve();
            };
            req.onerror = () => resolve();
          } catch {
            resolve();
          }
        })
    )
  );
  return out;
}

export async function loadVaultTextsForAnalysis(
  companyId: string,
  documents?: CompanyDocument[],
  options?: { maxCharsPerDoc?: number; maxTotalChars?: number }
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (!documents || documents.length === 0) return result;
  const maxPerDoc = options?.maxCharsPerDoc ?? 10_000;
  const maxTotal = options?.maxTotalChars ?? 36_000;
  let used = 0;

  for (const doc of documents) {
    if (doc.includeInAnalysis === false) continue;
    if (used >= maxTotal) break;
    const entry = await getDocumentFromVault(companyId, doc.id);
    if (!entry?.text) continue;
    const budget = Math.min(maxPerDoc, maxTotal - used);
    if (budget < 400) break;
    const slice = entry.text.slice(0, budget);
    result[doc.id] = slice;
    used += slice.length;
  }

  return result;
}
