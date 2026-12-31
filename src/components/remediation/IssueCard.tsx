import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Zap, CheckCircle, AlertTriangle, FileText, ExternalLink, ChevronDown, ChevronUp, HelpCircle, Wrench, User, Sparkles, Info, Loader2, ShieldAlert, Copy, Check, MinusCircle } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from '@/utils/cn';
import { Tooltip } from '../ui/Tooltip';
import { SourceBadge } from '../audit';
import { MarkReviewedDialog, type ReviewDecision } from './MarkReviewedDialog';
import { api, getErrorMessage, getRemediationCycleLockDetails, isAutoModeLockHeldError, remediationCycleSourceMessage, AUTO_MODE_LOCK_MESSAGE, type RemediationCycleSource } from '@/services/api';
import type { PdfAuditIssue } from '@/types/pdf.types';

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** Only these statuses get the Approve/Apply/Dismiss actions -- checked at
 * runtime, since the API can return a status this build doesn't know. */
function isActionableStatus(status: string): boolean {
  return status === 'pending' || status === 'approved';
}

export interface AiAnalysis {
  id: string;
  jobId: string;
  issueId: string;
  /** Stable identity of the finding this row was generated for (buildIssueFingerprint, backend). issue.id churns across re-audits; only shown when it matches the current issue's own fingerprint -- see QC brief Theme A (internal 2026-11-23 QC brief). Null on rows created before this column existed. */
  issueFingerprint?: string | null;
  suggestionType: string;
  value: string | null;
  /** Long-form alt text, only ever set on a requiresManualReview alt-text suggestion the fallback Alt-Text Generator drafted -- a copy-into-Acrobat-Pro aid, never auto-applied. */
  extendedAlt?: string | null;
  guidance: string | null;
  confidence: number;
  rationale: string;
  model: string;
  applyMode: 'apply-to-pdf' | 'guidance-only' | 'auto-resolve';
  /**
   * 'not-applicable' is terminal: nothing to apply (e.g. the image is already
   * inside tagged content -- backend NOT_APPLICABLE_STATUS), with the reason
   * in `lastErrorReason`. A status the backend adds later that this build
   * doesn't know is rendered neutrally, never as pending (see
   * isActionableStatus).
   */
  status: 'pending' | 'approved' | 'rejected' | 'applied' | 'failed' | 'not-applicable';
  /** Set once status reaches 'failed' (recordApplyFailure, ai-analysis.service.ts) -- the same reason text shown transiently in the Apply All results modal, given a durable home here so it can still be read after that modal closes. */
  lastErrorReason?: string | null;
  requiresManualReview?: boolean;
  /** Who approved this suggestion — 'auto-mode' for Comparison Study auto-mode's own auto-approval, null/undefined for anything not yet approved or approved before this field existed. */
  approvedBy?: 'operator' | 'auto-mode' | null;
  /**
   * True when this fix was applied but a later audit re-detected the
   * identical finding anyway -- the change may not have taken effect or
   * may not have been saved. `status` is reset to its default (not
   * 'applied') whenever this is true. See QC brief Theme B
   * (internal 2026-11-23 QC brief).
   */
  appliedButUnresolved?: boolean;
  /** Set the moment `status` transitions to 'applied'; null/undefined otherwise. */
  appliedAt?: string | null;
  /**
   * Set the moment a human completes review of a `requiresManualReview`
   * row -- rejecting it, "Approve & apply long description", or
   * "Keep short alt". NOT `status`: once the short-alt baseline
   * auto-applies, `status` is already 'applied', long before any human
   * has reviewed the long description. See QC brief Theme B3
   * (internal 2026-11-23 QC brief).
   */
  manualReviewCompletedAt?: string | null;
  /**
   * "Mark reviewed" (design approved 2026-12-22, PDF only): whether this row
   * may carry a human review decision -- guidance-only, or flagged
   * requiresManualReview, per the backend's own canReviewIssue guard. Always
   * read from here, never re-derived locally from applyMode/
   * requiresManualReview.
   */
  canReview?: boolean;
  reviewedAt?: string | null;
  /** User id who recorded the decision -- only reviewedByName is ever shown. */
  reviewedBy?: string | null;
  /** Resolved display name for reviewedBy, read at GET time (never stored). */
  reviewedByName?: string | null;
  reviewReason?: string | null;
  reviewDecision?: ReviewDecision | null;
  createdAt: string;
  updatedAt: string;
}

interface IssueExplanation {
  fixType: 'auto' | 'quickfix' | 'manual';
  reason: string;
  whatPlatformDid: string | null;
  whatUserMustDo: string | null;
  wcagGuidance: string;
  estimatedTime: string | null;
}

// EPUB/Generic Audit Issue
interface AuditIssue {
  id: string;
  code: string;
  message: string;
  severity: string;
  confidence?: number;
  fixType?: 'autofix' | 'quickfix' | 'manual';
  status: string;
  location?: string;
  filePath?: string;
  source?: string;
}

// Type guard to check if issue is a PDF issue
function isPdfIssue(issue: AuditIssue | PdfAuditIssue): issue is PdfAuditIssue {
  return 'matterhornCheckpoint' in issue || 'pageNumber' in issue || 'ruleId' in issue;
}

