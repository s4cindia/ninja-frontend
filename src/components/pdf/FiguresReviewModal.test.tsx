import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { FiguresReviewModal, REVIEW_DECISION_SAVED_MESSAGE } from './FiguresReviewModal';
import type { FigureAltReviewItem, FigureReviewState, OrphanedFigureReview } from '@/types/figureAltReview.types';
import { AUTO_MODE_LOCK_MESSAGE } from '@/services/api';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));
import toast from 'react-hot-toast';

// The crop preview renders react-pdf's Document/Page against a real PDF
// URL -- its own rendering is covered by FigureCropPreview.test.tsx; here
// it's just noise, so it's stubbed to a fixed placeholder.
vi.mock('./FigureCropPreview', () => ({
  FigureCropPreview: () => <div data-testid="figure-crop-preview" />,
}));

const mockMutateAsync = vi.fn();
const mockShortAltMutateAsync = vi.fn();
const mockDecideMutateAsync = vi.fn();
vi.mock('@/hooks/useFigureAltReview', () => ({
  useFigures: vi.fn(),
  useUpdateFigureAlt: vi.fn(() => ({ mutateAsync: mockMutateAsync, isPending: false })),
  useUpdateFigureShortAlt: vi.fn(() => ({ mutateAsync: mockShortAltMutateAsync, isPending: false })),
  useDecideFigureReview: vi.fn(() => ({ mutateAsync: mockDecideMutateAsync, isPending: false })),
}));
import { useFigures, useUpdateFigureAlt } from '@/hooks/useFigureAltReview';
const mockUseFigures = vi.mocked(useFigures);
const mockUseUpdateFigureAlt = vi.mocked(useUpdateFigureAlt);

