import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScoreIncompleteNote } from './ScoreIncompleteNote';

describe('ScoreIncompleteNote', () => {
  it('says the score is incomplete and why', () => {
    render(<ScoreIncompleteNote completeness={{ complete: false, reason: 'Ace not run (timeout)' }} />);
    expect(screen.getByTestId('score-incomplete')).toHaveTextContent('Score incomplete: Ace not run (timeout)');
  });

  it('renders nothing for a complete score, or when nothing is known', () => {
    const { container, rerender } = render(<ScoreIncompleteNote completeness={{ complete: true }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ScoreIncompleteNote completeness={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
