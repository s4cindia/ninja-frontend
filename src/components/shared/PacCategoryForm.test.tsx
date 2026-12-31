import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PacCategoryEntryGrid, PacCategoryBreakdown } from './PacCategoryForm';
import { emptyPacCategoryDraft, parsePacCategoryDraft, type PacCategoryCount } from '@/types/pacCategories';

describe('parsePacCategoryDraft', () => {
  it('defaults every blank cell to 0 -- no cell is required', () => {
    const result = parsePacCategoryDraft(emptyPacCategoryDraft());
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.categories).toHaveLength(11);
    expect(result.categories.every((c) => c.passed === 0 && c.warned === 0 && c.failed === 0)).toBe(true);
  });

  it('parses entered integers per category/field', () => {
    const draft = emptyPacCategoryDraft();
    draft.fonts = { passed: '8', warned: '1', failed: '2' };
    const result = parsePacCategoryDraft(draft);
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.categories.find((c) => c.key === 'fonts')).toEqual({ key: 'fonts', passed: 8, warned: 1, failed: 2 });
  });

  it('rejects a negative count with a category/field-specific message', () => {
    const draft = emptyPacCategoryDraft();
    draft.metadata.failed = '-1';
    const result = parsePacCategoryDraft(draft);
    expect(result).toEqual({ error: 'Metadata failed must be a whole number of 0 or more.' });
  });

  it('rejects a non-integer count', () => {
    const draft = emptyPacCategoryDraft();
    draft.fonts.passed = '1.5';
    const result = parsePacCategoryDraft(draft);
    expect(result).toEqual({ error: 'Fonts passed must be a whole number of 0 or more.' });
  });
});

describe('PacCategoryEntryGrid', () => {
  it('renders a Passed/Warned/Failed input for every one of the 11 categories', () => {
    render(<PacCategoryEntryGrid idPrefix="t" draft={emptyPacCategoryDraft()} onChange={() => {}} />);
    expect(screen.getByLabelText('PDF Syntax passed')).toBeInTheDocument();
    expect(screen.getByLabelText('Document Settings failed')).toBeInTheDocument();
  });

  it('calls onChange with the category key, field, and new value on edit', () => {
    const onChange = vi.fn();
    render(<PacCategoryEntryGrid idPrefix="t" draft={emptyPacCategoryDraft()} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Fonts failed'), { target: { value: '3' } });
    expect(onChange).toHaveBeenCalledWith('fonts', 'failed', '3');
  });

  it('shows a live computed Total Failed/Total Warned as cells are filled, and never computes Fail from Warned', () => {
    const draft = emptyPacCategoryDraft();
    draft.fonts = { passed: '', warned: '4', failed: '2' };
    draft.metadata = { passed: '', warned: '', failed: '1' };
    render(<PacCategoryEntryGrid idPrefix="t" draft={draft} onChange={() => {}} />);
    expect(screen.getByText('3')).toBeInTheDocument(); // Total Failed: 2 + 1
    expect(screen.getByText('4')).toBeInTheDocument(); // Total Warned
    expect(screen.getByText(/informational only, no waiver needed/)).toBeInTheDocument();
  });
});

describe('PacCategoryBreakdown', () => {
  it('renders every category row, filling in -- for an uncovered category and showing entered values for a covered one', () => {
    const categories: PacCategoryCount[] = [{ key: 'fonts', passed: 8, warned: 1, failed: 2 }];
    render(<PacCategoryBreakdown categories={categories} />);
    expect(screen.getByText('Role Mapping')).toBeInTheDocument(); // uncovered category still listed
    const fontsRow = screen.getByText('Fonts').closest('tr')!;
    expect(within(fontsRow).getByText('8')).toBeInTheDocument();
  });

  it('computes and shows the Total row from the supplied categories', () => {
    const categories: PacCategoryCount[] = [
      { key: 'fonts', passed: 8, warned: 1, failed: 2 },
      { key: 'content', passed: 2, warned: 0, failed: 1 },
    ];
    render(<PacCategoryBreakdown categories={categories} />);
    expect(screen.getByText('Total')).toBeInTheDocument();
  });
});
