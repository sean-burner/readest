import React, { useEffect } from 'react';
import { PiArrowsClockwise, PiCaretDown, PiStop } from 'react-icons/pi';

import { useTranslation } from '@/hooks/useTranslation';
import { useBookDataStore } from '@/store/bookDataStore';
import { useChapterRecapStore } from '@/store/chapterRecapStore';
import { useBookProgress } from '@/store/readerProgressStore';

interface ChapterRecapsProps {
  bookKey: string;
}

/**
 * Short recaps of the chapters already read, written on this device by
 * Apple's on-device model: free, offline and private.
 */
const ChapterRecaps: React.FC<ChapterRecapsProps> = ({ bookKey }) => {
  const _ = useTranslation();
  const bookHash = bookKey.split('-')[0]!;
  const bookData = useBookDataStore((s) => s.getBookData(bookKey));
  const progress = useBookProgress(bookKey);
  const book = useChapterRecapStore((s) => s.books[bookHash]);
  const run = useChapterRecapStore((s) => s.runs[bookHash]);
  const { load, start, stop, clear } = useChapterRecapStore();

  useEffect(() => {
    void load(bookHash);
  }, [bookHash, load]);

  const currentSection = progress?.section?.current ?? progress?.index ?? 0;
  // After paging back, recaps of chapters not finished from here are hidden as spoilers.
  const recaps = (book?.recaps ?? []).filter((r) => r.endSection <= currentSection);
  const isEmpty = recaps.length === 0;

  const handleWrite = () => {
    if (!bookData?.bookDoc) return;
    void start({
      bookHash,
      bookDoc: bookData.bookDoc,
      bookTitle: bookData.book?.title || '',
      currentSection,
    });
  };

  const handleClear = () => {
    if (window.confirm(_('Delete all chapter recaps for this book?'))) void clear(bookHash);
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-2'>
      <div className='flex shrink-0 items-center gap-2 text-xs'>
        <span className='text-base-content/70 min-w-0 flex-1 truncate'>
          {run?.running
            ? run.progress && run.progress.total > 1
              ? _('Writing recap {{n}} of {{total}}…', {
                  n: run.progress.done,
                  total: run.progress.total,
                })
              : _('Writing recap…')
            : _('Written on this device')}
        </span>
        {run?.running ? (
          <button
            type='button'
            className='btn btn-ghost btn-xs gap-1'
            onClick={() => stop(bookHash)}
          >
            <PiStop size={14} />
            {_('Stop')}
          </button>
        ) : (
          <button
            type='button'
            className='btn btn-ghost btn-xs gap-1'
            onClick={handleWrite}
            title={_('Recap every finished chapter that has no recap yet')}
          >
            <PiArrowsClockwise size={14} />
            {_('Write recaps')}
          </button>
        )}
      </div>

      {run?.error && (
        <p className='text-error shrink-0 text-xs' role='alert'>
          {run.error}
        </p>
      )}

      {isEmpty && !run?.running ? (
        <div className='text-base-content/70 flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-sm'>
          <p>
            {_(
              'Chapter recaps sum up each chapter you finish. Apple Intelligence writes them on this device, for free and offline.',
            )}
          </p>
        </div>
      ) : (
        <ul className='min-h-0 flex-1 overflow-y-auto'>
          {recaps.map((recap) => (
            <li key={recap.sectionIndex} className='mb-1.5'>
              <details className='eink-bordered border-base-300 bg-base-100 group rounded-lg border'>
                <summary className='flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium'>
                  <span className='min-w-0 flex-1 truncate'>{recap.label}</span>
                  <PiCaretDown
                    size={14}
                    className='shrink-0 transition-transform group-open:rotate-180'
                  />
                </summary>
                <p className='select-text whitespace-pre-wrap px-3 pb-2 text-sm'>{recap.text}</p>
              </details>
            </li>
          ))}
        </ul>
      )}

      {!isEmpty && (
        <div className='border-base-300/50 flex shrink-0 justify-end border-t pt-2 text-xs'>
          <button type='button' className='btn btn-ghost btn-xs' onClick={handleClear}>
            {_('Clear')}
          </button>
        </div>
      )}
    </div>
  );
};

export default ChapterRecaps;
