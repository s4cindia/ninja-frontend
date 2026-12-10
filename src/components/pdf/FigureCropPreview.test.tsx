import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { FigureCropPreview } from './FigureCropPreview';

vi.mock('@/hooks/usePdfDocumentProxy', () => ({
  usePdfDocumentProxy: vi.fn(),
}));
import { usePdfDocumentProxy } from '@/hooks/usePdfDocumentProxy';
const mockUsePdfDocumentProxy = vi.mocked(usePdfDocumentProxy);

const bbox = { x: 20, y: 30, width: 100, height: 80, pageWidth: 612, pageHeight: 792 };

function fakeProxy() {
  const fakePage = {
    getViewport: () => ({ width: 100, height: 100 }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
  };
  return { getPage: vi.fn().mockResolvedValue(fakePage) };
}

describe('FigureCropPreview', () => {
  beforeEach(() => {
    mockUsePdfDocumentProxy.mockReturnValue({ proxy: fakeProxy(), isLoading: false, error: null } as unknown as ReturnType<typeof usePdfDocumentProxy>);
  });

  it('renders a fixed-size crop container at the requested dimensions', () => {
    const { container } = render(
      <FigureCropPreview pdfUrl="https://example.com/test.pdf" pageNumber={2} bbox={bbox} width={160} height={120} />
    );

    const crop = container.firstElementChild as HTMLElement;
    expect(crop.style.width).toBe('160px');
    expect(crop.style.height).toBe('120px');
  });

  it('defaults to a 160x120 thumbnail when no size is given', () => {
    const { container } = render(
      <FigureCropPreview pdfUrl="https://example.com/test.pdf" pageNumber={1} bbox={bbox} />
    );

    const crop = container.firstElementChild as HTMLElement;
    expect(crop.style.width).toBe('160px');
    expect(crop.style.height).toBe('120px');
  });

  it('exposes an accessible image role and label naming the figure\'s page', async () => {
    render(<FigureCropPreview pdfUrl="https://example.com/test.pdf" pageNumber={7} bbox={bbox} />);

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Preview of the figure on page 7' })).toBeInTheDocument();
    });
  });

  it('shows visible "Preview unavailable" text (not just an icon) when the document fails to load', () => {
    mockUsePdfDocumentProxy.mockReturnValue({ proxy: null, isLoading: false, error: new Error('failed to load') } as unknown as ReturnType<typeof usePdfDocumentProxy>);

    render(<FigureCropPreview pdfUrl="https://example.com/test.pdf" pageNumber={3} bbox={bbox} />);

    expect(screen.getByText('Preview unavailable')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Preview unavailable for the figure on page 3' })).toBeInTheDocument();
  });

  it('calls getPage for the right page once the shared document is ready', async () => {
    const proxy = fakeProxy();
    mockUsePdfDocumentProxy.mockReturnValue({ proxy, isLoading: false, error: null } as unknown as ReturnType<typeof usePdfDocumentProxy>);

    render(<FigureCropPreview pdfUrl="https://example.com/test.pdf" pageNumber={11} bbox={bbox} />);

    await waitFor(() => {
      expect(proxy.getPage).toHaveBeenCalledWith(11);
    });
  });
});
