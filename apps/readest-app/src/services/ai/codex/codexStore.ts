import type { BookCodex, BookRecaps } from './types';

const DB_NAME = 'readest-codex';
const DB_VERSION = 2;
const STORE = 'codex';
const RECAPS_STORE = 'recaps';

let dbPromise: Promise<IDBDatabase> | null = null;

const openDB = (): Promise<IDBDatabase> => {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: 'bookHash' });
      if (!db.objectStoreNames.contains(RECAPS_STORE))
        db.createObjectStore(RECAPS_STORE, { keyPath: 'bookHash' });
    };
  });
  return dbPromise;
};

/** Book notes are kept on this device, per book, in IndexedDB. */
export const codexStore = {
  async get(bookHash: string): Promise<BookCodex | null> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(bookHash);
      req.onsuccess = () => resolve((req.result as BookCodex | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },

  async put(codex: BookCodex): Promise<void> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(codex);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async delete(bookHash: string): Promise<void> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(bookHash);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

/** On-device chapter recaps, kept beside the notes, per book. */
export const recapStore = {
  async get(bookHash: string): Promise<BookRecaps | null> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction(RECAPS_STORE, 'readonly').objectStore(RECAPS_STORE).get(bookHash);
      req.onsuccess = () => resolve((req.result as BookRecaps | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },

  async put(recaps: BookRecaps): Promise<void> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECAPS_STORE, 'readwrite');
      tx.objectStore(RECAPS_STORE).put(recaps);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async delete(bookHash: string): Promise<void> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECAPS_STORE, 'readwrite');
      tx.objectStore(RECAPS_STORE).delete(bookHash);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};
