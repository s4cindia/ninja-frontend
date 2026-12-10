import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FigureCropPreview } from './FigureCropPreview';

const bbox = { x: 20, y: 30, width: 100, height: 80, pageWidth: 612, pageHeight: 792 };

describe('FigureCropPreview', () => {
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
});
