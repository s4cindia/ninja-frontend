import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { PdfPhaseStepper } from './PdfPhaseStepper';
import type { Phase } from '@/utils/pdfPhaseStepper';

function phase(overrides: Partial<Phase> & Pick<Phase, 'id' | 'label' | 'status'>): Phase {
  return { ...overrides };
}

const FIVE_PHASES: Phase[] = [
  phase({ id: 'audit', label: 'Audit', status: 'done', durationMs: 120_000 }),
  phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'not-started' }),
  phase({ id: 'remediation', label: 'Remediation', status: 'not-started' }),
  phase({ id: 'verification', label: 'Verification', status: 'not-started' }),
  phase({ id: 'compliance', label: 'Compliance', status: 'not-started' }),
];

describe('PdfPhaseStepper', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders all 5 phases in order with their labels', () => {
    render(<PdfPhaseStepper phases={FIVE_PHASES} />);

    const container = screen.getByTestId('pdf-phase-stepper');
    expect(container).toHaveTextContent('Audit');
    expect(container).toHaveTextContent('AI Analysis');
    expect(container).toHaveTextContent('Remediation');
    expect(container).toHaveTextContent('Verification');
    expect(container).toHaveTextContent('Compliance');
  });

  it('shows a formatted duration for a done phase', () => {
    render(<PdfPhaseStepper phases={FIVE_PHASES} />);

    expect(screen.getByTestId('pdf-phase-audit')).toHaveTextContent('2m 0s');
  });

  it('shows a detail string for an in-progress phase (e.g. Round N) without a liveSince anchor', () => {
    const phases = FIVE_PHASES.map(p => p.id === 'remediation' ? { ...p, status: 'in-progress' as const, detail: 'Round 3' } : p);
    render(<PdfPhaseStepper phases={phases} />);

    expect(screen.getByTestId('pdf-phase-remediation')).toHaveTextContent('Round 3');
  });

  it('regression: renders action-needed without an animated spinner, and shows its detail text -- an "action-needed" phase has no live process actually running (unlike in-progress), so animating it read as a stuck/hung backend to an operator checking back hours later', () => {
    const phases = FIVE_PHASES.map(p => p.id === 'verification'
      ? { ...p, status: 'action-needed' as const, detail: 'Needs: Re-run AI Analysis (final check)' }
      : p
    );

    render(<PdfPhaseStepper phases={phases} />);

    const verification = screen.getByTestId('pdf-phase-verification');
    expect(verification).toHaveTextContent('Needs: Re-run AI Analysis (final check)');
    expect(verification.querySelector('.animate-spin')).not.toBeInTheDocument();
  });

  it('combines detail and a live-ticking duration for a phase with a liveSince anchor', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T12:00:10.000Z'));
    const phases = FIVE_PHASES.map(p => p.id === 'remediation'
      ? { ...p, status: 'in-progress' as const, detail: 'Round 1', liveSince: '2026-10-01T12:00:00.000Z' }
      : p
    );

    render(<PdfPhaseStepper phases={phases} />);

    const remediation = screen.getByTestId('pdf-phase-remediation');
    expect(remediation).toHaveTextContent('Round 1');
    expect(remediation).toHaveTextContent('10s');
  });

  it('ticks the live duration forward every second', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'));
    const phases = FIVE_PHASES.map(p => p.id === 'remediation'
      ? { ...p, status: 'in-progress' as const, liveSince: '2026-10-01T12:00:00.000Z' }
      : p
    );

    render(<PdfPhaseStepper phases={phases} />);
    expect(screen.getByTestId('pdf-phase-remediation')).toHaveTextContent('0s');

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByTestId('pdf-phase-remediation')).toHaveTextContent('5s');
  });

  it('does not show a duration/detail line for a not-started phase with neither', () => {
    render(<PdfPhaseStepper phases={FIVE_PHASES} />);

    const aiAnalysis = screen.getByTestId('pdf-phase-ai-analysis');
    // Only the label text, nothing else below it.
    expect(aiAnalysis.textContent).toBe('AI Analysis');
  });

  it('does not run a ticking interval at all when no phase has a liveSince anchor', () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(global, 'setInterval');

    render(<PdfPhaseStepper phases={FIVE_PHASES} />);

    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  describe('total-time indicator', () => {
    it('renders nothing when pipelineStartedAt is omitted', () => {
      render(<PdfPhaseStepper phases={FIVE_PHASES} />);

      expect(screen.queryByTestId('pdf-phase-stepper-total')).not.toBeInTheDocument();
    });

    it('shows the accurate sum of completed-phase durations immediately, even mounting straight onto an already-finished pipeline -- no wall-clock guessing needed (D-21: Total is a pure function of durationMs/liveSince, never Date.now()-at-mount, so unlike the old pipelineStartedAt-anchored design there is nothing to backdate)', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-01T15:00:00.000Z')); // hours after pipelineStartedAt/the phases' own timestamps
      const allDone: Phase[] = [
        phase({ id: 'audit', label: 'Audit', status: 'done', durationMs: 60_000 }),
        phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'done', durationMs: 90_000 }),
        phase({ id: 'remediation', label: 'Remediation', status: 'done', durationMs: 30_000 }),
        phase({ id: 'verification', label: 'Verification', status: 'done' }),
        phase({ id: 'compliance', label: 'Compliance', status: 'done' }),
      ];

      render(<PdfPhaseStepper phases={allDone} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);

      // 60s + 90s + 30s = 3m 0s -- Verification/Compliance have no
      // durationMs recorded, so they contribute nothing.
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 3m 0s');
    });

    it('does not count an in-progress phase with no liveSince anchor -- nothing to tick from, so it contributes 0 rather than guessing', () => {
      const phases: Phase[] = [
        phase({ id: 'audit', label: 'Audit', status: 'done', durationMs: 60_000 }),
        phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'in-progress' }), // no liveSince
        phase({ id: 'remediation', label: 'Remediation', status: 'not-started' }),
        phase({ id: 'verification', label: 'Verification', status: 'not-started' }),
        phase({ id: 'compliance', label: 'Compliance', status: 'not-started' }),
      ];

      render(<PdfPhaseStepper phases={phases} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);

      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 1m 0s');
    });

    it('ticks live while the in-progress phase has a liveSince anchor', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'));
      const running: Phase[] = [
        phase({ id: 'audit', label: 'Audit', status: 'done' }),
        phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'done' }),
        phase({ id: 'remediation', label: 'Remediation', status: 'in-progress', liveSince: '2026-10-01T12:00:00.000Z' }),
        phase({ id: 'verification', label: 'Verification', status: 'not-started' }),
        phase({ id: 'compliance', label: 'Compliance', status: 'not-started' }),
      ];

      render(<PdfPhaseStepper phases={running} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 0s');

      act(() => {
        vi.advanceTimersByTime(90_000);
      });

      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 1m 30s');
    });

    it('regression (D-21): never counts an idle gap between phases toward the total -- phase 1 done (2 min), 30 idle minutes with nothing running, then phase 2 running for 1 min -> Total shows 3 min, not 33', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'));

      const afterPhase1: Phase[] = [
        phase({ id: 'audit', label: 'Audit', status: 'done', durationMs: 2 * 60_000 }),
        phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'not-started' }),
        phase({ id: 'remediation', label: 'Remediation', status: 'not-started' }),
        phase({ id: 'verification', label: 'Verification', status: 'not-started' }),
        phase({ id: 'compliance', label: 'Compliance', status: 'not-started' }),
      ];
      const { rerender } = render(<PdfPhaseStepper phases={afterPhase1} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 2m 0s');

      // 30 idle minutes pass with nothing in-progress.
      act(() => {
        vi.advanceTimersByTime(30 * 60_000);
      });
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 2m 0s');

      // Phase 2 (AI Analysis) starts running now, anchored to the current
      // (post-idle-gap) time.
      const phase2Running = afterPhase1.map(p => p.id === 'ai-analysis'
        ? { ...p, status: 'in-progress' as const, liveSince: new Date().toISOString() }
        : p
      );
      rerender(<PdfPhaseStepper phases={phase2Running} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      // 2m (phase 1) + 1m (phase 2 so far) = 3m -- the 30 idle minutes
      // in between never entered the sum.
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 3m 0s');
    });

    it('sums correctly regardless of how many phases are passed, and freezes a live phase at its own recorded duration once done -- the PDF Batch item view only passes 3 phases', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'));
      const threePhases: Phase[] = [
        phase({ id: 'audit', label: 'Audit', status: 'done', durationMs: 60_000 }),
        phase({ id: 'ai-analysis', label: 'AI Analysis', status: 'done', durationMs: 120_000 }),
        phase({ id: 'remediation', label: 'Remediation', status: 'in-progress', detail: 'Round 1', liveSince: '2026-10-01T12:00:00.000Z' }),
      ];

      const { rerender } = render(<PdfPhaseStepper phases={threePhases} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 3m 0s');

      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 3m 30s');

      // Remediation finishes, recorded at the same 30s it was live-ticking.
      const allDone = threePhases.map(p => p.id === 'remediation' ? { ...p, status: 'done' as const, liveSince: undefined, durationMs: 30_000 } : p);
      rerender(<PdfPhaseStepper phases={allDone} pipelineStartedAt="2026-10-01T12:00:00.000Z" />);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      // Still 3m 30s -- frozen at Remediation's own recorded duration, not
      // still ticking an extra minute past its completion.
      expect(screen.getByTestId('pdf-phase-stepper-total')).toHaveTextContent('Total: 3m 30s');
    });
  });
});
