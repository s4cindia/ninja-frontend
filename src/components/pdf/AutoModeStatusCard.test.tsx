import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { AutoModeStatusCard } from './AutoModeStatusCard';
import type { AutoModeStatusResponse } from '@/types/pdfAutoMode.types';
import type { AutoModeRound } from '@/hooks/useAutoMode';
import type { ApplyProgressState } from '@/hooks/useApplyProgress';
import type { CurrentRoundPhase } from '@/utils/autoModeRoundPhase';

function status(overrides?: Partial<AutoModeStatusResponse>): AutoModeStatusResponse {
  return {
    mode: 'auto',
    autoStatus: 'running',
    autoStopReason: null,
    autoRoundsCompleted: 3,
    autoMaxRounds: 10,
    autoCostSpentUsd: 0.42,
    autoCostLimitUsd: 2,
    autoColorContrastMode: null,
    autoAltTextMode: null,
    autoLinkTextMode: null,
    autoBookmarkMode: null,
    autoStallEscalated: false,
    fullAutoModeEffective: false,
    autoEscalateOnStallEffective: false,
    ...overrides,
  };
}

function renderCard(
  overrides?: Partial<AutoModeStatusResponse>,
  props?: { isStopping?: boolean; stopError?: unknown; stopSucceeded?: boolean; rounds?: AutoModeRound[]; applyProgress?: ApplyProgressState; currentPhase?: CurrentRoundPhase | null; batchItem?: boolean }
) {
  const onStop = vi.fn();
  const utils = render(
    <AutoModeStatusCard
      status={status(overrides)}
      onStop={onStop}
      isStopping={props?.isStopping ?? false}
      stopError={props?.stopError}
      stopSucceeded={props?.stopSucceeded}
      rounds={props?.rounds ?? []}
      applyProgress={props?.applyProgress}
      currentPhase={props?.currentPhase}
      batchItem={props?.batchItem}
    />
  );
  return { onStop, ...utils };
}

