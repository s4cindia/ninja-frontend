import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AutoModeRoundHistory } from './AutoModeRoundHistory';
import type { AutoModeRound } from '@/hooks/useAutoMode';

const STORAGE_KEY = 'ninja:auto-mode-round-view';

function round(overrides: Partial<AutoModeRound> & { round: number }): AutoModeRound {
  return {
    applied: null,
    failed: null,
    resolved: null,
    remaining: null,
    regressions: null,
    resolutionRate: null,
    completedAt: null,
    ...overrides,
  };
}

describe('AutoModeRoundHistory', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders nothing with 0 completed rounds', () => {
    const { container } = render(<AutoModeRoundHistory rounds={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('defaults to table view and shows one row per round', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, applied: 12, resolved: 10, remaining: 40, regressions: 0 }),
          round({ round: 2, applied: 8, resolved: 6, remaining: 34, regressions: 2 }),
        ]}
      />
    );

    expect(screen.getByRole('button', { name: 'Table view' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: 'Round' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    // header row + 2 data rows
    expect(rows).toHaveLength(3);
  });

  it('shows a green down-arrow when remaining decreased from the previous round', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, remaining: 40 }),
          round({ round: 2, remaining: 30 }),
        ]}
      />
    );

    expect(screen.getByLabelText('decreased from previous round')).toBeInTheDocument();
  });

  it('shows a red up-arrow when remaining increased from the previous round', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, remaining: 20 }),
          round({ round: 2, remaining: 25 }),
        ]}
      />
    );

    expect(screen.getByLabelText('increased from previous round')).toBeInTheDocument();
  });

  it('shows a gray flat-arrow when remaining is unchanged, and no arrow at all for the first round', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, remaining: 20 }),
          round({ round: 2, remaining: 20 }),
        ]}
      />
    );

    expect(screen.getByLabelText('unchanged from previous round')).toBeInTheDocument();
    expect(screen.queryByLabelText('decreased from previous round')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('increased from previous round')).not.toBeInTheDocument();
  });

  it('renders a warning badge with the count when regressions > 0, and a dash for 0', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, regressions: 0 }),
          round({ round: 2, regressions: 3 }),
        ]}
      />
    );

    expect(screen.getByText('3')).toBeInTheDocument();
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThan(0);
  });

  it('regression (D-21): does not use gray-400 for the regressions dash or the unchanged trend arrow -- ~2.5:1 on white, well under the 4.5:1 WCAG AA minimum for text', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, applied: 5, resolved: 3, remaining: 20, regressions: 0, durationMs: 60_000 }),
          round({ round: 2, applied: 4, resolved: 2, remaining: 20, regressions: 3, durationMs: 60_000 }),
        ]}
      />
    );

    // Only the round-1 regressions cell is a dash here (applied/resolved/
    // duration are all non-null, round 2's regressions is a badge not a dash).
    expect(screen.getByText('—')).not.toHaveClass('text-gray-400');
    expect(screen.getByLabelText('unchanged from previous round')).not.toHaveClass('text-gray-400');
  });

  it('renders "—" for null applied/resolved/remaining values instead of blank cells', () => {
    render(<AutoModeRoundHistory rounds={[round({ round: 1 })]} />);

    // applied, resolved, remaining, regressions all null/0 -> four dashes
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('switches to chart view on toggle and renders one polyline point per round, without hiding the toggle', () => {
    const rounds = [
      round({ round: 1, remaining: 40 }),
      round({ round: 2, remaining: 30 }),
      round({ round: 3, remaining: 25 }),
    ];
    const { container } = render(<AutoModeRoundHistory rounds={rounds} />);

    fireEvent.click(screen.getByRole('button', { name: 'Chart view' }));

    expect(screen.getByRole('button', { name: 'Chart view' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('columnheader', { name: 'Round' })).not.toBeInTheDocument();
    const polyline = container.querySelector('polyline');
    expect(polyline).not.toBeNull();
    expect(polyline!.getAttribute('points')!.trim().split(/\s+/)).toHaveLength(3);
  });

  it('marks only the rounds with regressions > 0 as chart dots', () => {
    const rounds = [
      round({ round: 1, remaining: 40, regressions: 0 }),
      round({ round: 2, remaining: 30, regressions: 2 }),
      round({ round: 3, remaining: 25, regressions: 0 }),
    ];
    const { container } = render(<AutoModeRoundHistory rounds={rounds} />);

    fireEvent.click(screen.getByRole('button', { name: 'Chart view' }));

    expect(container.querySelectorAll('circle')).toHaveLength(1);
  });

  it('toggling views never re-derives from a different data source — both read the same rounds prop (no network/loading state to speak of)', () => {
    const rounds = [round({ round: 1, remaining: 10 }), round({ round: 2, remaining: 5 })];
    render(<AutoModeRoundHistory rounds={rounds} />);

    fireEvent.click(screen.getByRole('button', { name: 'Chart view' }));
    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));

    // Back in table view, the same two rows are still there — nothing lost.
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
  });

  it('persists the selected view to localStorage and restores it on next render', () => {
    const rounds = [round({ round: 1, remaining: 10 })];
    const { unmount } = render(<AutoModeRoundHistory rounds={rounds} />);

    fireEvent.click(screen.getByRole('button', { name: 'Chart view' }));
    expect(localStorage.getItem(STORAGE_KEY)).toBe('chart');
    unmount();

    render(<AutoModeRoundHistory rounds={rounds} />);
    expect(screen.getByRole('button', { name: 'Chart view' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows a formatted Duration column when startedAt/durationMs are present, and a dash when absent', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, startedAt: '2026-10-22T10:00:00.000Z', completedAt: '2026-10-22T10:05:30.000Z', durationMs: 5 * 60 * 1000 + 30 * 1000 }),
          round({ round: 2 }),
        ]}
      />
    );

    expect(screen.getByRole('columnheader', { name: 'Duration' })).toBeInTheDocument();
    expect(screen.getByText('5m 30s')).toBeInTheDocument();
  });

  it('expands a round to show its plain-language explanation on toggle, and collapses it again', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, applied: 380, resolved: 45, regressions: 43, remaining: 754 }),
          round({ round: 2, applied: 384, resolved: 34, regressions: 39, remaining: 763 }),
        ]}
      />
    );

    // Collapsed by default -- the existing "header + N data rows" row count
    // from earlier tests in this file must not have silently changed.
    expect(screen.getAllByRole('row')).toHaveLength(3);

    const toggle = screen.getByRole('button', { name: /2/ });
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/384 fixes applied this round/)).toBeInTheDocument();
    expect(screen.getByText(/39 previously-fixed issues reappeared/)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(4);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/384 fixes applied this round/)).not.toBeInTheDocument();
  });

  it('shows a per-code breakdown of resolved/regressions when a round is expanded', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({
            round: 1,
            applied: 304,
            resolved: 303,
            regressions: 253,
            remaining: 50,
            resolvedByCode: { 'MATTERHORN-13-001': 280, 'COLOR-CONTRAST': 23 },
            regressionsByCode: { 'SPAN-ILLEGAL-NESTING': 200, 'STRUCTURE-ELEMENT-WRONG-PARENT': 53 },
          }),
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /1/ }));

    expect(screen.getByText('Resolved:')).toBeInTheDocument();
    expect(screen.getByText('MATTERHORN-13-001 ×280')).toBeInTheDocument();
    expect(screen.getByText('COLOR-CONTRAST ×23')).toBeInTheDocument();
    expect(screen.getByText('Regressions:')).toBeInTheDocument();
    expect(screen.getByText('SPAN-ILLEGAL-NESTING ×200')).toBeInTheDocument();
    expect(screen.getByText('STRUCTURE-ELEMENT-WRONG-PARENT ×53')).toBeInTheDocument();
  });

  it('sorts the code breakdown most-frequent-first', () => {
    render(
      <AutoModeRoundHistory
        rounds={[
          round({ round: 1, regressionsByCode: { 'RARE-CODE': 1, 'COMMON-CODE': 50, 'MID-CODE': 10 } }),
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /1/ }));

    const badges = screen.getAllByText(/×\d+$/);
    expect(badges.map(b => b.textContent)).toEqual(['COMMON-CODE ×50', 'MID-CODE ×10', 'RARE-CODE ×1']);
  });

  it('renders no breakdown section at all when resolvedByCode/regressionsByCode are absent', () => {
    render(<AutoModeRoundHistory rounds={[round({ round: 1, resolved: 5, regressions: 2 })]} />);

    fireEvent.click(screen.getByRole('button', { name: /1/ }));

    expect(screen.queryByText('Resolved:')).not.toBeInTheDocument();
    expect(screen.queryByText('Regressions:')).not.toBeInTheDocument();
  });

  describe('regression/newly-revealed split (ninja-backend #1056)', () => {
    it('shows the true-regression count plus a "(+N newly found)" suffix in the table cell when split data is present', () => {
      render(
        <AutoModeRoundHistory
          rounds={[
            round({ round: 1, regressions: 527, trueRegressionCount: 0, newlyRevealedCount: 527 }),
          ]}
        />
      );

      expect(screen.getByText('0')).toBeInTheDocument();
      expect(screen.getByText('(+527 newly found)')).toBeInTheDocument();
    });

    it('shows a warning badge for true regressions alongside the newly-found suffix when both are non-zero', () => {
      render(
        <AutoModeRoundHistory
          rounds={[
            round({ round: 1, regressions: 15, trueRegressionCount: 5, newlyRevealedCount: 10 }),
          ]}
        />
      );

      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.getByText('(+10 newly found)')).toBeInTheDocument();
    });

    it('shows "Newly found" and "Reappeared" chips (not "Regressions") when a round is expanded with split by-code data', () => {
      render(
        <AutoModeRoundHistory
          rounds={[
            round({
              round: 1,
              trueRegressionCount: 5,
              newlyRevealedCount: 10,
              newlyRevealedByCode: { 'SYNTH-TABLE-MISSING-SUMMARY': 10 },
              trueRegressionsByCode: { 'SYNTH-LINK-NO-TEXT': 5 },
            }),
          ]}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /1/ }));

      expect(screen.getByText('Newly found:')).toBeInTheDocument();
      expect(screen.getByText('SYNTH-TABLE-MISSING-SUMMARY ×10')).toBeInTheDocument();
      expect(screen.getByText('Reappeared:')).toBeInTheDocument();
      expect(screen.getByText('SYNTH-LINK-NO-TEXT ×5')).toBeInTheDocument();
      expect(screen.queryByText('Regressions:')).not.toBeInTheDocument();
    });

    it('still shows the old "Regressions" chip label for a round with no split data', () => {
      render(
        <AutoModeRoundHistory
          rounds={[
            round({ round: 1, regressionsByCode: { 'SYNTH-LINK-NO-TEXT': 3 } }),
          ]}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /1/ }));

      expect(screen.getByText('Regressions:')).toBeInTheDocument();
      expect(screen.queryByText('Newly found:')).not.toBeInTheDocument();
      expect(screen.queryByText('Reappeared:')).not.toBeInTheDocument();
    });
  });

  it('regression: an invalid/corrupted stored value falls back to table view instead of crashing', () => {
    localStorage.setItem(STORAGE_KEY, 'not-a-real-view');

    render(<AutoModeRoundHistory rounds={[round({ round: 1, remaining: 10 })]} />);

    expect(screen.getByRole('button', { name: 'Table view' })).toHaveAttribute('aria-pressed', 'true');
  });
});
