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
import { useFigures, useUpdateFigureAlt, useUpdateFigureShortAlt } from '@/hooks/useFigureAltReview';
import { FigureCropPreview } from './FigureCropPreview';
import {
  FIGURE_ALT_MAX_LENGTH,
  FIGURE_LONG_DESCRIPTION_MAX_LENGTH,
  type FigureAltReviewItem,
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
  return item.flags.missing || item.flags.generic || item.flags.short || item.flags.onManualReviewList;
}

export function FiguresReviewModal({ isOpen, onClose, jobId, pdfUrl, disabled, disabledMessage }: FiguresReviewModalProps) {
  const [filter, setFilter] = useState<'needs-attention' | 'all'>('needs-attention');
  const figuresQuery = useFigures(jobId, { enabled: isOpen });
  const updateFigureAlt = useUpdateFigureAlt(jobId);
  const updateFigureShortAlt = useUpdateFigureShortAlt(jobId);

  const figures = useMemo(() => figuresQuery.data ?? [], [figuresQuery.data]);
  const attentionCount = useMemo(() => figures.filter(needsAttention).length, [figures]);
  const visibleFigures = filter === 'needs-attention' ? figures.filter(needsAttention) : figures;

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

          {!figuresQuery.isLoading && !figuresQuery.isError && visibleFigures.length === 0 && (
            <p className="text-sm text-gray-400 text-center py-8">
              {filter === 'needs-attention' ? 'No figures need attention.' : 'No figures found in this document.'}
            </p>
          )}

          {visibleFigures.map((figure) => (
            <FigureEditRow
              // Remounts with fresh drafts once a save's refetch changes what is stored.
              key={`${figure.ref}:${figure.pdfAlt}:${figure.shortAlt}:${figure.longDescription}`}
              figure={figure}
              pdfUrl={pdfUrl}
              disabled={disabled}
              onSave={async (payload) => {
                try {
                  await updateFigureAlt.mutateAsync({ ref: figure.ref, payload });
                  toast.success('Alt text saved');
                } catch (err) {
                  toast.error(getErrorMessage(err));
                  throw err;
                }
              }}
              onSaveShortAlt={async (shortAlt) => {
                await updateFigureShortAlt.mutateAsync({ ref: figure.ref, payload: { shortAlt } });
                toast.success('Short alt saved');
              }}
            />
          ))}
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
}: {
  figure: FigureAltReviewItem;
  pdfUrl: string;
  disabled: boolean;
  onSave: (payload: { alt: string; longDescription?: string }) => Promise<void>;
  /** Stores the short alt in Ninja only (no PDF write). */
  onSaveShortAlt: (shortAlt: string) => Promise<void>;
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

  const altTrimmed = alt.trim();
  const longDescriptionTrimmed = longDescription.trim();
  const shortChanged = altTrimmed !== initialShort.trim();
  const longChanged = longDescriptionTrimmed !== initialLong.trim();
  // Only the short alt changed on a figure whose /Alt is its long
  // description: saved in Ninja only, the PDF is left as certified.
  const shortAltOnly = figure.altIsLongDescription && !longChanged;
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
    try {
      await onSave({ alt: altTrimmed, longDescription: longDescriptionTrimmed || undefined });
      setAnnouncement(`Alt text saved for the figure on page ${figure.pageNumber}.`);
    } catch (err) {
      // onSave already toasts the error -- this is the same message, read
      // aloud for anyone relying on a screen reader instead of (or as well
      // as) the toast.
      setAnnouncement(getErrorMessage(err));
    } finally {
      setSaving(false);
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

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-0.5" htmlFor={`alt-${figure.ref}`}>
            Short alt text
          </label>
          <textarea
            id={`alt-${figure.ref}`}
            value={alt}
            onChange={(e) => { setAlt(e.target.value); setShortAltError(null); }}
            rows={2}
            disabled={disabled || saving}
            aria-describedby={figure.altIsLongDescription ? noteId : undefined}
            className="w-full rounded-md border-gray-300 shadow-sm focus:border-primary-500 focus:ring-primary-500 text-sm disabled:bg-gray-50 disabled:text-gray-500"
          />
          <p className="mt-0.5 text-xs text-gray-400">{altTrimmed.length}/{FIGURE_ALT_MAX_LENGTH}</p>
          {figure.altIsLongDescription && (
            <p id={noteId} className="mt-0.5 text-xs text-gray-600">
              {figure.shortAlt ? '' : 'No short alt yet: the long description is used as the alt text. '}
              A short alt for this figure is stored in Ninja only: it doesn&apos;t change the PDF or its certification. The EPUB
              uses it as the image&apos;s alt text, with the long description under it.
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
              disabled={disabled || saving}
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
              disabled={disabled || saving || !shortChanged || !!validationError}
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
              disabled={disabled || saving || (!isDirty && !isUnsavedAiDraft) || !!validationError}
              className={cn(!isDirty && !isUnsavedAiDraft && 'opacity-50')}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : isUnsavedAiDraft ? 'Accept draft' : 'Save'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