describe('AutoModeStatusCard', () => {
  it('renders nothing before a run has ever started (autoStatus null) — the header Start button is the entry point, not this card', () => {
    const { container } = renderCard({ autoStatus: null });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows round progress, cost spent, and a Stop button while running', () => {
    renderCard({ autoRoundsCompleted: 3, autoMaxRounds: 10, autoCostSpentUsd: 0.42, autoCostLimitUsd: 2 });

    expect(screen.getByText(/round 4 in progress/i)).toBeInTheDocument();
    expect(screen.getByText(/\$0\.42 of \$2\.00 spent/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stop/i })).toBeInTheDocument();
  });

  it('regression: labels round 1 as "in progress" while running, not "round 0 of N" — a raw autoRoundsCompleted of 0 (no round finished yet) reads as stuck otherwise', () => {
    renderCard({ autoRoundsCompleted: 0, autoMaxRounds: 10 });

    expect(screen.getByText(/round 1 in progress/i)).toBeInTheDocument();
    expect(screen.queryByText(/round 0 of/i)).not.toBeInTheDocument();
  });

  it.each([
    ['guidance-only' as const, /contrast: guidance only/i],
    ['disabled' as const, /contrast: disabled/i],
    ['apply-to-pdf' as const, /contrast: auto-apply/i],
    [null, /contrast: inherited/i],
  ])('labels an explicit autoColorContrastMode of %s correctly while running', (mode, expectedText) => {
    renderCard({ autoColorContrastMode: mode });

    expect(screen.getByText(expectedText)).toBeInTheDocument();
  });

  it('shows the contrast label on the terminal (stopped) summary too', () => {
    renderCard({ autoStatus: 'stopped', autoStopReason: 'converged', autoColorContrastMode: 'apply-to-pdf' });

    expect(screen.getByText(/contrast: auto-apply/i)).toBeInTheDocument();
  });

  it('shows Full Auto Mode and Auto-escalate on stall status while running -- real incident (2026-11-16): neither was visible anywhere on this page', () => {
    renderCard({ fullAutoModeEffective: true, autoEscalateOnStallEffective: true });

    expect(screen.getByText(/full auto mode: on/i)).toBeInTheDocument();
    expect(screen.getByText(/auto-escalate on stall: on/i)).toBeInTheDocument();
  });

  it('labels Full Auto Mode / Auto-escalate on stall as Off when the effective value resolves false', () => {
    renderCard({ fullAutoModeEffective: false, autoEscalateOnStallEffective: false });

    expect(screen.getByText(/full auto mode: off/i)).toBeInTheDocument();
    expect(screen.getByText(/auto-escalate on stall: off/i)).toBeInTheDocument();
  });

  it('flags that the one-time stall escalation already fired for this run', () => {
    renderCard({ autoEscalateOnStallEffective: true, autoStallEscalated: true });

    expect(screen.getByText(/auto-escalate on stall: on \(escalated\)/i)).toBeInTheDocument();
  });

  it('does not show the escalated suffix when escalation has not fired', () => {
    renderCard({ autoEscalateOnStallEffective: true, autoStallEscalated: false });

    expect(screen.queryByText(/escalated/i)).not.toBeInTheDocument();
  });

  it('shows the effective-settings summary on the terminal (stopped) summary too', () => {
    renderCard({
      autoStatus: 'stopped',
      autoStopReason: 'converged',
      fullAutoModeEffective: true,
      autoEscalateOnStallEffective: true,
      autoStallEscalated: true,
    });

    expect(screen.getByText(/full auto mode: on/i)).toBeInTheDocument();
    expect(screen.getByText(/auto-escalate on stall: on \(escalated\)/i)).toBeInTheDocument();
  });

  it('calls onStop when Stop is clicked', () => {
    const { onStop } = renderCard();

    fireEvent.click(screen.getByRole('button', { name: /stop/i }));

    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('disables Stop and shows a stopping label while isStopping is true', () => {
    renderCard(undefined, { isStopping: true });

    const stopButton = screen.getByRole('button', { name: /stopping/i });
    expect(stopButton).toBeDisabled();
  });

  it('shows the stop error message when stopError is set', () => {
    renderCard(undefined, { stopError: new Error('boom') });

    expect(screen.getByText('boom')).toBeInTheDocument();
  });

  it('does not show a stop error when stopError is null (real bug: useMutation.error defaults to null, not undefined, before any attempt)', () => {
    renderCard(undefined, { stopError: null });

    expect(screen.queryByText(/an unexpected error occurred/i)).not.toBeInTheDocument();
  });

  it('shows a success-styled alert when stopped due to convergence', () => {
    renderCard({ autoStatus: 'stopped', autoStopReason: 'converged', autoRoundsCompleted: 4 });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/no more ai-actionable fixes remain/i);
    expect(alert.className).toMatch(/green/);
  });

  it('shows a warning-styled alert when stopped due to the round limit', () => {
    renderCard({ autoStatus: 'stopped', autoStopReason: 'round_limit' });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/reached the maximum number of rounds/i);
    expect(alert.className).toMatch(/yellow/);
  });

  it('shows an error-styled alert when stopped manually', () => {
    renderCard({ autoStatus: 'stopped', autoStopReason: 'manual_stop' });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/stopped by the operator/i);
    expect(alert.className).toMatch(/red/);
  });

  it('renders the round-by-round history while running when rounds are provided', () => {
    renderCard(undefined, {
      rounds: [
        { round: 1, applied: 12, failed: 0, resolved: 10, remaining: 40, regressions: 0, resolutionRate: 20, completedAt: null },
      ],
    });

    expect(screen.getByText('Round-by-round')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Round' })).toBeInTheDocument();
  });

  it('renders the round-by-round history on the terminal (stopped) summary too', () => {
    renderCard(
      { autoStatus: 'stopped', autoStopReason: 'converged' },
      { rounds: [{ round: 1, applied: 12, failed: 0, resolved: 10, remaining: 40, regressions: 0, resolutionRate: 20, completedAt: null }] }
    );

    expect(screen.getByText('Round-by-round')).toBeInTheDocument();
  });

  it('does not render the round history section when no rounds have completed yet', () => {
    renderCard();

    expect(screen.queryByText('Round-by-round')).not.toBeInTheDocument();
  });

  it('shows live apply-progress counts while running, when connected with a total', () => {
    renderCard(undefined, {
      applyProgress: { applied: 12, failed: 1, processed: 13, total: 910, source: 'auto_loop', connected: true },
    });

    expect(screen.getByText(/Applying fixes: 13\/910 processed/)).toBeInTheDocument();
    expect(screen.getByText(/12 applied/)).toBeInTheDocument();
    expect(screen.getByText(/1 failed/)).toBeInTheDocument();
  });

  it('omits the failed count when nothing has failed', () => {
    renderCard(undefined, {
      applyProgress: { applied: 5, failed: 0, processed: 5, total: 100, source: 'apply_all', connected: true },
    });

    expect(screen.getByText(/Applying fixes: 5\/100 processed/)).toBeInTheDocument();
    expect(screen.queryByText(/failed/)).not.toBeInTheDocument();
  });

  it('does not show apply-progress when not connected', () => {
    renderCard(undefined, {
      applyProgress: { applied: null, failed: null, processed: null, total: null, source: null, connected: false },
    });

    expect(screen.queryByText(/Applying fixes:/)).not.toBeInTheDocument();
  });

  it('does not show apply-progress when connected but no total has arrived yet', () => {
    renderCard(undefined, {
      applyProgress: { applied: null, failed: null, processed: null, total: null, source: null, connected: true },
    });

    expect(screen.queryByText(/Applying fixes:/)).not.toBeInTheDocument();
  });

  it('does not show apply-progress on the terminal (stopped) summary, even if the prop is somehow still set', () => {
    renderCard(
      { autoStatus: 'stopped', autoStopReason: 'converged' },
      { applyProgress: { applied: 5, failed: 0, processed: 5, total: 10, source: 'apply_all', connected: true } }
    );

    expect(screen.queryByText(/Applying fixes:/)).not.toBeInTheDocument();
  });

  it('shows the current round phase and a live elapsed timer that ticks every second while running', () => {
    vi.useFakeTimers();
    try {
      const since = new Date('2026-10-22T10:00:00.000Z');
      vi.setSystemTime(since);
      renderCard(undefined, { currentPhase: { label: 'Applying fixes', since: since.toISOString() } });

      expect(screen.getByText('Applying fixes · 0s')).toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(90 * 1000); });

      expect(screen.getByText('Applying fixes · 1m 30s')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no current-phase line when currentPhase is not provided', () => {
    renderCard();

    expect(screen.queryByText(/Analyzing issues|Applying fixes|Re-auditing/)).not.toBeInTheDocument();
  });

  it('does not show the current-phase line on the terminal (stopped) summary, even if the prop is somehow still set', () => {
    renderCard(
      { autoStatus: 'stopped', autoStopReason: 'converged' },
      { currentPhase: { label: 'Re-auditing', since: '2026-10-22T10:00:00.000Z' } }
    );

    expect(screen.queryByText(/Re-auditing/)).not.toBeInTheDocument();
  });
  describe('run interrupted by a server restart (ninja-backend#962/#963)', () => {
    const interrupted = {
      autoStatus: 'stopped' as const,
      autoStopReason: 'interrupted' as const,
      autoRoundsCompleted: 2,
      autoInterruptedStage: 'apply_fixes',
      autoInterruptedAt: '2026-12-03T08:00:00.000Z',
    };

    it('says the run will resume automatically, with the interrupted step, and keeps the progress so far', () => {
      renderCard(interrupted);
      expect(screen.getByText(/interrupted by a server restart — resuming automatically/i)).toBeInTheDocument();
      expect(screen.getByText(/interrupted while applying fixes at/i)).toBeInTheDocument();
      expect(screen.getByText(/2 of 10 rounds, \$0\.42 of \$2\.00 spent/)).toBeInTheDocument();
      expect(screen.queryByText(/round 3 in progress/i)).not.toBeInTheDocument();
    });

    it('omits the step when the backend sends no stage', () => {
      renderCard({ ...interrupted, autoInterruptedStage: null });
      expect(screen.queryByText(/Interrupted (between|during|before|while|after) /)).not.toBeInTheDocument();
      expect(screen.getByText(/Interrupted at /)).toBeInTheDocument();
      expect(screen.getByText(/resuming automatically/i)).toBeInTheDocument();
    });

    it('on a batch item, says the batch will retry it, with no resume and no cancel button', () => {
      renderCard(interrupted, { batchItem: true });
      expect(screen.getByText('Interrupted — the batch will retry it.')).toBeInTheDocument();
      expect(screen.getByText(/2 of 10 rounds, \$0\.42 of \$2\.00 spent/)).toBeInTheDocument();
      expect(screen.queryByText(/resuming automatically/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cancel automatic resume/i })).not.toBeInTheDocument();
    });

    it('uses the batch wording once the backend has cancelled the resume for the batch (no autoInterruptedAt), even outside the batch view', () => {
      renderCard({ ...interrupted, autoInterruptedStage: null, autoInterruptedAt: null });
      expect(screen.getByText('Interrupted — the batch will retry it.')).toBeInTheDocument();
      expect(screen.queryByText(/resuming automatically/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cancel automatic resume/i })).not.toBeInTheDocument();
    });

    it('offers to cancel the automatic resume via the Stop handler', () => {
      const { onStop } = renderCard(interrupted);
      fireEvent.click(screen.getByRole('button', { name: /cancel automatic resume/i }));
      expect(onStop).toHaveBeenCalledTimes(1);
    });

    it('disables the cancel button while the stop request is in flight', () => {
      renderCard(interrupted, { isStopping: true });
      expect(screen.getByRole('button', { name: /cancelling/i })).toBeDisabled();
    });

    it('renders the normal running card once the backend has resumed the run', () => {
      const { rerender } = renderCard(interrupted);
      rerender(
        <AutoModeStatusCard
          status={status({ autoStatus: 'running', autoStopReason: null, autoRoundsCompleted: 2 })}
          onStop={vi.fn()}
          isStopping={false}
          rounds={[]}
        />,
      );
      expect(screen.getByText(/round 3 in progress/i)).toBeInTheDocument();
      expect(screen.queryByText(/resuming automatically/i)).not.toBeInTheDocument();
    });

    it('shows interrupted_too_often as a plain stopped reason, with no resume offered', () => {
      renderCard({ autoStatus: 'stopped', autoStopReason: 'interrupted_too_often' });
      expect(screen.getByText(/interrupted by server restarts too many times/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cancel automatic resume/i })).not.toBeInTheDocument();
    });
  });
});
