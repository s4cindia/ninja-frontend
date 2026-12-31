import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { getReleasedEpubDownloadUrl } from '@/services/epub-from-pdf.service';
import { BuildStatusSection, FeaturesSection } from './EpubBuildSections';
import { buildState, NO_BUILDS } from './testFixtures';
import { blockerInPlainWords, selectorValueOf, storedValueOf } from './epubPlainWords';

vi.mock('@/services/epub-from-pdf.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/epub-from-pdf.service')>('@/services/epub-from-pdf.service');
  return { ...actual, getReleasedEpubDownloadUrl: vi.fn() };
});

const renderIn = (ui: JSX.Element) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('BuildStatusSection', () => {
  it('says when nothing has been built', () => {
    renderIn(<BuildStatusSection build={NO_BUILDS} />);
    expect(screen.getByText('No EPUB has been built yet.')).toBeInTheDocument();
  });

  it('shows status, counts and links to the EPUB checks', () => {
    renderIn(<BuildStatusSection build={buildState()} />);
    expect(screen.getByText(/Version 3: Built/)).toBeInTheDocument();
    expect(screen.getByText('No issues reported.')).toBeInTheDocument();
    expect(screen.getByText('PDF pages').nextSibling).toHaveTextContent('12');
    expect(screen.getByText('Note references linked').nextSibling).toHaveTextContent('3 of 3');
    expect(screen.getByText('EPUB size').nextSibling).toHaveTextContent('2.0 MB');
    expect(screen.getByRole('link', { name: 'EPUB checks for version 3' })).toHaveAttribute('href', '/jobs/epub-job-3');
  });

  it('puts build warnings in plain words, falling back to the backend message', () => {
    renderIn(<BuildStatusSection build={buildState({ issues: [
      { code: 'PAGE_SOURCE_FROM_PDF_ID', severity: 'warning', message: 'raw', count: 1, samples: [] },
      { code: 'SOMETHING_NEW', severity: 'info', message: 'A message from the backend.', count: 4, samples: [] },
    ] })} />);
    const list = screen.getByRole('list', { name: 'Build issues' });
    expect(within(list).getByText(/labelled with the PDF's internal document ID/)).toBeInTheDocument();
    expect(within(list).queryByText(/raw/)).not.toBeInTheDocument();
    expect(within(list).getByText(/A message from the backend\./)).toBeInTheDocument();
    expect(within(list).getByText('(4 times)')).toBeInTheDocument();
  });

  it('shows where a failed build stopped', () => {
    renderIn(<BuildStatusSection build={buildState({ status: 'FAILED', stage: 'images', errorMessage: 'The build stopped.', finishedAt: null })} />);
    expect(screen.getByText(/Version 3: Failed/).closest('p')).toHaveTextContent('Preparing images and the cover');
    expect(screen.getByText('The build stopped.')).toBeInTheDocument();
  });

  it('lists earlier versions with their links and downloads', async () => {
    vi.mocked(getReleasedEpubDownloadUrl).mockResolvedValue('https://example.test/v2.epub');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderIn(<BuildStatusSection build={buildState({}, [
      { id: 'build-2', version: 2, certificationId: 'cert-1', trigger: 'certification', status: 'SUCCEEDED', stage: 'handing-off', errorCode: null,
        epubSha256: 'c'.repeat(64), epubJobId: 'epub-job-2', epubFileId: 'epub-file-2', createdAt: '2026-12-09T10:00:00Z', finishedAt: '2026-12-09T10:02:00Z' },
      { id: 'build-1', version: 1, certificationId: 'cert-1', trigger: 'auto', status: 'FAILED', stage: 'model', errorCode: 'X', epubSha256: null,
        epubJobId: null, epubFileId: null, createdAt: '2026-12-08T10:00:00Z', finishedAt: '2026-12-08T10:01:00Z' },
    ])} />);
    expect(screen.getByText('Earlier versions (2)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'EPUB checks for version 2' })).toHaveAttribute('href', '/jobs/epub-job-2');
    expect(screen.getByText(/Version 1: Failed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download version 2' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://example.test/v2.epub', '_blank', 'noopener,noreferrer'));
    expect(getReleasedEpubDownloadUrl).toHaveBeenCalledWith('epub-file-2');
  });
});

describe('FeaturesSection', () => {
  it('lists what the EPUB claims, read-only', () => {
    renderIn(<FeaturesSection build={buildState()} />);
    const list = screen.getByRole('list', { name: 'Accessibility features the EPUB claims' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    expect(within(list).getByText('Page list (go to a printed page)')).toBeInTheDocument();
    expect(screen.getByText('Content is in: Text and Images.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('says "not recorded" for an older build', () => {
    renderIn(<FeaturesSection build={buildState({ claims: null })} />);
    expect(screen.getByText(/Not recorded for this build/)).toBeInTheDocument();
  });
});

describe('plain words and hazard mapping', () => {
  it('puts known release blockers in plain words and keeps unknown ones as sent', () => {
    expect(blockerInPlainWords({ code: 'HAZARDS_NOT_CONFIRMED', message: 'x' })).toBe('The accessibility hazards must be confirmed (Hazards, above).');
    expect(blockerInPlainWords({ code: 'EPUBCHECK_ERRORS', message: 'EPUBCheck reported 2 errors.' })).toBe('EPUBCheck reported 2 errors.');
  });

  it('never turns a stored value into something else', () => {
    expect(selectorValueOf(null)).toBe('');
    expect(selectorValueOf(['none'])).toBe('none');
    expect(selectorValueOf(['sound'])).toBe('sound');
    expect(selectorValueOf(['flashing', 'sound'])).toEqual(['flashing', 'sound']);
    for (const stored of [['unknown'], ['noSoundHazard'], ['unknownFlashingHazard'], ['none', 'sound'], ['sound', 'sound'], []]) {
      expect(selectorValueOf(stored)).toBeNull();
    }
    expect(storedValueOf('none')).toEqual(['none']);
    expect(storedValueOf(['flashing'])).toEqual(['flashing']);
    expect(storedValueOf([])).toBeNull();
    expect(storedValueOf('')).toBeNull();
  });
});