function createFigure(overrides: Partial<FigureAltReviewItem> = {}): FigureAltReviewItem {
  return {
    ref: '10-0',
    pageNumber: 1,
    bbox: { x: 0, y: 0, width: 100, height: 80, pageWidth: 612, pageHeight: 792 },
    alt: 'A sample chart showing quarterly results',
    shortAlt: null,
    pdfAlt: overrides.alt !== undefined ? overrides.alt : 'A sample chart showing quarterly results',
    longDescription: null,
    longDescriptionSource: null,
    hasLongDescription: false,
    altIsLongDescription: false,
    caption: 'Figure 1',
    flags: { missing: false, generic: false, short: false, onManualReviewList: false },
    lastEditedBy: null,
    lastEditedAt: null,
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

const defaultProps = {
  isOpen: true,
  onClose: vi.fn(),
  jobId: 'job-1',
  pdfUrl: 'https://example.com/test.pdf',
  disabled: false,
};

describe('FiguresReviewModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseUpdateFigureAlt.mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUpdateFigureAlt>);
  });

  it('renders mixed flag states and groups them by the attention filter', () => {
    const figures = [
      createFigure({ ref: '1-0', alt: null, flags: { missing: true, generic: false, short: false, onManualReviewList: false } }),
      createFigure({ ref: '2-0', alt: 'image', flags: { missing: false, generic: true, short: false, onManualReviewList: false } }),
      createFigure({ ref: '3-0', alt: 'ok', flags: { missing: false, generic: false, short: true, onManualReviewList: false } }),
      createFigure({ ref: '4-0', flags: { missing: false, generic: false, short: false, onManualReviewList: true } }),
      createFigure({ ref: '5-0', alt: 'A clean, fully-described figure with no issues at all' }),
    ];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });

    expect(screen.getByText('Needs attention (4)')).toBeInTheDocument();
    expect(screen.getByText('All (5)')).toBeInTheDocument();
    expect(screen.getByText('Missing alt text')).toBeInTheDocument();
    expect(screen.getByText('Generic alt text')).toBeInTheDocument();
    expect(screen.getByText('Very short')).toBeInTheDocument();
    expect(screen.getByText('Flagged for manual review')).toBeInTheDocument();
    // The clean figure has no flag badges and isn't shown under the default filter.
    expect(screen.queryByDisplayValue('A clean, fully-described figure with no issues at all')).not.toBeInTheDocument();
  });

  it('shows every figure, including clean ones, under the "All" filter', async () => {
    const user = userEvent.setup();
    const figures = [
      createFigure({ ref: '1-0', alt: null, flags: { missing: true, generic: false, short: false, onManualReviewList: false } }),
      createFigure({ ref: '5-0', alt: 'A clean, fully-described figure with no issues at all' }),
    ];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (2)'));

    expect(screen.getByDisplayValue('A clean, fully-described figure with no issues at all')).toBeInTheDocument();
  });

  it('saves an edited alt text and shows a success toast', async () => {
    const user = userEvent.setup();
    mockMutateAsync.mockResolvedValue({ ref: '1-0', pageNumber: 1, alt: 'A newly described chart', before: null, editedAt: '2026-12-10T00:00:00.000Z' });
    const figures = [createFigure({ ref: '1-0', alt: 'A sample chart showing quarterly results' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.clear(textarea);
    await user.type(textarea, 'A newly described chart');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        ref: '1-0',
        payload: { alt: 'A newly described chart', longDescription: undefined },
      });
    });
    expect(toast.success).toHaveBeenCalledWith('Alt text saved');
  });

  it('disables Save and shows a validation message for empty alt text', async () => {
    const user = userEvent.setup();
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.clear(textarea);

    expect(screen.getByText('Alt text is required.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it('disables every row and shows the paused message while a remediation cycle is active', async () => {
    const user = userEvent.setup();
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} disabled disabledMessage="Applying fixes is still in progress." />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    expect(screen.getByText('Applying fixes is still in progress.')).toBeInTheDocument();
    expect(screen.getByLabelText('Short alt text')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows the query error state when the figures list fails to load', () => {
    mockUseFigures.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('Failed to load figures'),
    } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });

    expect(screen.getByText('Failed to load figures')).toBeInTheDocument();
  });

  it('shows an error toast and keeps the edit when saving fails', async () => {
    const user = userEvent.setup();
    mockMutateAsync.mockRejectedValue(new Error('alt text is too generic to save'));
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.clear(textarea);
    await user.type(textarea, 'image');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('alt text is too generic to save');
    });
    // The failed save doesn't clear the operator's edit.
    expect(screen.getByLabelText('Short alt text')).toHaveValue('image');
  });

  it('gives the long-description field a real associated label, not just a placeholder', async () => {
    const user = userEvent.setup();
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));
    await user.click(screen.getByRole('button', { name: 'Add a long description' }));

    expect(screen.getByLabelText('Long description')).toBeInTheDocument();
  });

  it('announces a successful save through an aria-live region', async () => {
    const user = userEvent.setup();
    mockMutateAsync.mockResolvedValue({ ref: '1-0', pageNumber: 4, alt: 'A newly described chart', before: null, editedAt: '2026-12-10T00:00:00.000Z' });
    const figures = [createFigure({ ref: '1-0', pageNumber: 4, alt: 'A sample chart showing quarterly results' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.clear(textarea);
    await user.type(textarea, 'A newly described chart');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Alt text saved for the figure on page 4.');
    });
  });

  it('announces a failed save through the same aria-live region', async () => {
    const user = userEvent.setup();
    mockMutateAsync.mockRejectedValue(new Error('alt text is too generic to save'));
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.clear(textarea);
    await user.type(textarea, 'image');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('alt text is too generic to save');
    });
  });

  it('closes on Escape, same as every other modal in this app', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mockUseFigures.mockReturnValue({ data: { figures: [], orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} onClose={onClose} />, { wrapper: createWrapper() });
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the Save button in the normal tab order once there is something to save', async () => {
    const user = userEvent.setup();
    const figures = [createFigure({ ref: '1-0' })];
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);

    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await user.click(screen.getByText('All (1)'));

    const textarea = screen.getByLabelText('Short alt text');
    await user.type(textarea, ' edited');
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).not.toBeDisabled();

    saveButton.focus();
    expect(saveButton).toHaveFocus();
  });

  // ─── Short alt and long description (EPUB-from-PDF Phase 2, PR J) ──────

  const LONG = 'A synthetic long description: three bars rise from left to right, the last one twice the height of the first.';
  const SHORT = 'Bar chart of three rising bars';
  const describedFigure = (overrides: Partial<FigureAltReviewItem> = {}) => createFigure({
    ref: '7-0', pageNumber: 3, alt: LONG, pdfAlt: LONG, shortAlt: null, longDescription: LONG, longDescriptionSource: 'edit',
    hasLongDescription: true, altIsLongDescription: true, ...overrides,
  });
  const show = (figures: FigureAltReviewItem[]) => {
    mockUseFigures.mockReturnValue({ data: { figures, orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);
    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
  };
  const showAll = async (figures: FigureAltReviewItem[]) => {
    show(figures);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
  };

  it('shows the stored short alt and the long description as separate fields (the reload bug)', async () => {
    await showAll([describedFigure({ alt: SHORT, shortAlt: SHORT })]);
    expect(screen.getByLabelText('Short alt text')).toHaveValue(SHORT);
    expect(screen.getByLabelText('Long description')).toHaveValue(LONG);
    expect(screen.getByText(/Saved in this panel\. The PDF's alt text \(\/Alt\) is this long description\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save short alt' })).toBeDisabled();
  });

  it('never prefills the short alt with the long text when no short alt is stored', async () => {
    await showAll([describedFigure()]);
    expect(screen.getByLabelText('Short alt text')).toHaveValue('');
    expect(screen.getByText('No short alt')).toBeInTheDocument();
    expect(screen.getByLabelText('Short alt text')).toHaveAccessibleDescription(/doesn.t change the PDF or its certification/);
  });

  it('adds a short alt in Ninja only (no PDF write) and announces it', async () => {
    mockShortAltMutateAsync.mockResolvedValue({});
    await showAll([describedFigure()]);
    const button = screen.getByRole('button', { name: 'Add short alt' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/stored in Ninja only/);

    await userEvent.type(screen.getByLabelText('Short alt text'), SHORT);
    await userEvent.click(button);

    await waitFor(() => expect(mockShortAltMutateAsync).toHaveBeenCalledWith({ ref: '7-0', payload: { shortAlt: SHORT } }));
    expect(mockMutateAsync).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Short alt saved');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(
      'Short alt saved for the figure on page 3. The PDF and its certification are unchanged.',
    ));
  });

  it('shows the 409 ALT_NOT_LONG_DESCRIPTION message as sent', async () => {
    const message = "This figure's alt text in the PDF is not its stored long description (any more), so a short alt can't be added without changing the PDF. Edit the figure's alt text instead.";
    mockShortAltMutateAsync.mockRejectedValue(new AxiosError('Conflict', '409', undefined, undefined, {
      status: 409, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
      data: { success: false, error: { code: 'ALT_NOT_LONG_DESCRIPTION', message } },
    }));
    await showAll([describedFigure()]);
    await userEvent.type(screen.getByLabelText('Short alt text'), SHORT);
    await userEvent.click(screen.getByRole('button', { name: 'Add short alt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('status')).toHaveTextContent(message);
  });

  // Backend PR #1129: a figure short-alt save is rejected with a 409 while
  // Auto Mode's own cycle holds the job's lock.
  it('shows the Auto Mode message, not the raw lock error, when the short alt save hits the 409', async () => {
    mockShortAltMutateAsync.mockRejectedValue(new AxiosError('Conflict', '409', undefined, undefined, {
      status: 409, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
      data: {
        success: false,
        error: {
          code: 'REMEDIATION_CYCLE_LOCK_HELD',
          message: "Another remediation cycle (source: auto_mode_loop) currently holds this job's lock -- the loop cannot start yet.",
        },
      },
    }));
    await showAll([describedFigure()]);
    await userEvent.type(screen.getByLabelText('Short alt text'), SHORT);
    await userEvent.click(screen.getByRole('button', { name: 'Add short alt' }));

    const message = 'Auto Mode is running on this job; try again when it finishes';
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('status')).toHaveTextContent(message);
    expect(screen.queryByText(/the loop cannot start yet/)).not.toBeInTheDocument();
  });

  it('uses the normal (PDF-writing) save once the long description is edited too', async () => {
    mockMutateAsync.mockResolvedValue({});
    await showAll([describedFigure()]);
    await userEvent.type(screen.getByLabelText('Short alt text'), SHORT);
    await userEvent.type(screen.getByLabelText('Long description'), ' More.');
    expect(screen.queryByRole('button', { name: 'Add short alt' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledWith({ ref: '7-0', payload: { alt: SHORT, longDescription: `${LONG} More.` } }));
    expect(mockShortAltMutateAsync).not.toHaveBeenCalled();
  });

  it('refuses a short alt identical to the long description', async () => {
    await showAll([describedFigure({ longDescription: 'Two bars side by side', pdfAlt: 'Two bars side by side', alt: 'Two bars side by side' })]);
    await userEvent.type(screen.getByLabelText('Short alt text'), 'Two bars side by side');
    expect(screen.getByText('The short alt must be shorter than the long description, not the same text.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add short alt' })).toBeDisabled();
  });

  it("labels an AI long description that isn't in /Alt yet, and saves it through the PDF", async () => {
    await showAll([createFigure({ longDescription: LONG, longDescriptionSource: 'ai', hasLongDescription: true })]);
    expect(screen.getByLabelText('Short alt text')).toHaveValue('A sample chart showing quarterly results');
    expect(screen.getByText(/Drafted by AI\. The PDF's alt text \(\/Alt\) is not this long description/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /short alt/ })).not.toBeInTheDocument();
  });

  // ─── "Accept draft" for an unsaved AI long-description draft ───

  it('shows an enabled "Accept draft" for an unsaved AI draft, and saves exactly the drafted text', async () => {
    mockMutateAsync.mockResolvedValue({});
    const figure = createFigure({ longDescription: LONG, longDescriptionSource: 'ai', hasLongDescription: true });
    await showAll([figure]);

    const button = screen.getByRole('button', { name: 'Accept draft' });
    expect(button).not.toBeDisabled();
    await userEvent.click(button);

    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledWith({
      ref: figure.ref,
      payload: { alt: figure.alt, longDescription: LONG },
    }));
  });

  it('returns to the normal disabled state once a refetch reflects the accepted draft', async () => {
    const draftFigure = createFigure({ longDescription: LONG, longDescriptionSource: 'ai', hasLongDescription: true });
    mockUseFigures.mockReturnValue({ data: { figures: [draftFigure], orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);
    const { rerender } = render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.getByRole('button', { name: 'Accept draft' })).not.toBeDisabled();

    // Simulates the GET /figures refetch after the draft is written to /Alt --
    // /Alt now holds the long description, so altIsLongDescription flips to
    // true (same saved-data contract describedFigure() relies on elsewhere
    // in this file), which also routes the row to the "Add short alt" Save,
    // not a plain "Save".
    const savedFigure = { ...draftFigure, pdfAlt: LONG, altIsLongDescription: true };
    mockUseFigures.mockReturnValue({ data: { figures: [savedFigure], orphanedReviews: [] }, isLoading: false, isError: false, error: null } as unknown as ReturnType<typeof useFigures>);
    rerender(<FiguresReviewModal {...defaultProps} />);

    expect(screen.getByRole('button', { name: 'Add short alt' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Accept draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('never shows "Accept draft" for an already-saved long description', async () => {
    await showAll([describedFigure()]);
    expect(screen.queryByRole('button', { name: 'Accept draft' })).not.toBeInTheDocument();
  });

  it('shows the normal "Save" once the AI draft itself is edited', async () => {
    const figure = createFigure({ longDescription: LONG, longDescriptionSource: 'ai', hasLongDescription: true });
    await showAll([figure]);

    await userEvent.type(screen.getByLabelText('Long description'), ' More.');

    expect(screen.queryByRole('button', { name: 'Accept draft' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });
});

describe('FiguresReviewModal alt-text reviews (D7)', () => {
  const OPENED = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const DRAFT = 'Synthetic draft: a square beside a circle';
  const openReview = (overrides: Partial<FigureReviewState> = {}): FigureReviewState => ({
    imageId: 'img_p2_1', cause: 'PARTIAL_REGION', openedAt: OPENED,
    decision: null, decidedAt: null, decidedBy: null, pending: true, ...overrides,
  });
  const pendingFigure = (overrides: Partial<FigureAltReviewItem> = {}) => createFigure({
    ref: '20-0', pageNumber: 2, alt: 'Synthetic alt in the PDF', pdfAlt: 'Synthetic alt in the PDF',
    draftShortAlt: DRAFT, review: openReview(),
    flags: { missing: false, generic: false, short: false, onManualReviewList: true, reviewPending: true },
    ...overrides,
  });
  const orphan = (overrides: Partial<OrphanedFigureReview> = {}): OrphanedFigureReview => ({
    ...openReview({ imageId: 'figure_p9_4', cause: 'PATH_ONLY' }), pageNumber: 9, ...overrides,
  } as OrphanedFigureReview);
  const lockError = () => new AxiosError('Conflict', '409', undefined, undefined, {
    status: 409, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code: 'REMEDIATION_CYCLE_LOCK_HELD', message: 'Lock held by another cycle.' } },
  });
  const showReviews = async (
    figures: FigureAltReviewItem[],
    orphanedReviews: OrphanedFigureReview[] = [],
    props: Partial<typeof defaultProps> = {},
  ) => {
    mockUseFigures.mockReturnValue({
      data: { figures, orphanedReviews }, isLoading: false, isError: false, error: null,
    } as unknown as ReturnType<typeof useFigures>);
    render(<FiguresReviewModal {...defaultProps} {...props} />, { wrapper: createWrapper() });
    await userEvent.click(screen.getByRole('button', { name: /^Waiting for review/ }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseUpdateFigureAlt.mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof useUpdateFigureAlt>);
  });

  it('lists pending figures by page with their cause, counts orphans, and labels an unknown cause', async () => {
    const later = pendingFigure({ ref: '50-0', pageNumber: 5, review: openReview({ imageId: 'img_p5_1', cause: 'LONG_DESCRIPTION_MISSING' }) });
    const earlier = pendingFigure();
    const decided = createFigure({ ref: '60-0', pageNumber: 1, review: openReview({ imageId: 'img_p1_1', decision: 'kept', pending: false }) });
    await showReviews([later, decided, earlier], [orphan({ cause: 'NOT_A_KNOWN_CAUSE' as never })]);

    expect(screen.getByRole('button', { name: 'Waiting for review (3)' })).toBeInTheDocument();
    const pages = screen.getAllByText(/^Page \d+$/).map((el) => el.textContent);
    expect(pages).toEqual(['Page 2', 'Page 5', 'Page 9']);
    expect(screen.getByText('Draft came from part of the figure only')).toBeInTheDocument();
    expect(screen.getByText('Needs a long description')).toBeInTheDocument();
    expect(screen.getAllByText('Opened 2h ago')).toHaveLength(3);
    expect(screen.getByText('Reviews for figures no longer in the PDF (1)')).toBeInTheDocument();
    expect(screen.getByText('Held for review')).toBeInTheDocument();
  });

  it('shows the alt in the PDF and the held draft side by side', async () => {
    await showReviews([pendingFigure({ longDescription: 'Synthetic long description of the shapes.', hasLongDescription: true, longDescriptionSource: 'ai' })]);
    // The card shows the PDF's alt elsewhere too; check the review panel's own column.
    const inPdfNow = screen.getByText('In the PDF now').parentElement!;
    expect(within(inPdfNow).getByText('Synthetic alt in the PDF')).toBeInTheDocument();
    expect(screen.getByText(DRAFT)).toBeInTheDocument();
    const longDescriptions = screen.getAllByText('Synthetic long description of the shapes.');
    expect(longDescriptions.some((el) => el.previousElementSibling?.textContent === 'Long description')).toBe(true);
  });

  it('keeps the current alt through the decision endpoint, using the review id', async () => {
    mockDecideMutateAsync.mockResolvedValue({ imageId: 'img_p2_1', decision: 'kept' });
    await showReviews([pendingFigure()]);
    await userEvent.click(screen.getByRole('button', { name: 'Keep current alt' }));
    expect(mockDecideMutateAsync).toHaveBeenCalledWith({ imageId: 'img_p2_1', payload: { decision: 'kept' } });
    expect(mockMutateAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(REVIEW_DECISION_SAVED_MESSAGE));
  });

  it('applies the held draft through the alt editor endpoint', async () => {
    mockMutateAsync.mockResolvedValue({});
    await showReviews([pendingFigure()]);
    await userEvent.click(screen.getByRole('button', { name: 'Apply draft' }));
    expect(mockMutateAsync).toHaveBeenCalledWith({ ref: '20-0', payload: { alt: DRAFT, longDescription: undefined } });
    expect(mockDecideMutateAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(REVIEW_DECISION_SAVED_MESSAGE));
  });

  it('applies a held long description with the draft', async () => {
    mockMutateAsync.mockResolvedValue({});
    await showReviews([pendingFigure({ longDescription: 'Synthetic long description.', hasLongDescription: true, longDescriptionSource: 'ai' })]);
    await userEvent.click(screen.getByRole('button', { name: 'Apply draft' }));
    expect(mockMutateAsync).toHaveBeenCalledWith({ ref: '20-0', payload: { alt: DRAFT, longDescription: 'Synthetic long description.' } });
  });

  it('disables Apply draft for an over-limit draft or none, and says why', async () => {
    await showReviews([pendingFigure({ draftShortAlt: 'x'.repeat(126) })]);
    expect(screen.getByRole('button', { name: 'Apply draft' })).toBeDisabled();
    expect(screen.getByText('The draft is over 125 characters: edit it below, then apply.')).toBeInTheDocument();
  });

  it('disables Apply draft when no draft is stored', async () => {
    await showReviews([pendingFigure({ draftShortAlt: null })]);
    expect(screen.getByRole('button', { name: 'Apply draft' })).toBeDisabled();
    expect(screen.getByText('No draft stored')).toBeInTheDocument();
  });

  it("edits and applies the person's own text through the alt editor endpoint", async () => {
    mockMutateAsync.mockResolvedValue({});
    await showReviews([pendingFigure()]);
    const textarea = screen.getByLabelText('Short alt text');
    await userEvent.clear(textarea);
    await userEvent.type(textarea, 'Synthetic edited alt for the shapes');
    await userEvent.click(screen.getByRole('button', { name: 'Edit and apply' }));
    expect(mockMutateAsync).toHaveBeenCalledWith({ ref: '20-0', payload: { alt: 'Synthetic edited alt for the shapes', longDescription: undefined } });
  });

  it('sends a short-alt-only edit through the alt editor while a review is open, so it decides the review', async () => {
    const LONG_TEXT = 'Synthetic long description in the PDF.';
    mockMutateAsync.mockResolvedValue({});
    await showReviews([pendingFigure({
      alt: LONG_TEXT, pdfAlt: LONG_TEXT, shortAlt: null, longDescription: LONG_TEXT, longDescriptionSource: 'edit',
      hasLongDescription: true, altIsLongDescription: true,
    })]);
    await userEvent.type(screen.getByLabelText('Short alt text'), 'Synthetic short alt');
    await userEvent.click(screen.getByRole('button', { name: 'Edit and apply' }));
    expect(mockMutateAsync).toHaveBeenCalledWith({ ref: '20-0', payload: { alt: 'Synthetic short alt', longDescription: LONG_TEXT } });
    expect(mockShortAltMutateAsync).not.toHaveBeenCalled();
  });

  it('says a short-alt edit writes the PDF while a review is open, and is Ninja-only otherwise', async () => {
    const LONG_TEXT = 'Synthetic long description in the PDF.';
    const longAltFigure = {
      alt: LONG_TEXT, pdfAlt: LONG_TEXT, shortAlt: null, longDescription: LONG_TEXT, longDescriptionSource: 'edit' as const,
      hasLongDescription: true, altIsLongDescription: true,
    };
    await showReviews([
      pendingFigure({ ...longAltFigure }),
      createFigure({ ...longAltFigure, ref: '30-0', pageNumber: 3, review: openReview({ imageId: 'img_p3_1', decision: 'kept', pending: false }) }),
    ]);
    const pendingNote = screen.getByText(/Edit and apply saves the short alt through the PDF alt editor/);
    expect(pendingNote).toHaveTextContent('it writes the PDF');
    expect(pendingNote).not.toHaveTextContent("doesn't change the PDF");

    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    const notes = screen.getAllByText(/stored in Ninja only: it doesn't change the PDF or its certification/);
    expect(notes).toHaveLength(1);
    expect(screen.getAllByText(/Edit and apply saves the short alt through the PDF alt editor/)).toHaveLength(1);
  });

  it('copies the held draft into the editor with Edit draft, leaving the PDF alt as it is, and applies the edit', async () => {
    const OVER_LIMIT = `Synthetic draft ${'y'.repeat(120)}`;
    mockMutateAsync.mockResolvedValue({});
    await showReviews([pendingFigure({
      draftShortAlt: OVER_LIMIT, longDescription: 'Synthetic held long description.', hasLongDescription: true, longDescriptionSource: 'ai',
    })]);
    expect(screen.getByRole('button', { name: 'Apply draft' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Edit draft' }));
    const textarea = screen.getByLabelText('Short alt text');
    expect(textarea).toHaveValue(OVER_LIMIT);
    expect(screen.getByLabelText('Long description')).toHaveValue('Synthetic held long description.');
    const inPdfNow = screen.getByText('In the PDF now').parentElement!;
    expect(within(inPdfNow).getByText('Synthetic alt in the PDF')).toBeInTheDocument();
    // Over the limit: shortened first, then applied.
    expect(screen.getByRole('button', { name: 'Edit and apply' })).toBeDisabled();

    await userEvent.clear(textarea);
    await userEvent.type(textarea, 'Synthetic draft, shortened');
    const apply = screen.getByRole('button', { name: 'Edit and apply' });
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    expect(mockMutateAsync).toHaveBeenCalledWith({
      ref: '20-0', payload: { alt: 'Synthetic draft, shortened', longDescription: 'Synthetic held long description.' },
    });
  });

  it('shows an improvement held as Low confidence with its AI replacement, and Edit draft copies it', async () => {
    await showReviews([pendingFigure({
      draftShortAlt: 'Synthetic replacement draft', review: openReview({ cause: 'LOW_CONFIDENCE' }),
    })]);
    expect(screen.getAllByText('Low confidence').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: 'Edit draft' }));
    expect(screen.getByLabelText('Short alt text')).toHaveValue('Synthetic replacement draft');
    const inPdfNow = screen.getByText('In the PDF now').parentElement!;
    expect(within(inPdfNow).getByText('Synthetic alt in the PDF')).toBeInTheDocument();
  });

  it('says why a Low confidence draft scored low', async () => {
    await showReviews([pendingFigure({
      review: openReview({ cause: 'LOW_CONFIDENCE' }), confidenceReason: 'not grounded in nearby text',
    })]);
    expect(screen.getByText('Low confidence: not grounded in nearby text')).toBeInTheDocument();
  });

  it('shows no reason without one (an older backend), or for another cause', async () => {
    await showReviews([
      pendingFigure({ review: openReview({ cause: 'LOW_CONFIDENCE' }) }),
      pendingFigure({ ref: '21-0', review: openReview({ imageId: 'img_p2_2', cause: 'PARTIAL_REGION' }), confidenceReason: 'image type uncertain' }),
    ]);
    expect(screen.queryByText(/^Low confidence: /)).not.toBeInTheDocument();
  });

  it('disables Edit draft when no draft is stored', async () => {
    await showReviews([pendingFigure({ draftShortAlt: null })]);
    expect(screen.getByRole('button', { name: 'Edit draft' })).toBeDisabled();
  });

  it('dismisses an orphaned review through the decision endpoint', async () => {
    mockDecideMutateAsync.mockResolvedValue({ imageId: 'figure_p9_4', decision: 'dismissed' });
    await showReviews([], [orphan()]);
    expect(screen.getByText('Drawn shapes only, no image')).toBeInTheDocument();
    expect(screen.queryByTestId('figure-crop-preview')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(mockDecideMutateAsync).toHaveBeenCalledWith({ imageId: 'figure_p9_4', payload: { decision: 'dismissed' } });
  });

  it('shows an orphan with no page as "Page unknown"', async () => {
    await showReviews([], [orphan({ pageNumber: null })]);
    expect(screen.getByText('Page unknown')).toBeInTheDocument();
  });

  it('shows the Auto Mode message when a decision hits the lock', async () => {
    mockDecideMutateAsync.mockRejectedValue(lockError());
    await showReviews([pendingFigure()]);
    await userEvent.click(screen.getByRole('button', { name: 'Keep current alt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(AUTO_MODE_LOCK_MESSAGE);
    expect(toast.error).toHaveBeenCalledWith(AUTO_MODE_LOCK_MESSAGE);
  });

  it('shows a conflict message as the API sends it', async () => {
    const message = "This review's figure is no longer in the PDF: dismiss it instead.";
    mockDecideMutateAsync.mockRejectedValue(new AxiosError('Conflict', '409', undefined, undefined, {
      status: 409, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
      data: { success: false, error: { code: 'REVIEW_FIGURE_GONE', message } },
    }));
    await showReviews([pendingFigure()]);
    await userEvent.click(screen.getByRole('button', { name: 'Keep current alt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('disables every decision while a remediation cycle is running', async () => {
    await showReviews([pendingFigure()], [orphan()], { disabled: true });
    expect(screen.getByRole('button', { name: 'Keep current alt' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Apply draft' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit and apply' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
  });

  it('shows a decided review with its decision and who made it, outside the pending list', async () => {
    const decided = createFigure({
      ref: '30-0', pageNumber: 4,
      review: openReview({ imageId: 'img_p4_1', decision: 'applied', pending: false, decidedBy: 'A Reviewer', decidedAt: OPENED }),
    });
    mockUseFigures.mockReturnValue({
      data: { figures: [decided], orphanedReviews: [] }, isLoading: false, isError: false, error: null,
    } as unknown as ReturnType<typeof useFigures>);
    render(<FiguresReviewModal {...defaultProps} />, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: 'Waiting for review (0)' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.getByText(/Applied the draft by A Reviewer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep current alt' })).not.toBeInTheDocument();
  });
});
