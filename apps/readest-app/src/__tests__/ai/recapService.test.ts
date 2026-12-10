import { describe, test, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  saved: new Map<string, unknown>(),
}));

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: mocks.generateText,
}));
vi.mock('@/services/ai/codex/codexStore', () => ({
  codexStore: { get: async () => null, put: async () => {}, delete: async () => {} },
  recapStore: {
    get: async (hash: string) => mocks.saved.get(hash) ?? null,
    put: async (book: { bookHash: string }) => void mocks.saved.set(book.bookHash, book),
    delete: async (hash: string) => void mocks.saved.delete(hash),
  },
}));

import type { LanguageModel } from 'ai';
import type { BookDoc } from '@/libs/document';
import type { BookRecaps } from '@/services/ai/codex/types';
import {
  listChapters,
  partSizeFor,
  recapChapter,
  updateRecaps,
  RECAP_PART_CHARS,
  RECAP_PART_CHARS_CJK,
} from '@/services/ai/codex/recapService';

const model = 'model' as unknown as LanguageModel;

/** Sections with TOC labels; a section without a label continues the chapter before it. */
const makeBook = (sections: { label?: string; text: string }[]): BookDoc =>
  ({
    metadata: { title: 'T' },
    toc: sections.flatMap((s, i) => (s.label ? [{ id: i, label: s.label, href: `s${i}` }] : [])),
    sections: sections.map((s, i) => ({
      id: `s${i}`,
      cfi: '',
      size: s.text.length,
      linear: 'yes',
      createDocument: async () =>
        new DOMParser().parseFromString(`<html><body><p>${s.text}</p></body></html>`, 'text/html'),
    })),
  }) as unknown as BookDoc;

const words = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

beforeEach(() => {
  mocks.generateText.mockReset();
  mocks.saved.clear();
  let n = 0;
  mocks.generateText.mockImplementation(async () => ({ text: `recap ${++n}` }));
});

describe('listChapters', () => {
  test('joins sections that share a TOC label into one chapter', () => {
    const book = makeBook([
      { label: 'One', text: 'a' },
      { text: 'b' },
      { label: 'Two', text: 'c' },
    ]);
    expect(listChapters(book)).toEqual([
      { start: 0, end: 2, label: 'One' },
      { start: 2, end: 3, label: 'Two' },
    ]);
  });
});

describe('partSizeFor', () => {
  test('uses smaller parts for CJK text, which costs about a token per character', () => {
    expect(partSizeFor('The river ran on.')).toBe(RECAP_PART_CHARS);
    expect(partSizeFor('河は流れ続けた。彼は岸に座った。')).toBe(RECAP_PART_CHARS_CJK);
  });
});

describe('recapChapter', () => {
  test('recaps a short chapter in one request', async () => {
    expect(await recapChapter(model, 'T', 'One', 'Ann met Bob.')).toBe('recap 1');
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
    expect(mocks.generateText.mock.calls[0]![0].prompt).toContain('Ann met Bob.');
  });

  test('reads a long chapter in parts that fit the window, carrying the recap forward', async () => {
    const text = words(3_000); // 15,000 characters: three parts
    const recap = await recapChapter(model, 'T', 'One', text);

    const prompts = mocks.generateText.mock.calls.map(([args]) => args.prompt as string);
    expect(prompts).toHaveLength(4);
    for (const p of prompts.slice(0, 3)) expect(p.length).toBeLessThan(RECAP_PART_CHARS + 1_000);
    expect(prompts[1]).toContain('Recap of the chapter so far: recap 1');
    expect(prompts[3]).toContain('1. recap 1\n2. recap 2\n3. recap 3');
    expect(recap).toBe('recap 4');
  });

  test('joins the part recaps of a very long chapter in rounds', async () => {
    mocks.generateText.mockImplementation(async ({ prompt }: { prompt: string }) => ({
      text: prompt.startsWith('Combine') ? 'joined' : 'x'.repeat(600),
    }));
    const text = words(12_000); // 60,000 characters: 12 parts of 600-character recaps
    expect(await recapChapter(model, 'T', 'One', text)).toBe('joined');
    for (const [args] of mocks.generateText.mock.calls) {
      expect((args.prompt as string).length).toBeLessThan(RECAP_PART_CHARS + 1_000);
    }
  });
});

describe('updateRecaps', () => {
  const long = (w: string) => words(400, w);

  test('recaps only finished chapters, skipping front matter and the chapter being read', async () => {
    const book = makeBook([
      { label: 'Title', text: 'T' },
      { label: 'One', text: long('one') },
      { label: 'Two', text: long('two') },
      { label: 'Three', text: long('three') },
    ]);

    const result = await updateRecaps({
      bookDoc: book,
      bookHash: 'h',
      bookTitle: 'T',
      model,
      currentSection: 3,
    });

    expect(result.recaps.map((r) => [r.label, r.sectionIndex, r.endSection])).toEqual([
      ['One', 1, 2],
      ['Two', 2, 3],
    ]);
    const prompts = mocks.generateText.mock.calls.map(([args]) => args.prompt as string);
    expect(prompts.some((p) => p.includes('three'))).toBe(false);
  });

  test('does not recap a chapter twice, and latestOnly recaps just the one finished', async () => {
    const book = makeBook([
      { label: 'One', text: long('one') },
      { label: 'Two', text: long('two') },
      { label: 'Three', text: long('three') },
    ]);
    const opts = { bookDoc: book, bookHash: 'h', bookTitle: 'T', model };

    await updateRecaps({ ...opts, currentSection: 2, latestOnly: true });
    expect((mocks.saved.get('h') as BookRecaps).recaps.map((r) => r.label)).toEqual(['Two']);

    await updateRecaps({ ...opts, currentSection: 2 });
    expect((mocks.saved.get('h') as BookRecaps).recaps.map((r) => r.label)).toEqual(['One', 'Two']);
    expect(mocks.generateText).toHaveBeenCalledTimes(2);
  });
});