interface IssueCardProps {
  issue: AuditIssue | PdfAuditIssue;
  className?: string;
  onClick?: () => void;
  onPageClick?: (pageNumber: number) => void;
  showMatterhorn?: boolean;
  jobId?: string;
  pageLabels?: string[];
  aiSuggestion?: AiAnalysis;
  onAiSuggestionChange?: (updated: AiAnalysis) => void;
  issueNumber?: number;
  /** Comparison Study remediation-timer hooks — optional-chained since IssueCard is also used outside that flow. */
  recordApplied?: (count?: number) => void;
  recordSuggestionDecision?: (decision: 'accepted' | 'rejected') => void;
  /**
   * Server-reported remediation-cycle lock — gates the per-issue Apply
   * button only (approve/reject don't touch the PDF, so they stay usable
   * while a cycle from elsewhere is in progress).
   */
  remediationCycleInProgress?: boolean;
  remediationCycleSource?: RemediationCycleSource | null;
  /** Fires when the apply request errors, so the caller can re-poll the lock state. */
  onApplyError?: () => void;
  /** True while a Comparison Study trial is running Auto Mode — the backend loop owns approve/apply/dismiss decisions, so per-issue manual actions are disabled to avoid racing it. */
  disableManualActions?: boolean;
  /**
   * "Mark reviewed" (PDF only): whether the caller's backend data says this
   * issue may be marked reviewed. Computed by the caller from
   * aiSuggestion.canReview when a suggestion row exists, or from the
   * backend's manualOnlyIssueCodes list when it doesn't (no row to read
   * canReview off at all) -- never derived here from applyMode/
   * requiresManualReview.
   */
  canReview?: boolean;
}

/** Comparison Study Auto Mode auto-approved this suggestion — no operator reviewed it. */
function AutoApprovedBadge({ approvedBy }: { approvedBy: AiAnalysis['approvedBy'] }) {
  if (approvedBy !== 'auto-mode') return null;
  return (
    <span className="ml-1 px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-semibold">
      Auto-approved
    </span>
  );
}

/**
 * Short/long AI-drafted alt text shown on a manual-review decline -- never
 * editable and never auto-applied (the suggestion stays guidance-only), just
 * a draft the operator copies into Acrobat Pro.
 */
function CopyableAltTextBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard access can be denied/unavailable (older desktop apps, some
      // app webviews) -- the text is still visible and selectable, so this
      // is a degraded-but-usable failure, not worth surfacing an error for.
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-white border border-amber-200 rounded p-1.5">
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <span className="text-[10px] font-medium text-amber-700 uppercase tracking-wide">{label}</span>
        <button
          type="button"
          className="flex items-center gap-1 text-[10px] text-amber-700 hover:text-amber-900 flex-shrink-0"
          onClick={handleCopy}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="text-amber-900 leading-relaxed">{text}</p>
    </div>
  );
}

/** "Mark reviewed" reviewed-state display -- replaces whatever was the
 * action area for a reviewable card shape (the blue/amber AI box's content,
 * or the no-suggestion footer panel) once a human review decision is on
 * record. Shared across all card shapes so the reviewed appearance is
 * identical regardless of what the card looked like before review. */
function ReviewedBlock({
  decision,
  reason,
  reviewedByName,
  reviewedAt,
  onUndo,
  undoing,
  disabled,
  undoButtonRef,
}: {
  decision: ReviewDecision | null | undefined;
  reason: string | null | undefined;
  reviewedByName: string | null | undefined;
  reviewedAt: string | null | undefined;
  onUndo: () => void;
  undoing: boolean;
  disabled?: boolean;
  undoButtonRef?: React.Ref<HTMLButtonElement>;
}) {
  const decisionLabel = decision === 'resolved' ? 'Resolved' : decision === 'acknowledged' ? 'Acknowledged' : decision;
  return (
    <div className="flex items-start gap-2 p-2 bg-gray-50 rounded border border-gray-200 text-xs" onClick={(e) => e.stopPropagation()}>
      <CheckCircle size={13} className="text-gray-500 flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <span className="font-medium text-gray-800">{decisionLabel}</span>
        {reason && <p className="text-gray-700 mt-0.5 leading-relaxed">{reason}</p>}
        <p className="text-gray-400 mt-1">
          {reviewedByName ?? 'Unknown reviewer'}
          {reviewedAt ? ` · ${formatTimestamp(reviewedAt)}` : ''}
        </p>
      </div>
      <button
        ref={undoButtonRef}
        type="button"
        className="px-2 py-0.5 bg-white text-gray-600 border border-gray-300 rounded hover:bg-gray-50 transition-colors disabled:opacity-50 flex-shrink-0"
        onClick={onUndo}
        disabled={disabled || undoing}
      >
        {undoing ? <><Loader2 size={11} className="inline animate-spin" /> Undoing…</> : 'Undo review'}
      </button>
    </div>
  );
}

