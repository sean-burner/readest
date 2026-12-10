import { create } from 'zustand';

import type { BookDoc } from '@/libs/document';
import { recapStore } from '@/services/ai/codex/codexStore';
import { updateRecaps } from '@/services/ai/codex/recapService';
import { emptyRecaps, type BookRecaps } from '@/services/ai/codex/types';
import { createAppleOnDeviceModel } from '@/services/ai/providers/AppleOnDeviceModel';

export interface RecapRunState {
  running: boolean;
  progress: { done: number; total: number } | null;
  error: string;
}

interface StartRecapsArgs {
  bookHash: string;
  bookDoc: BookDoc;
  bookTitle: string;
  currentSection: number;
  latestOnly?: boolean;
}

interface ChapterRecapState {
  books: Record<string, BookRecaps>;
  runs: Record<string, RecapRunState>;
  load: (bookHash: string) => Promise<BookRecaps>;
  start: (args: StartRecapsArgs) => Promise<void>;
  stop: (bookHash: string) => void;
  clear: (bookHash: string) => Promise<void>;
}

const controllers = new Map<string, AbortController>();

export const useChapterRecapStore = create<ChapterRecapState>((set, get) => ({
  books: {},
  runs: {},

  load: async (bookHash) => {
    const existing = get().books[bookHash];
    if (existing) return existing;
    const recaps = (await recapStore.get(bookHash)) ?? emptyRecaps(bookHash);
    set((s) => ({ books: { ...s.books, [bookHash]: recaps } }));
    return recaps;
  },

  start: async ({ bookHash, bookDoc, bookTitle, currentSection, latestOnly }) => {
    if (get().runs[bookHash]?.running) return;
    const controller = new AbortController();
    controllers.set(bookHash, controller);
    const setRun = (run: Partial<RecapRunState>) =>
      set((s) => ({
        runs: {
          ...s.runs,
          [bookHash]: { running: false, progress: null, error: '', ...s.runs[bookHash], ...run },
        },
      }));
    setRun({ running: true, progress: null, error: '' });
    try {
      await get().load(bookHash);
      await updateRecaps({
        bookDoc,
        bookHash,
        bookTitle,
        model: createAppleOnDeviceModel(),
        currentSection,
        latestOnly,
        signal: controller.signal,
        onProgress: (done, total) => setRun({ progress: { done, total } }),
        onUpdate: (recaps) => set((s) => ({ books: { ...s.books, [bookHash]: recaps } })),
      });
      setRun({ running: false, progress: null });
    } catch (e) {
      const aborted = controller.signal.aborted;
      setRun({ running: false, progress: null, error: aborted ? '' : (e as Error).message });
    } finally {
      controllers.delete(bookHash);
    }
  },

  stop: (bookHash) => controllers.get(bookHash)?.abort(),

  clear: async (bookHash) => {
    controllers.get(bookHash)?.abort();
    await recapStore.delete(bookHash);
    set((s) => ({ books: { ...s.books, [bookHash]: emptyRecaps(bookHash) } }));
  },
}));
