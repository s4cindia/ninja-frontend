/**
 * Figure Alt-Text Review
 *
 * Once Auto Mode applies alt text to a Figure and a re-audit confirms the
 * fix held, its AiAnalysis suggestion row is pruned -- a certification
 * reviewer otherwise has no way to see, let alone correct, an already-
 * applied alt text. Opened from PdfAuditResultsPage's "Figures" toolbar
 * button, next to "Review structure tags" / "QC Notes".
 *
 * Short alt and long description (EPUB-from-PDF Phase 2, PR J): with a long
 * description, the PDF's /Alt holds the long text and the short alt lives in
 * Ninja only, so the two are separate fields here. For a figure whose /Alt
 * is its long description, changing only the short alt is saved in Ninja
 * (PUT .../short-alt) without touching the PDF or its certification.
 *
 * Alt-text reviews (D7): when analysis holds an alt-text item for a person,
 * the figure's review stays open (ALT-TEXT-REVIEW-PENDING in the audit)
 * until someone keeps the PDF's alt, applies the held draft, or edits and
 * applies their own. Reviews whose figure is gone from the PDF are listed
 * separately and can only be dismissed.
 */
import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/utils/cn';
import { getErrorMessage, isAutoModeLockHeldError, AUTO_MODE_LOCK_MESSAGE } from '@/services/api';
import { apiErrorOf } from '@/services/epub-from-pdf.service';
import {
  useDecideFigureReview,
  useFigures,
  useUpdateFigureAlt,
  useUpdateFigureShortAlt,
} from '@/hooks/useFigureAltReview';
import { formatRelativeTime } from '@/utils/jobHelpers';
import { FigureCropPreview } from './FigureCropPreview';
import {
  FIGURE_ALT_MAX_LENGTH,
  FIGURE_LONG_DESCRIPTION_MAX_LENGTH,
  reviewCauseLabel,
  type FigureAltReviewItem,
  type FigureReviewDecision,
  type OrphanedFigureReview,
} from '@/types/figureAltReview.types';

interface FiguresReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId: string;
  pdfUrl: string;
  /** While Auto Mode or any remediation cycle is running -- editing here
   * would race the exact same /Alt writes Auto Mode or a re-audit is also
   * touching. */
  disabled: boolean;
  disabledMessage?: string;
}

function needsAttention(item: FigureAltReviewItem): boolean {
  return item.flags.missing || item.flags.generic || item.flags.short || item.flags.onManualReviewList || !!item.flags.reviewPending;
}

function isReviewPending(item: FigureAltReviewItem): boolean {
  return !!item.flags.reviewPending;
}

/** Shown after any review decision: the audit issue isn't re-run here. */
export const REVIEW_DECISION_SAVED_MESSAGE = 'Decision saved; clears at the next audit';

/**
 * The message for a failed review decision: Auto Mode's own lock gets its
 * purpose-written copy (see isAutoModeLockHeldError); anything else
 * (REMEDIATION_CYCLE_IN_PROGRESS, REVIEW_FIGURE_PRESENT/GONE, 404) is shown
 * as the API sends it.
 */
function reviewErrorMessage(err: unknown): string {
  if (isAutoModeLockHeldError(err)) return AUTO_MODE_LOCK_MESSAGE;
  return apiErrorOf(err)?.message || getErrorMessage(err) || 'The decision could not be saved.';
}

const DECISION_LABELS: Record<FigureReviewDecision, string> = {
  kept: 'Kept the current alt',
  applied: 'Applied the draft',
  edited: 'Edited and applied',
  dismissed: 'Dismissed',
};

