import { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { cn } from '@/utils/cn';

/** Exact backend casing (pdf-ai-analysis.controller.ts's reviewSchema) -- 'resolved' means fixed manually outside this tool, 'acknowledged' means reviewed and accepted as-is. */
export type ReviewDecision = 'resolved' | 'acknowledged';

const DECISION_OPTIONS: Array<{ value: ReviewDecision; label: string; helperText: string }> = [
  { value: 'resolved', label: 'Resolved', helperText: 'Fixed manually, outside this tool (e.g. in Acrobat Pro).' },
  { value: 'acknowledged', label: 'Acknowledged', helperText: 'Reviewed and accepted as-is; no further action planned.' },
];

interface MarkReviewedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (decision: ReviewDecision, reason: string) => void;
  submitting: boolean;
}

export function MarkReviewedDialog({ open, onOpenChange, onSubmit, submitting }: MarkReviewedDialogProps) {
  // No default decision -- staging feedback: defaulting to "Resolved" let an
  // operator save a decision they never actually chose. Starts unset so Save
  // stays disabled until the operator makes an explicit choice.
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const reasonId = useId();
  const reasonErrorId = useId();
  const legendId = useId();
  const titleId = useId();

  // A dialog instance is reused across opens (one per card) -- reset so a
  // previous attempt's input/error never leaks into the next one.
  useEffect(() => {
    if (open) {
      setDecision(null);
      setReason('');
      setReasonTouched(false);
    }
  }, [open]);

  const reasonError = reasonTouched && reason.trim().length === 0 ? 'Reason is required.' : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length === 0) {
      setReasonTouched(true);
      return;
    }
    if (!decision) return;
    onSubmit(decision, trimmed);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} ariaLabelledBy={titleId}>
      <DialogContent className="max-w-md p-4">
        <form onSubmit={handleSubmit}>
          <h2 id={titleId} className="text-base font-semibold text-gray-900 mb-1">Mark reviewed</h2>
          <p className="text-sm text-gray-500 mb-3">Record a human review decision for this issue.</p>

          <div role="radiogroup" aria-labelledby={legendId} className="mb-3 space-y-2">
            <span id={legendId} className="block text-sm font-medium text-gray-700 mb-1">
              Decision
            </span>
            {DECISION_OPTIONS.map((option) => (
              <label key={option.value} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="mark-reviewed-decision"
                  value={option.value}
                  checked={decision === option.value}
                  onChange={() => setDecision(option.value)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-sm text-gray-900">{option.label}</span>
                  <span className="block text-xs text-gray-500">{option.helperText}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="mb-4">
            <label htmlFor={reasonId} className="block text-sm font-medium text-gray-700 mb-1">
              Reason <span aria-hidden="true">*</span>
            </label>
            <textarea
              id={reasonId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => setReasonTouched(true)}
              rows={3}
              maxLength={1000}
              aria-required="true"
              aria-invalid={!!reasonError}
              aria-describedby={reasonError ? reasonErrorId : undefined}
              className={cn(
                'w-full text-sm border rounded p-2 resize-y focus:outline-none focus:ring-1',
                reasonError ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-primary-400'
              )}
            />
            {reasonError && (
              <p id={reasonErrorId} className="mt-1 text-xs text-red-600">
                {reasonError}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="px-3 py-1.5 text-sm bg-white text-gray-600 border border-gray-300 rounded hover:bg-gray-50"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 text-sm bg-primary-600 text-white rounded hover:bg-primary-700 disabled:opacity-50"
              disabled={submitting || !decision || reason.trim().length === 0}
            >
              {submitting ? (
                <>
                  <Loader2 size={12} className="inline animate-spin mr-1" />
                  Saving…
                </>
              ) : (
                'Save review'
              )}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