export function IssueCard({
  issue,
  className,
  onClick,
  onPageClick,
  showMatterhorn = false,
  jobId,
  pageLabels,
  aiSuggestion,
  onAiSuggestionChange,
  issueNumber,
  recordApplied,
  recordSuggestionDecision,
  remediationCycleInProgress = false,
  remediationCycleSource = null,
  onApplyError,
  disableManualActions = false,
  canReview = false,
}: IssueCardProps) {
  const isPdf = isPdfIssue(issue);
  const [explanationOpen, setExplanationOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const markReviewedTriggerRef = useRef<HTMLButtonElement>(null);
  const reviewedUndoButtonRef = useRef<HTMLButtonElement>(null);
  // Set by markReviewedMutation/unmarkReviewedMutation's own onSuccess right
  // before the state change that will show/hide the corresponding button;
  // consumed once by the effect below, so a review-state change driven by
  // someone ELSE's edit arriving through polling (not this card's own
  // mutation) never steals focus.
  const pendingReviewFocusRef = useRef<'trigger' | 'undo' | null>(null);
  const [failureExplanationOpen, setFailureExplanationOpen] = useState(false);
  const [editedValue, setEditedValue] = useState<string | null>(null);
  // QC brief Theme B3 (internal 2026-11-23 QC brief):
  // defaults to the AI-drafted extendedAlt so "accept the draft as-is" is
  // a single click; null once the operator starts editing (render prefers
  // this over aiSuggestion.extendedAlt, same convention as editedValue).
  const [editedLongDescription, setEditedLongDescription] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const updateStatusMutation = useMutation({
    mutationFn: async (status: 'approved' | 'rejected') => {
      if (!jobId || !aiSuggestion) throw new Error('Missing jobId or suggestion');
      const res = await api.patch<{ data: AiAnalysis }>(
        `/pdf/${jobId}/ai-analysis/${aiSuggestion.issueId}`,
        { status }
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      // Check the actual resulting status rather than assume it matches the
      // requested one — this mutation may be reused for other transitions later.
      if (updated.status === 'approved') recordSuggestionDecision?.('accepted');
      else if (updated.status === 'rejected') recordSuggestionDecision?.('rejected');
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
    },
    onError: (err: unknown) => {
      if (isAutoModeLockHeldError(err)) {
        toast.error(AUTO_MODE_LOCK_MESSAGE);
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to update status';
      toast.error(message);
    },
  });

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!jobId || !aiSuggestion) throw new Error('Missing jobId or suggestion');
      const body = editedValue !== null ? { value: editedValue } : undefined;
      const res = await api.post<{ data: AiAnalysis }>(
        `/pdf/${jobId}/ai-analysis/${aiSuggestion.issueId}/apply`,
        body
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      recordApplied?.();
      // Clear the local edit override so the textarea shows the server-normalized
      // value (render prefers editedValue over aiSuggestion.value).
      setEditedValue(null);
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      toast.success('Fix applied to PDF');
    },
    onError: (err: unknown) => {
      const lockDetails = getRemediationCycleLockDetails(err);
      if (lockDetails) {
        // Not fatal — a genuine click/poll race (should be rare, the button
        // is pre-disabled once the lock is known).
        toast('A remediation cycle is already in progress. This page will update automatically.');
      } else {
        toast.error(getErrorMessage(err));
      }
      // Covers Retry on an already-'failed' suggestion: the backend now
      // refreshes failedAttempts/lastErrorReason on a renewed failure too
      // (not just the first one), so re-fetch rather than leave this card
      // showing the PREVIOUS attempt's stale reason under "Why did this
      // fail?" after a retry that failed differently.
      if (jobId) queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      onApplyError?.();
    },
  });

  // QC brief Theme B3: "Approve & apply long description" -- reuses the
  // SAME /apply endpoint applyMutation above calls (it already supports an
  // operator-edited value override), with manualReviewCompleted: true so
  // the backend also marks the row's review complete in the same write.
  const applyLongDescriptionMutation = useMutation({
    mutationFn: async () => {
      if (!jobId || !aiSuggestion) throw new Error('Missing jobId or suggestion');
      const longDescription = editedLongDescription ?? aiSuggestion.extendedAlt ?? '';
      const res = await api.post<{ data: AiAnalysis }>(
        `/pdf/${jobId}/ai-analysis/${aiSuggestion.issueId}/apply`,
        { value: longDescription, manualReviewCompleted: true }
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      setEditedLongDescription(null);
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      toast.success('Long description applied');
    },
    onError: (err: unknown) => toast.error(getErrorMessage(err)),
  });

  // QC brief Theme B3: "Keep short alt" -- a deliberate "the auto-applied
  // baseline is good enough" decision, distinct from Dismiss/Reject
  // (which means "accept the gap"). DB-only on the backend; nothing to
  // re-apply here.
  const keepShortAltMutation = useMutation({
    mutationFn: async () => {
      if (!jobId || !aiSuggestion) throw new Error('Missing jobId or suggestion');
      const res = await api.post<{ data: AiAnalysis }>(
        `/pdf/${jobId}/ai-analysis/${aiSuggestion.issueId}/keep-short-alt`
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      toast.success('Kept the short alt text');
    },
    onError: (err: unknown) => toast.error(getErrorMessage(err)),
  });

  // "Mark reviewed" (design approved 2026-12-22, PDF only): records a human
  // review decision independent of whether this issue has an AI-generated
  // suggestion to apply at all -- same canReview gate as the header button.
  const markReviewedMutation = useMutation({
    mutationFn: async ({ decision, reason }: { decision: ReviewDecision; reason: string }) => {
      if (!jobId) throw new Error('Missing jobId');
      const res = await api.post<{ data: AiAnalysis }>(
        `/pdf/${jobId}/ai-analysis/${issue.id}/review`,
        { decision, reason }
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      // The dialog closes and the trigger is replaced by the reviewed block's
      // "Undo review" button in the same update -- move focus there once it
      // renders instead of leaving it on the about-to-vanish Save button.
      pendingReviewFocusRef.current = 'undo';
      setReviewDialogOpen(false);
      toast.success('Marked reviewed');
    },
    // Dialog stays open (no setReviewDialogOpen here) and MarkReviewedDialog
    // only resets its decision/reason on re-open, not on error -- the typed
    // reason survives this toast so the operator can just retry.
    onError: (err: unknown) => {
      toast.error(isAutoModeLockHeldError(err) ? AUTO_MODE_LOCK_MESSAGE : getErrorMessage(err));
    },
  });

  const unmarkReviewedMutation = useMutation({
    mutationFn: async () => {
      if (!jobId) throw new Error('Missing jobId');
      const res = await api.delete<{ data: AiAnalysis }>(`/pdf/${jobId}/ai-analysis/${issue.id}/review`);
      return res.data.data;
    },
    onSuccess: (updated) => {
      onAiSuggestionChange?.(updated);
      queryClient.invalidateQueries({ queryKey: ['ai-analysis', jobId] });
      // "Undo review" (the button that was just clicked) is replaced by the
      // "Mark reviewed" trigger in the same update -- move focus there.
      pendingReviewFocusRef.current = 'trigger';
      toast.success('Review undone');
    },
    onError: (err: unknown) => {
      toast.error(isAutoModeLockHeldError(err) ? AUTO_MODE_LOCK_MESSAGE : getErrorMessage(err));
    },
  });

  const isReviewed = !!aiSuggestion?.reviewedAt;

  useEffect(() => {
    const target = pendingReviewFocusRef.current;
    if (!target) return;
    pendingReviewFocusRef.current = null;
    if (target === 'undo') reviewedUndoButtonRef.current?.focus();
    else markReviewedTriggerRef.current?.focus();
  }, [isReviewed]);

  // This card instance can be reused (same React key = issue.id) across a
  // job switch on PdfAuditResultsPage -- force-close a dialog left open
  // against the PREVIOUS job rather than let Save submit its typed decision
  // under the new jobId/issue. Re-audit within the same job already gets a
  // fresh issue.id (and so a fresh key/instance) whenever a finding's id
  // actually changes, so jobId is the only subject change this needs to watch.
  useEffect(() => {
    setReviewDialogOpen(false);
  }, [jobId]);

  // Stable identity -- an inline arrow here would change on every render
  // (e.g. each AI-analysis poll tick while the dialog is open), and Dialog's
  // own focus-trap effect (src/components/ui/Dialog.tsx) depends on this
  // callback, so an unstable reference re-ran it on every poll and yanked
  // focus back to the first radio out from under anyone typing a reason.
  const handleReviewDialogOpenChange = useCallback((open: boolean) => {
    setReviewDialogOpen(open);
    if (!open) markReviewedTriggerRef.current?.focus();
  }, []);

  // PDF issues may arrive with `code` (backend) or `ruleId` (type definition) — handle both
  const issueCode = isPdf
    ? (issue as PdfAuditIssue).ruleId || (issue as unknown as { code?: string }).code
    : (issue as AuditIssue).code;

  const { data: explanation, isLoading: explanationLoading, isError: explanationError } = useQuery<IssueExplanation>({
    queryKey: ['issue-explanation', jobId, issueCode],
    queryFn: async () => {
      const res = await api.get<{ data: IssueExplanation }>(
        `/jobs/${jobId}/issues/${encodeURIComponent(issueCode ?? '')}/explanation`
      );
      return res.data.data;
    },
    enabled: explanationOpen && !!jobId && !!issueCode,
    staleTime: 60 * 60 * 1000,
  });

  const getExplanationToggleLabel = () => {
    const fixType = !isPdf && 'fixType' in issue ? issue.fixType : undefined;
    if (fixType === 'autofix') return 'What was auto-fixed?';
    if (fixType === 'quickfix') return 'Why quick-fix?';
    return 'Why manual?';
  };
  const getConfidenceBadge = () => {
    // Only show confidence for non-PDF issues (AuditIssue type)
    if (isPdf || !('confidence' in issue) || !issue.confidence) return null;

    const percentage = Math.round(issue.confidence * 100);

    if (issue.confidence >= 0.95) {
      return (
        <div className="flex items-center gap-1 px-2 py-1 bg-green-100 text-green-800 rounded text-xs">
          <CheckCircle size={12} />
          <span>{percentage}% confident</span>
        </div>
      );
    } else if (issue.confidence >= 0.70) {
      return (
        <div className="flex items-center gap-1 px-2 py-1 bg-yellow-100 text-yellow-800 rounded text-xs">
          <AlertTriangle size={12} />
          <span>{percentage}% confident</span>
        </div>
      );
    } else {
      return (
        <div className="flex items-center gap-1 px-2 py-1 bg-gray-100 text-gray-700 rounded text-xs">
          <span>{percentage}% confident</span>
        </div>
      );
    }
  };

  const getFixTypeBadge = () => {
    // Only show fix type for non-PDF issues (AuditIssue type)
    if (isPdf || !('fixType' in issue) || !('status' in issue)) return null;

    if (issue.status === 'fixed' && issue.fixType === 'autofix') {
      return (
        <div className="flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 rounded text-xs font-medium">
          <Zap size={12} />
          <span>Auto-Fixed</span>
        </div>
      );
    } else if (issue.fixType === 'autofix') {
      return (
        <div className="flex items-center gap-1 px-2 py-1 bg-blue-50 text-blue-700 rounded text-xs">
          <Zap size={12} />
          <span>Auto-Fix</span>
        </div>
      );
    } else if (issue.fixType === 'quickfix') {
      return (
        <div className="px-2 py-1 bg-green-50 text-green-700 rounded text-xs">
          Quick Fix
        </div>
      );
    } else {
      return (
        <div className="px-2 py-1 bg-gray-50 text-gray-700 rounded text-xs">
          Manual
        </div>
      );
    }
  };

  const getSeverityStyles = () => {
    switch (issue.severity) {
      case 'critical':
        return 'border-red-200 bg-red-50';
      case 'serious':
        return 'border-orange-200 bg-orange-50';
      case 'moderate':
        return 'border-yellow-200 bg-yellow-50';
      case 'minor':
      default:
        return 'border-blue-200 bg-blue-50';
    }
  };

  return (
    <>
    <div
      id={`issue-card-${issue.id}`}
      className={cn(
        'border rounded-lg p-4 transition-colors',
        getSeverityStyles(),
        onClick && 'cursor-pointer hover:brightness-95',
        className
      )}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => {
        // Only the card's own keydown, not one bubbled up from a nested
        // control (e.g. "Mark reviewed"/"Undo review") -- otherwise this
        // handler's preventDefault() cancels the nested button's own
        // native Enter/Space activation and fires the card's onClick instead.
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      } : undefined}
    >
      <div className="flex items-start justify-between mb-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            {isPdf && (
              <FileText className="h-4 w-4 text-red-600 flex-shrink-0" aria-label="PDF issue" />
            )}
            {issueNumber !== undefined && (
              <span className="font-mono text-xs text-gray-400 tabular-nums">#{issueNumber}</span>
            )}
            <span className="font-medium text-gray-900">
              {issueCode}
            </span>
            <span className={cn(
              'px-2 py-0.5 text-xs font-medium rounded-full',
              issue.severity === 'critical' && 'bg-red-100 text-red-700',
              issue.severity === 'serious' && 'bg-orange-100 text-orange-700',
              issue.severity === 'moderate' && 'bg-yellow-100 text-yellow-700',
              issue.severity === 'minor' && 'bg-blue-100 text-blue-700'
            )}>
              {issue.severity}
            </span>

            {/* Advisory issues flag a best-practice gap, not a scored
                accessibility failure -- labeled in plain text (not color
                alone) so it reads correctly even without the severity
                badge's color cue. */}
            {isPdf && (issue as PdfAuditIssue).advisory === true && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-gray-100 text-gray-600">
                Best practice (not scored)
              </span>
            )}

            {/* Provenance Badge — which engine found this (Ninja's own checks vs. the
                external veraPDF/pdfa11y validators). Purely informational, not shown
                at all when the backend hasn't populated `source` (older audits). */}
            {isPdf && (issue as PdfAuditIssue).source && (
              <SourceBadge source={(issue as PdfAuditIssue).source!} />
            )}

            {/* Matterhorn Checkpoint Badge */}
            {isPdf && showMatterhorn && (issue as PdfAuditIssue).matterhornCheckpoint && (
              <Tooltip
                id={`matterhorn-${issue.id}`}
                content="Matterhorn Protocol Checkpoint"
                position="top"
              >
                <a
                  href={`https://www.pdfa.org/resource/the-matterhorn-protocol/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-700 rounded text-xs font-medium hover:bg-purple-200 transition-colors"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>{(issue as PdfAuditIssue).matterhornCheckpoint}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </Tooltip>
            )}

            {/* Page Number Badge */}
            {isPdf && (issue as PdfAuditIssue).pageNumber && (
              <button
                type="button"
                className={cn(
                  'px-2 py-0.5 bg-gray-100 text-gray-700 rounded text-xs font-medium',
                  onPageClick && 'hover:bg-gray-200 transition-colors cursor-pointer',
                  !onPageClick && 'cursor-default'
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  if (onPageClick && (issue as PdfAuditIssue).pageNumber) {
                    onPageClick((issue as PdfAuditIssue).pageNumber!);
                  }
                }}
                disabled={!onPageClick}
              >
                {(() => {
                  const pn = (issue as PdfAuditIssue).pageNumber!;
                  const label = pageLabels?.[pn - 1];
                  return label ? `Page ${pn} (${label})` : `Page ${pn}`;
                })()}
              </button>
            )}
          </div>
          <h3 className="text-sm text-gray-700">{issue.message}</h3>
          {!isPdf && ((issue as AuditIssue).location || (issue as AuditIssue).filePath) && (
            <p className="text-xs text-gray-500 mt-1 font-mono">
              {(issue as AuditIssue).location || (issue as AuditIssue).filePath}
            </p>
          )}
          {isPdf && (issue as PdfAuditIssue).elementPath && (
            <p className="text-xs text-gray-500 mt-1 font-mono">
              {(issue as PdfAuditIssue).elementPath}
            </p>
          )}
        </div>
        <div className="flex gap-2 flex-shrink-0 ml-2">
          {!isPdf && getFixTypeBadge()}
          {!isPdf && getConfidenceBadge()}
          {isPdf && canReview && !isReviewed && (
            <button
              ref={markReviewedTriggerRef}
              type="button"
              className="px-2 py-1 bg-white text-gray-700 border border-gray-300 rounded text-xs hover:bg-gray-50 transition-colors disabled:opacity-50"
              onClick={(e) => {
                e.stopPropagation();
                setReviewDialogOpen(true);
              }}
              disabled={disableManualActions}
              title={disableManualActions ? 'Auto Remediation is running — manual actions are disabled.' : undefined}
            >
              Mark reviewed
            </button>
          )}
        </div>
      </div>

      {/* AI Suggestion Panel */}
      {aiSuggestion && (
        <div
          className="mt-3 border-t border-current/10 pt-3"
          onClick={(e) => e.stopPropagation()}
        >
          {/* QC brief Theme B3 (internal 2026-11-23 QC brief): requiresManualReview alone used to always mean
              "fully guidance-only, nothing auto-applied" -- now a row can
              ALSO have requiresManualReview: true with applyMode:
              'apply-to-pdf' and status: 'applied' (a short-alt baseline
              already auto-applied; only the long description still needs
              review). That combination must fall through to the
              apply-to-pdf branch below (which renders its own, distinct
              completion UI), not this generic guidance-only box. */}
          {aiSuggestion.requiresManualReview && aiSuggestion.applyMode !== 'apply-to-pdf' ? (
            isReviewed ? (
              <ReviewedBlock
                decision={aiSuggestion.reviewDecision}
                reason={aiSuggestion.reviewReason}
                reviewedByName={aiSuggestion.reviewedByName}
                reviewedAt={aiSuggestion.reviewedAt}
                onUndo={() => unmarkReviewedMutation.mutate()}
                undoing={unmarkReviewedMutation.isPending}
                disabled={disableManualActions}
                undoButtonRef={reviewedUndoButtonRef}
              />
            ) : (
              <div className="flex items-start gap-2 p-2 bg-amber-50 rounded border border-amber-200 text-xs">
                <ShieldAlert size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-amber-800">Manual Review Required</span>
                  <p className="text-amber-700 mt-0.5 leading-relaxed">
                    {aiSuggestion.guidance || 'This issue requires a subject matter expert to review and remediate.'}
                  </p>
                  {(aiSuggestion.value || aiSuggestion.extendedAlt) && (
                    <div className="mt-2 space-y-1.5" onClick={(e) => e.stopPropagation()}>
                      {aiSuggestion.value && <CopyableAltTextBlock label="Short alt text" text={aiSuggestion.value} />}
                      {aiSuggestion.extendedAlt && <CopyableAltTextBlock label="Long description" text={aiSuggestion.extendedAlt} />}
                    </div>
                  )}
                </div>
              </div>
            )
          ) : aiSuggestion.applyMode === 'auto-resolve' ? (
            <div className="flex items-start gap-2 p-2 bg-green-50 rounded border border-green-200 text-xs">
              <CheckCircle size={13} className="text-green-600 flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-medium text-green-800">AI Auto-Resolved: </span>
                <span className="text-green-700">{aiSuggestion.rationale}</span>
              </div>
            </div>
          ) : aiSuggestion.applyMode === 'guidance-only' ? (
            isReviewed ? (
              <ReviewedBlock
                decision={aiSuggestion.reviewDecision}
                reason={aiSuggestion.reviewReason}
                reviewedByName={aiSuggestion.reviewedByName}
                reviewedAt={aiSuggestion.reviewedAt}
                onUndo={() => unmarkReviewedMutation.mutate()}
                undoing={unmarkReviewedMutation.isPending}
                disabled={disableManualActions}
                undoButtonRef={reviewedUndoButtonRef}
              />
            ) : (
              <div className="flex items-start gap-2 p-2 bg-blue-50 rounded border border-blue-200 text-xs">
                <Info size={13} className="text-blue-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-medium text-blue-800">AI Guidance</span>
                    <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded">
                      {Math.round(aiSuggestion.confidence * 100)}%
                    </span>
                  </div>
                  <p className="text-blue-700 leading-relaxed">{aiSuggestion.guidance || aiSuggestion.rationale}</p>
                </div>
              </div>
            )
          ) : (
            /* apply-to-pdf mode */
            <div className="p-2 bg-purple-50 rounded border border-purple-200 text-xs">
              {aiSuggestion.appliedButUnresolved && (
                <div className="flex items-start gap-2 p-2 mb-1.5 bg-amber-50 rounded border border-amber-200">
                  <ShieldAlert size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <span className="font-medium text-amber-800">Applied – still detected</span>
                    <p className="text-amber-700 mt-0.5 leading-relaxed">
                      This fix was applied, but the issue was still found when the file was re-audited afterwards. The
                      change may not have taken effect or may not have been saved. Review before reapplying.
                    </p>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <Sparkles size={13} className="text-purple-600" />
                  <span className="font-medium text-purple-800">AI Suggestion</span>
                  <span className={cn(
                    'px-1.5 py-0.5 rounded',
                    aiSuggestion.confidence >= 0.90 ? 'bg-green-100 text-green-700' :
                    aiSuggestion.confidence >= 0.75 ? 'bg-yellow-100 text-yellow-700' :
                    'bg-gray-100 text-gray-700'
                  )}>
                    {Math.round(aiSuggestion.confidence * 100)}%
                  </span>
                </div>
                {aiSuggestion.status === 'applied' ? (
                  <span className="flex items-center gap-1 text-green-700 font-medium">
                    <CheckCircle size={12} /> Applied
                    <AutoApprovedBadge approvedBy={aiSuggestion.approvedBy} />
                  </span>
                ) : aiSuggestion.status === 'rejected' ? (
                  <span className="text-gray-500 italic">Dismissed</span>
                ) : aiSuggestion.status === 'failed' ? (
                  // Terminal (MAX_APPLY_ATTEMPTS exhausted) -- Approve/Dismiss
                  // stay hidden (nothing to decide anymore), but a manual
                  // Retry is still offered: the underlying apply endpoint has
                  // no "already failed, decline" gate of its own, and a fresh
                  // attempt is the only way to tell a since-fixed root cause
                  // (or a since-redeployed fix) apart from a genuinely
                  // unfixable one, rather than waiting on the next full
                  // Auto Mode round, which skips already-'failed' rows.
                  <div className="flex items-center gap-1.5">
                    <span className="flex items-center gap-1 text-red-700 font-medium">
                      <AlertTriangle size={12} /> Failed
                    </span>
                    <button
                      type="button"
                      className="px-2 py-0.5 bg-white text-red-700 border border-red-300 rounded hover:bg-red-50 transition-colors disabled:opacity-50"
                      disabled={!jobId || applyMutation.isPending || remediationCycleInProgress || disableManualActions}
                      title={
                        disableManualActions ? 'Auto Remediation is running — manual actions are disabled.'
                          : remediationCycleInProgress ? remediationCycleSourceMessage(remediationCycleSource)
                          : undefined
                      }
                      onClick={() => applyMutation.mutate()}
                    >
                      {applyMutation.isPending ? <><Loader2 size={11} className="animate-spin" /> Retrying…</> : 'Retry'}
                    </button>
                  </div>
                ) : aiSuggestion.status === 'not-applicable' ? (
                  // Terminal: nothing to apply, so nothing to decide -- no
                  // Approve/Apply/Dismiss. The reason is shown below.
                  <span className="flex items-center gap-1 text-gray-600 font-medium">
                    <MinusCircle size={12} /> Not applicable
                  </span>
                ) : !isActionableStatus(aiSuggestion.status) ? (
                  // A status this build doesn't know: shown as-is, without
                  // actions, rather than falling through to the pending UI.
                  <span className="text-gray-500 italic">Status: {String(aiSuggestion.status)}</span>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {aiSuggestion.status === 'approved' ? (
                      <span className="flex items-center gap-1 text-green-700 font-medium">
                        <CheckCircle size={12} /> Approved
                        <AutoApprovedBadge approvedBy={aiSuggestion.approvedBy} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="px-2 py-0.5 bg-white text-green-700 border border-green-300 rounded hover:bg-green-50 transition-colors disabled:opacity-50"
                        disabled={!jobId || applyMutation.isPending || updateStatusMutation.isPending || disableManualActions}
                        title={disableManualActions ? 'Auto Remediation is running — manual actions are disabled.' : undefined}
                        onClick={() => updateStatusMutation.mutate('approved')}
                      >
                        Approve
                      </button>
                    )}
                    <button
                      type="button"
                      className="px-2 py-0.5 bg-purple-600 text-white rounded hover:bg-purple-700 transition-colors disabled:opacity-50"
                      disabled={!jobId || applyMutation.isPending || updateStatusMutation.isPending || remediationCycleInProgress || disableManualActions}
                      title={
                        disableManualActions ? 'Auto Remediation is running — manual actions are disabled.'
                          : remediationCycleInProgress ? remediationCycleSourceMessage(remediationCycleSource)
                          : undefined
                      }
                      onClick={() => applyMutation.mutate()}
                    >
                      {applyMutation.isPending ? <><Loader2 size={11} className="animate-spin" /> Applying…</> : 'Apply'}
                    </button>
                    <button
                      type="button"
                      className="px-2 py-0.5 bg-white text-gray-600 border border-gray-300 rounded hover:bg-gray-50 transition-colors disabled:opacity-50"
                      disabled={!jobId || applyMutation.isPending || updateStatusMutation.isPending || disableManualActions}
                      title={disableManualActions ? 'Auto Remediation is running — manual actions are disabled.' : undefined}
                      onClick={() => updateStatusMutation.mutate('rejected')}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
              {(aiSuggestion.suggestionType === 'alt-text' || aiSuggestion.suggestionType === 'alt-text-improvement') ? (
                <textarea
                  className="w-full text-purple-700 font-mono text-xs leading-relaxed bg-purple-50 border border-purple-200 rounded p-1.5 resize-y focus:outline-none focus:ring-1 focus:ring-purple-400"
                  rows={3}
                  value={editedValue ?? aiSuggestion.value ?? aiSuggestion.guidance ?? ''}
                  onChange={(e) => setEditedValue(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <p className="text-purple-700 leading-relaxed font-mono break-all">
                  {/* A row held on the manual review list while terminal
                      'not-applicable' (e.g. a contrast fix withheld as a
                      possible detection false positive) carries its reason
                      in guidance, but may still carry a stale `value` left
                      over from before the review was triggered (color-
                      contrast-fix's own corrected-color string) -- guidance
                      must win here, or the reason never surfaces. */}
                  {aiSuggestion.status === 'not-applicable' && aiSuggestion.requiresManualReview && !aiSuggestion.manualReviewCompletedAt
                    ? (aiSuggestion.guidance || aiSuggestion.value)
                    : (aiSuggestion.value || aiSuggestion.guidance)}
                </p>
              )}
              {aiSuggestion.rationale && (
                <p className="text-purple-500 mt-1 italic">{aiSuggestion.rationale}</p>
              )}
              {/* QC brief Theme B3 (internal 2026-11-23 QC brief): status is already 'applied' the instant the
                  short-alt baseline auto-applies -- this is a DIFFERENT,
                  still-open state (the long description has not been
                  reviewed yet), distinct from a plain "Applied" row. */}
              {aiSuggestion.status === 'applied' && aiSuggestion.requiresManualReview && !aiSuggestion.manualReviewCompletedAt && (
                <div className="mt-1.5 pt-1.5 border-t border-purple-200/60" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-start gap-2 p-2 mb-1.5 bg-amber-50 rounded border border-amber-200">
                    <ShieldAlert size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                    <p className="text-amber-700 leading-relaxed">
                      The short alt text above is already applied as a baseline. Review the fuller draft description
                      below and either approve it (replacing the short baseline) or keep the short alt as-is.
                    </p>
                  </div>
                  <label className="block text-purple-800 font-medium mb-1">Long description (draft)</label>
                  <textarea
                    className="w-full text-purple-700 font-mono text-xs leading-relaxed bg-purple-50 border border-purple-200 rounded p-1.5 resize-y focus:outline-none focus:ring-1 focus:ring-purple-400"
                    rows={4}
                    value={editedLongDescription ?? aiSuggestion.extendedAlt ?? ''}
                    onChange={(e) => setEditedLongDescription(e.target.value)}
                  />
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <button
                      type="button"
                      className="px-2 py-0.5 bg-purple-600 text-white rounded hover:bg-purple-700 transition-colors disabled:opacity-50"
                      disabled={!jobId || applyLongDescriptionMutation.isPending || keepShortAltMutation.isPending || remediationCycleInProgress || disableManualActions}
                      title={
                        disableManualActions ? 'Auto Remediation is running — manual actions are disabled.'
                          : remediationCycleInProgress ? remediationCycleSourceMessage(remediationCycleSource)
                          : undefined
                      }
                      onClick={() => applyLongDescriptionMutation.mutate()}
                    >
                      {applyLongDescriptionMutation.isPending ? <><Loader2 size={11} className="animate-spin" /> Applying…</> : 'Approve & apply long description'}
                    </button>
                    <button
                      type="button"
                      className="px-2 py-0.5 bg-white text-gray-600 border border-gray-300 rounded hover:bg-gray-50 transition-colors disabled:opacity-50"
                      disabled={!jobId || applyLongDescriptionMutation.isPending || keepShortAltMutation.isPending || disableManualActions}
                      title={disableManualActions ? 'Auto Remediation is running — manual actions are disabled.' : undefined}
                      onClick={() => keepShortAltMutation.mutate()}
                    >
                      {keepShortAltMutation.isPending ? <><Loader2 size={11} className="animate-spin" /> Saving…</> : 'Keep short alt'}
                    </button>
                  </div>
                </div>
              )}
              {/* Skipped when requiresManualReview is active: that case's
                  lastErrorReason is the same text as guidance (already
                  shown above), not a second, distinct reason. */}
              {aiSuggestion.status === 'not-applicable' && aiSuggestion.lastErrorReason && !aiSuggestion.requiresManualReview && (
                <p className="mt-1.5 pt-1.5 border-t border-purple-200/60 text-gray-600 leading-relaxed">
                  {aiSuggestion.lastErrorReason}
                </p>
              )}
              {aiSuggestion.status === 'failed' && aiSuggestion.lastErrorReason && (
                <div className="mt-1.5 pt-1.5 border-t border-purple-200/60">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 text-red-700 hover:text-red-800 transition-colors"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFailureExplanationOpen(o => !o);
                    }}
                  >
                    <HelpCircle size={12} />
                    <span>Why did this fail?</span>
                    {failureExplanationOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                  {failureExplanationOpen && (
                    <p
                      className="mt-1.5 text-red-700 leading-relaxed font-mono break-all"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {aiSuggestion.lastErrorReason}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Explanation panel — only shown when jobId is provided and no AI suggestion */}
      {jobId && !aiSuggestion && (
        <div className="mt-2 border-t border-current/10 pt-2">
          <button
            type="button"
            className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              setExplanationOpen(o => !o);
            }}
          >
            <HelpCircle size={13} />
            <span>{getExplanationToggleLabel()}</span>
            {explanationOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {explanationOpen && (
            <div className="mt-2 text-xs space-y-2" onClick={(e) => e.stopPropagation()}>
              {explanationLoading ? (
                <div className="space-y-1.5 animate-pulse">
                  <div className="h-3 bg-gray-200 rounded w-3/4" />
                  <div className="h-3 bg-gray-200 rounded w-full" />
                  <div className="h-3 bg-gray-200 rounded w-2/3" />
                </div>
              ) : explanationError ? (
                <p className="text-gray-400 italic">Could not load explanation.</p>
              ) : explanation ? (
                <>
                  {/* Why this fix type */}
                  <p className="text-gray-600 leading-relaxed">{explanation.reason}</p>

                  {/* What the platform did (auto-fix) */}
                  {explanation.whatPlatformDid && (
                    <div className="flex gap-2 p-2 bg-blue-50 rounded border border-blue-100">
                      <Zap size={13} className="text-blue-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-medium text-blue-800">What was fixed: </span>
                        <span className="text-blue-700">{explanation.whatPlatformDid}</span>
                      </div>
                    </div>
                  )}

                  {/* What the user must do (quick/manual) */}
                  {explanation.whatUserMustDo && (
                    <div className="flex gap-2 p-2 bg-amber-50 rounded border border-amber-100">
                      {explanation.fixType === 'quickfix'
                        ? <Wrench size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                        : <User size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                      }
                      <div>
                        <span className="font-medium text-amber-800">What to do: </span>
                        <span className="text-amber-700">{explanation.whatUserMustDo}</span>
                      </div>
                    </div>
                  )}

                  {/* Footer: WCAG guidance + time estimate */}
                  <div className="flex items-center justify-between text-gray-400 pt-0.5">
                    <span>{explanation.wcagGuidance}</span>
                    {explanation.estimatedTime && (
                      <span className="text-gray-400">~{explanation.estimatedTime}</span>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
    {isPdf && (
      <MarkReviewedDialog
        open={reviewDialogOpen}
        onOpenChange={handleReviewDialogOpenChange}
        onSubmit={(decision, reason) => markReviewedMutation.mutate({ decision, reason })}
        submitting={markReviewedMutation.isPending}
      />
    )}
    </>
  );
}

interface AutoFixSummaryProps {
  applied: number;
  total?: number;
  className?: string;
}

export function AutoFixSummary({ applied, total, className }: AutoFixSummaryProps) {
  if (applied <= 0) return null;

  return (
    <div className={cn('bg-blue-50 border border-blue-200 rounded-lg p-4', className)}>
      <div className="flex items-center gap-2 mb-2">
        <Zap className="text-blue-600" size={20} />
        <h3 className="font-semibold text-blue-900">
          {applied} {total ? `of ${total} ` : ''}issues fixed automatically
        </h3>
      </div>
      <p className="text-sm text-blue-800">
        High-confidence issues (95%+) were automatically remediated without requiring your approval.
      </p>
    </div>
  );
}