export function FiguresReviewModal({ isOpen, onClose, jobId, pdfUrl, disabled, disabledMessage }: FiguresReviewModalProps) {
  const [filter, setFilter] = useState<'needs-attention' | 'review' | 'all'>('needs-attention');
  const figuresQuery = useFigures(jobId, { enabled: isOpen });
  const updateFigureAlt = useUpdateFigureAlt(jobId);
  const updateFigureShortAlt = useUpdateFigureShortAlt(jobId);
  const decideFigureReview = useDecideFigureReview(jobId);

  const figures = useMemo(() => figuresQuery.data?.figures ?? [], [figuresQuery.data]);
  const orphanedReviews = useMemo(() => figuresQuery.data?.orphanedReviews ?? [], [figuresQuery.data]);
  const attentionCount = useMemo(() => figures.filter(needsAttention).length, [figures]);
  const pendingFigures = useMemo(
    () => figures.filter(isReviewPending).sort((a, b) => a.pageNumber - b.pageNumber),
    [figures]
  );
  const reviewCount = pendingFigures.length + orphanedReviews.length;
  const visibleFigures =
    filter === 'needs-attention' ? figures.filter(needsAttention) : filter === 'review' ? pendingFigures : figures;

  // Throws after toasting, so the row can read the same message aloud.
  const decide = async (imageId: string, decision: 'kept' | 'dismissed') => {
    try {
      await decideFigureReview.mutateAsync({ imageId, payload: { decision } });
      toast.success(REVIEW_DECISION_SAVED_MESSAGE);
    } catch (err) {
      toast.error(reviewErrorMessage(err));
      throw err;
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Figure Alt-Text Review</DialogTitle>
          <DialogDescription>
            {figures.length > 0
              ? `${figures.length} figure${figures.length === 1 ? '' : 's'} in this document -- ${attentionCount} need${attentionCount === 1 ? 's' : ''} attention`
              : 'Every Figure in this document’s current output, including ones Auto Mode already fixed.'}
          </DialogDescription>
        </DialogHeader>

        {disabled && (
          <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            {disabledMessage ?? 'Editing is paused while a remediation cycle is in progress.'}
          </div>
        )}

        <div className="flex items-center gap-2 pb-2">
          <Button
            variant={filter === 'needs-attention' ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setFilter('needs-attention')}
          >
            Needs attention ({attentionCount})
          </Button>
          <Button
            variant={filter === 'review' ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setFilter('review')}
          >
            Waiting for review ({reviewCount})
          </Button>
          <Button
            variant={filter === 'all' ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setFilter('all')}
          >
            All ({figures.length})
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 space-y-3">
          {figuresQuery.isLoading && (
            <div className="flex items-center justify-center py-16 text-gray-400">
              <Loader2 className="h-6 w-6 animate-spin mr-2" />
              Loading…
            </div>
          )}

          {figuresQuery.isError && (
            <div className="flex items-center gap-2 py-8 justify-center text-red-600 text-sm">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              {getErrorMessage(figuresQuery.error)}
            </div>
          )}

          {!figuresQuery.isLoading && !figuresQuery.isError && visibleFigures.length === 0 &&
            !(filter === 'review' && orphanedReviews.length > 0) && (
            <p className="text-sm text-gray-400 text-center py-8">
              {filter === 'needs-attention'
                ? 'No figures need attention.'
                : filter === 'review'
                  ? 'No figures are waiting for review.'
                  : 'No figures found in this document.'}
            </p>
          )}

          {visibleFigures.map((figure) => (
            <FigureEditRow
              // Remounts with fresh drafts once a save's refetch changes what is stored.
              key={`${figure.ref}:${figure.pdfAlt}:${figure.shortAlt}:${figure.longDescription}:${figure.review?.decision ?? ''}`}
              figure={figure}
              pdfUrl={pdfUrl}
              disabled={disabled}
              onSave={async (payload) => {
                try {
                  await updateFigureAlt.mutateAsync({ ref: figure.ref, payload });
                  // The save decides an open review too ('applied'/'edited', server-side).
                  toast.success(figure.review?.pending ? REVIEW_DECISION_SAVED_MESSAGE : 'Alt text saved');
                } catch (err) {
                  toast.error(figure.review?.pending ? reviewErrorMessage(err) : getErrorMessage(err));
                  throw err;
                }
              }}
              onKeep={(imageId) => decide(imageId, 'kept')}
              onSaveShortAlt={async (shortAlt) => {
                await updateFigureShortAlt.mutateAsync({ ref: figure.ref, payload: { shortAlt } });
                toast.success('Short alt saved');
              }}
            />
          ))}

          {filter === 'review' && orphanedReviews.length > 0 && (
            <section aria-labelledby="orphaned-reviews-heading" className="pt-2 space-y-2">
              <h3 id="orphaned-reviews-heading" className="text-sm font-semibold text-gray-700">
                Reviews for figures no longer in the PDF ({orphanedReviews.length})
              </h3>
              <p className="text-xs text-gray-500">
                These figures were re-tagged, merged or removed after their review opened. Dismiss a review to close it.
              </p>
              {orphanedReviews.map((review) => (
                <OrphanedReviewRow
                  key={review.imageId}
                  review={review}
                  disabled={disabled}
                  onDismiss={() => decide(review.imageId, 'dismissed')}
                />
              ))}
            </section>
          )}
        </div>

        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const FLAG_LABELS: { key: keyof FigureAltReviewItem['flags']; label: string; variant: 'error' | 'warning' | 'info' }[] = [
  { key: 'missing', label: 'Missing alt text', variant: 'error' },
  { key: 'generic', label: 'Generic alt text', variant: 'warning' },
  { key: 'short', label: 'Very short', variant: 'warning' },
  { key: 'onManualReviewList', label: 'Flagged for manual review', variant: 'info' },
  { key: 'reviewPending', label: 'Waiting for review', variant: 'warning' },
];

const LONG_DESCRIPTION_SOURCE: Record<'edit' | 'ai', string> = {
  edit: 'Saved in this panel.',
  ai: 'Drafted by AI.',
};

function FigureEditRow({
  figure,
  pdfUrl,
  disabled,
  onSave,
  onSaveShortAlt,
  onKeep,
}: {
  figure: FigureAltReviewItem;
  pdfUrl: string;
  disabled: boolean;
  onSave: (payload: { alt: string; longDescription?: string }) => Promise<void>;
  /** Stores the short alt in Ninja only (no PDF write). */
  onSaveShortAlt: (shortAlt: string) => Promise<void>;
  /** Closes the figure's open review as 'kept' (database only). */
  onKeep: (imageId: string) => Promise<void>;
}) {
  // With /Alt holding the long description, the short alt is only what is
  // stored for it -- never the long text (that was the reload bug).
  const initialShort = figure.altIsLongDescription ? figure.shortAlt ?? '' : figure.alt ?? '';
  const initialLong = figure.longDescription ?? '';
  const [alt, setAlt] = useState(initialShort);
  const [longDescription, setLongDescription] = useState(initialLong);
  const [showLongDescription, setShowLongDescription] = useState(figure.hasLongDescription);
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [shortAltError, setShortAltError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<'keep' | 'apply' | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const review = figure.review ?? null;
  const reviewPending = !!review?.pending;
  const draft = figure.draftShortAlt?.trim() ?? '';
  const draftLongDescription = figure.longDescription?.trim() ?? '';
  // Apply draft writes exactly the held texts, so they must fit the limits
  // the alt editor enforces; an over-limit draft is edited, then applied.
  const draftProblem = !draft
    ? 'No draft is stored for this figure: keep the current alt, or edit and apply your own.'
    : draft.length > FIGURE_ALT_MAX_LENGTH
      ? `The draft is over ${FIGURE_ALT_MAX_LENGTH} characters: edit it below, then apply.`
      : draftLongDescription.length > FIGURE_LONG_DESCRIPTION_MAX_LENGTH
        ? `The long description is over ${FIGURE_LONG_DESCRIPTION_MAX_LENGTH} characters: edit it below, then apply.`
        : null;
  const busy = saving || deciding !== null;

  const altTrimmed = alt.trim();
  const longDescriptionTrimmed = longDescription.trim();
  const shortChanged = altTrimmed !== initialShort.trim();
  const longChanged = longDescriptionTrimmed !== initialLong.trim();
  // Only the short alt changed on a figure whose /Alt is its long
  // description: saved in Ninja only, the PDF is left as certified. Not
  // while a review is open: that save wouldn't decide it, so Edit and apply
  // goes through the alt endpoint, which does.
  const shortAltOnly = figure.altIsLongDescription && !longChanged && !reviewPending;
  const validationError =
    altTrimmed.length === 0
      ? figure.altIsLongDescription ? 'Short alt text is required.' : 'Alt text is required.'
      : altTrimmed.length > FIGURE_ALT_MAX_LENGTH
        ? `Alt text must be ${FIGURE_ALT_MAX_LENGTH} characters or fewer.`
        : longDescriptionTrimmed.length > FIGURE_LONG_DESCRIPTION_MAX_LENGTH
          ? `Long description must be ${FIGURE_LONG_DESCRIPTION_MAX_LENGTH} characters or fewer.`
          : shortAltOnly && altTrimmed === longDescriptionTrimmed
            ? 'The short alt must be shorter than the long description, not the same text.'
            : null;

  const isDirty = shortChanged || longChanged;
  // An AI-drafted long description that hasn't been written to /Alt yet --
  // the textarea is seeded straight from it, so isDirty is false even
  // though saving would still change the PDF.
  const isUnsavedAiDraft =
    !isDirty && figure.hasLongDescription && figure.longDescriptionSource === 'ai' && !figure.altIsLongDescription;
  const noteId = `short-alt-note-${figure.ref}`;

  const handleSave = async () => {
    if (validationError || disabled) return;
    setSaving(true);
    if (reviewPending) setReviewError(null);
    try {
      await onSave({ alt: altTrimmed, longDescription: longDescriptionTrimmed || undefined });
      setAnnouncement(`Alt text saved for the figure on page ${figure.pageNumber}.`);
    } catch (err) {
      // onSave already toasts the error -- this is the same message, read
      // aloud for anyone relying on a screen reader instead of (or as well
      // as) the toast. While a review is open it is also shown in the
      // review panel, worded as reviewErrorMessage words it (Apply draft
      // does the same).
      if (reviewPending) {
        const message = reviewErrorMessage(err);
        setReviewError(message);
        setAnnouncement(message);
      } else {
        setAnnouncement(getErrorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleKeep = async () => {
    if (!review || disabled) return;
    setDeciding('keep');
    setReviewError(null);
    try {
      await onKeep(review.imageId);
      setAnnouncement(`Kept the current alt for the figure on page ${figure.pageNumber}. ${REVIEW_DECISION_SAVED_MESSAGE}.`);
    } catch (err) {
      const message = reviewErrorMessage(err);
      setReviewError(message);
      setAnnouncement(message);
    } finally {
      setDeciding(null);
    }
  };

  const handleApplyDraft = async () => {
    if (!reviewPending || draftProblem || disabled) return;
    setDeciding('apply');
    setReviewError(null);
    try {
      // The backend records 'applied' when these are the held texts.
      await onSave({ alt: draft, longDescription: draftLongDescription || undefined });
      setAnnouncement(`Applied the draft for the figure on page ${figure.pageNumber}. ${REVIEW_DECISION_SAVED_MESSAGE}.`);
    } catch (err) {
      const message = reviewErrorMessage(err);
      setReviewError(message);
      setAnnouncement(message);
    } finally {
      setDeciding(null);
    }
  };

  // Copies the held draft (and its long description) into the editor, to
  // change before Edit and apply. "In the PDF now" still shows the PDF's alt.
  const handleEditDraft = () => {
    if (!draft) return;
    setAlt(draft);
    setShortAltError(null);
    if (draftLongDescription) {
      setLongDescription(draftLongDescription);
      setShowLongDescription(true);
    }
  };

  const handleSaveShortAlt = async () => {
    if (validationError || disabled) return;
    setSaving(true);
    setShortAltError(null);
    try {
      await onSaveShortAlt(altTrimmed);
      setAnnouncement(`Short alt saved for the figure on page ${figure.pageNumber}. The PDF and its certification are unchanged.`);
    } catch (err) {
      // Shown as the API sends it (e.g. 409 ALT_NOT_LONG_DESCRIPTION), except
      // Auto Mode's own lock, which gets a purpose-written message instead of
      // assertNotLocked's "the loop cannot start yet" wording (written for a
      // different caller -- see isAutoModeLockHeldError, api.ts).
      const message = isAutoModeLockHeldError(err)
        ? AUTO_MODE_LOCK_MESSAGE
        : apiErrorOf(err)?.message || getErrorMessage(err) || 'The short alt could not be saved.';
      setShortAltError(message);
      setAnnouncement(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border border-gray-200 rounded-md p-3 flex gap-3">
      <FigureCropPreview pdfUrl={pdfUrl} pageNumber={figure.pageNumber} bbox={figure.bbox} />

      <div className="flex-1 min-w-0 space-y-2">
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="font-semibold text-gray-700">Page {figure.pageNumber}</span>
          {figure.caption && <span className="text-gray-500 truncate max-w-xs">{figure.caption}</span>}
          {FLAG_LABELS.filter(({ key }) => figure.flags[key]).map(({ key, label, variant }) => (
            <Badge key={key} variant={variant} size="sm">{label}</Badge>
          ))}
          {figure.altIsLongDescription && !figure.shortAlt && (
            <Badge variant="info" size="sm">No short alt</Badge>
          )}
        </div>

        {review && (
          <div
            className={cn(
              'rounded-md border p-2 space-y-2 text-xs',
              reviewPending ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'
            )}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-gray-700">{reviewPending ? 'Alt-text review' : 'Review decided'}</span>
              <Badge variant={reviewPending ? 'warning' : 'default'} size="sm">{reviewCauseLabel(review.cause)}</Badge>
              {review.openedAt && <span className="text-gray-500">Opened {formatRelativeTime(review.openedAt)}</span>}
            </div>
            {review.cause === 'LOW_CONFIDENCE' && figure.confidenceReason && (
              <p className="text-gray-700">Low confidence: {figure.confidenceReason}</p>
            )}

            {reviewPending ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="font-medium text-gray-600">In the PDF now</p>
                    <p className="text-gray-800 break-words">
                      {figure.pdfAlt === null ? 'No alt text' : figure.pdfAlt.trim() === '' ? 'Marked decorative (empty alt)' : figure.pdfAlt}
                    </p>
                  </div>
                  <div>
                    <p className="font-medium text-gray-600">Held draft</p>
                    <p className="text-gray-800 break-words">{draft || 'No draft stored'}</p>
                  </div>
                </div>
                {draftLongDescription && (
                  <div>
                    <p className="font-medium text-gray-600">Long description</p>
                    <p className="text-gray-800 whitespace-pre-wrap break-words">{draftLongDescription}</p>
                  </div>
                )}
                {draftProblem && <p className="text-gray-600">{draftProblem}</p>}
                {reviewError && <p role="alert" className="text-red-600">{reviewError}</p>}
                <div className="flex items-center gap-2 flex-wrap">
                  <Button variant="outline" size="sm" onClick={handleKeep} disabled={disabled || busy}>
                    {deciding === 'keep' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Keeping the current alt" /> : 'Keep current alt'}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={handleApplyDraft} disabled={disabled || busy || !!draftProblem}>
                    {deciding === 'apply' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Applying the draft" /> : 'Apply draft'}
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleEditDraft} disabled={disabled || busy || !draft}>
                    Edit draft
                  </Button>
                  <span className="text-gray-500">Or change the text below and select Edit and apply.</span>
                </div>
              </>
            ) : (
              <p className="text-gray-700">
                {review.decision ? DECISION_LABELS[review.decision] ?? 'Decided' : 'Decided'}
                {review.decidedBy ? ` by ${review.decidedBy}` : ''}
                {review.decidedAt ? ` on ${new Date(review.decidedAt).toLocaleDateString()}` : ''}
              </p>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-0.5" htmlFor={`alt-${figure.ref}`}>
            Short alt text
          </label>
          <textarea
            id={`alt-${figure.ref}`}
            value={alt}
            onChange={(e) => { setAlt(e.target.value); setShortAltError(null); }}
            rows={2}
            disabled={disabled || busy}
            aria-describedby={figure.altIsLongDescription ? noteId : undefined}
            className="w-full rounded-md border-gray-300 shadow-sm focus:border-primary-500 focus:ring-primary-500 text-sm disabled:bg-gray-50 disabled:text-gray-500"
          />
          <p className="mt-0.5 text-xs text-gray-400">{altTrimmed.length}/{FIGURE_ALT_MAX_LENGTH}</p>
          {figure.altIsLongDescription && (
            <p id={noteId} className="mt-0.5 text-xs text-gray-600">
              {figure.shortAlt ? '' : 'No short alt yet: the long description is used as the alt text. '}
              {reviewPending ? (
                <>
                  While this figure&apos;s review is open, Edit and apply saves the short alt through the PDF alt editor: it
                  writes the PDF, so the file changes and a certification of the earlier file no longer matches it. The EPUB
                  uses the short alt as the image&apos;s alt text, with the long description under it.
                </>
              ) : (
                <>
                  A short alt for this figure is stored in Ninja only: it doesn&apos;t change the PDF or its certification. The
                  EPUB uses it as the image&apos;s alt text, with the long description under it.
                </>
              )}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowLongDescription((v) => !v)}
          aria-expanded={showLongDescription}
          className="flex items-center gap-1 text-xs text-primary-600 hover:text-primary-700"
        >
          {showLongDescription ? <ChevronUp className="h-3 w-3" aria-hidden="true" /> : <ChevronDown className="h-3 w-3" aria-hidden="true" />}
          {figure.hasLongDescription || longDescriptionTrimmed ? 'Long description' : 'Add a long description'}
        </button>

        {showLongDescription && (
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-0.5" htmlFor={`long-description-${figure.ref}`}>
              Long description
            </label>
            <textarea
              id={`long-description-${figure.ref}`}
              value={longDescription}
              onChange={(e) => setLongDescription(e.target.value)}
              rows={3}
              disabled={disabled || busy}
              aria-describedby={figure.hasLongDescription ? `long-description-source-${figure.ref}` : undefined}
              placeholder="A longer, more detailed description -- written to the PDF as the figure's alt text, with the short alt above kept for the EPUB."
              className="w-full rounded-md border-gray-300 shadow-sm focus:border-primary-500 focus:ring-primary-500 text-sm disabled:bg-gray-50 disabled:text-gray-500"
            />
            <p className="mt-0.5 text-xs text-gray-400">{longDescriptionTrimmed.length}/{FIGURE_LONG_DESCRIPTION_MAX_LENGTH}</p>
            {figure.hasLongDescription && (
              <p id={`long-description-source-${figure.ref}`} className="mt-0.5 text-xs text-gray-600">
                {figure.longDescriptionSource ? `${LONG_DESCRIPTION_SOURCE[figure.longDescriptionSource]} ` : ''}
                {figure.altIsLongDescription
                  ? "The PDF's alt text (/Alt) is this long description."
                  : "The PDF's alt text (/Alt) is not this long description; saving writes it there."}
              </p>
            )}
          </div>
        )}

        {validationError && isDirty && (
          <p className="text-xs text-red-600">{validationError}</p>
        )}
        {shortAltError && <p role="alert" className="text-xs text-red-600">{shortAltError}</p>}

        <div role="status" aria-live="polite" className="sr-only">{announcement}</div>

        <div className="flex items-center justify-between">
          <p className="text-xs text-gray-400">
            {figure.lastEditedBy
              ? `Last edited by ${figure.lastEditedBy}${figure.lastEditedAt ? ` on ${new Date(figure.lastEditedAt).toLocaleDateString()}` : ''}`
              : 'No manual edits yet'}
          </p>
          {shortAltOnly ? (
            <Button
              variant="primary"
              size="sm"
              onClick={handleSaveShortAlt}
              disabled={disabled || busy || !shortChanged || !!validationError}
              aria-describedby={noteId}
              className={cn(!shortChanged && 'opacity-50')}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : figure.shortAlt ? 'Save short alt' : 'Add short alt'}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={disabled || busy || (!isDirty && !isUnsavedAiDraft) || !!validationError}
              className={cn(!isDirty && !isUnsavedAiDraft && 'opacity-50')}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : reviewPending ? 'Edit and apply' : isUnsavedAiDraft ? 'Accept draft' : 'Save'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** An open review whose figure is gone from the PDF: no thumbnail, Dismiss only. */
function OrphanedReviewRow({
  review,
  disabled,
  onDismiss,
}: {
  review: OrphanedFigureReview;
  disabled: boolean;
  onDismiss: () => Promise<void>;
}) {
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const where = review.pageNumber !== null ? `Page ${review.pageNumber}` : 'Page unknown';

  const handleDismiss = async () => {
    if (disabled) return;
    setDismissing(true);
    setError(null);
    try {
      await onDismiss();
      setAnnouncement(`Dismissed the review for the figure on ${where.toLowerCase()}. ${REVIEW_DECISION_SAVED_MESSAGE}.`);
    } catch (err) {
      const message = reviewErrorMessage(err);
      setError(message);
      setAnnouncement(message);
    } finally {
      setDismissing(false);
    }
  };

  return (
    <div className="border border-gray-200 rounded-md p-3 flex items-center justify-between gap-3 text-xs">
      <div className="space-y-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-gray-700">{where}</span>
          <Badge variant="warning" size="sm">{reviewCauseLabel(review.cause)}</Badge>
          {review.openedAt && <span className="text-gray-500">Opened {formatRelativeTime(review.openedAt)}</span>}
        </div>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <div role="status" aria-live="polite" className="sr-only">{announcement}</div>
      </div>
      <Button variant="outline" size="sm" onClick={handleDismiss} disabled={disabled || dismissing}>
        {dismissing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Dismiss'}
      </Button>
    </div>
  );
}
