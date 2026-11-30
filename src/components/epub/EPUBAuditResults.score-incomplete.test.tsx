import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EPUBAuditResults } from './EPUBAuditResults';

function renderResults(scoreCompleteness?: { complete: boolean; reason?: string }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <EPUBAuditResults
          result={{
            jobId: 'job-1',
            fileName: 'synthetic.epub',
            fileType: 'epub',
            epubVersion: 'EPUB 3.0',
            isValid: true,
            accessibilityScore: 92,
            issuesSummary: { total: 0, critical: 0, serious: 0, moderate: 0, minor: 0 },
            issues: [],
            scoreCompleteness,
          }}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EPUBAuditResults: incomplete score', () => {
  it('shows "Score incomplete: Ace not run (reason)" under the accessibility score', () => {
    renderResults({ complete: false, reason: 'Ace not run (timeout)' });
    expect(screen.getByText('Accessibility Score')).toBeInTheDocument();
    expect(screen.getByTestId('score-incomplete')).toHaveTextContent('Score incomplete: Ace not run (timeout)');
  });

  it('shows no note for a complete score', () => {
    renderResults({ complete: true });
    expect(screen.queryByTestId('score-incomplete')).not.toBeInTheDocument();
  });
});
