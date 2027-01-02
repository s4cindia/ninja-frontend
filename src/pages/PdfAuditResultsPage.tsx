/**
 * PdfAuditResultsPage Component
 *
 * Main page for displaying PDF accessibility audit results with:
 * - Three-column layout: Navigator | Preview | Issues
 * - Issue filtering and searching
 * - Matterhorn Protocol compliance display
 * - Issue-page synchronization
 * - Download reports and other actions
 *
 * @important When adding this route to App.tsx, wrap it with ErrorBoundary:
 * ```tsx
 * import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
 * import { PdfAuditResultsPage } from '@/pages/PdfAuditResultsPage';
 *
 * <Route path="/pdf/results/:jobId" element={
 *   <ErrorBoundary>
 *     <PdfAuditResultsPage />
 *   </ErrorBoundary>
 * } />
 * ```
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { FileText, Loader2, Download, Share2, RotateCw, Filter, X, ChevronDown, ListChecks, Maximize2, Minimize2, Zap, Sparkles, FileWarning, Tags, ClipboardList, ShieldCheck, BookOpen, ImageIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardContent } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { CopyJobIdButton } from '@/components/jobs';
import { MatterhornSummary } from '@/components/pdf/MatterhornSummary';
import { PacReportModal } from '@/components/pdf/PacReportModal';
import { AcrobatReportModal } from '@/components/pdf/AcrobatReportModal';
import { CertificationModal } from '@/components/pdf/CertificationModal';
import { AccessibleEpubModal } from '@/components/pdf/AccessibleEpubModal';
import { PdfPageNavigator } from '@/components/pdf/PdfPageNavigator';
import { PdfPreviewPanel } from '@/components/pdf/PdfPreviewPanel';
import { PdfStatsCards } from '@/components/pdf/PdfStatsCards';
import { RemediationChecklist } from '@/components/pdf/RemediationChecklist';
import { ManualRemediationTimeLog } from '@/components/pdf/ManualRemediationTimeLog';
import { VerifyManualFixesCard } from '@/components/pdf/VerifyManualFixesCard';
import { RemediationHistoryCard } from '@/components/pdf/RemediationHistoryCard';
import type { ReauditComparisonResult } from '@/types/pdf-remediation.types';
import type { GuidanceAcknowledgment } from '@/components/pdf/RemediationChecklist';
import { IssueCard, AiAnalysis } from '@/components/remediation/IssueCard';
import { ApplyAllSuggestionsPanel } from '@/components/remediation/ApplyAllSuggestionsPanel';
import { ApplyFailureReportModal } from '@/components/remediation/ApplyFailureReportModal';
import { HandoffNoteModal } from '@/components/remediation/HandoffNoteModal';
import { QcNotesModal } from '@/components/pdf/QcNotesModal';
import { FiguresReviewModal } from '@/components/pdf/FiguresReviewModal';
import { FeedbackModal } from '@/components/feedback';
import { useRemediationTimer } from '@/hooks/useRemediationTimer';
import { triggerAiAnalysis, type AiRemediationOverrides } from '@/services/api/pdfAiAnalysis.service';
import type { ApplyAllAiSuggestionsResult } from '@/services/api/pdfAiAnalysis.service';
import {
  api,
  getErrorMessage,
  getRemediationCycleLockDetails,
  remediationCycleSourceMessage,
  type RemediationCycleSource,
} from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import { tenantConfigService } from '@/services/tenant-config.service';
import { JobSettingsMenu } from '@/components/pdf/JobSettingsMenu';
import { JobOptionsCard } from '@/components/pdf/JobOptionsCard';
import { isMatterhornIssue, getMatterhornCheckpoint } from '@/utils/matterhorn';

const CATEGORY_LABELS: Record<string, string> = {
  structure: 'Structure',
  metadata: 'Metadata',
  language: 'Language',
  headings: 'Headings',
  'reading-order': 'Reading Order',
  lists: 'Lists',
  tables: 'Tables',
  'alt-text': 'Alt Text',
  contrast: 'Contrast',
  links: 'Links',
  forms: 'Forms',
  bookmarks: 'Bookmarks',
  formula: 'Formula',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS);
const TABLE_SUBCATEGORIES = new Set(['table-structure', 'table-headers', 'table-summary', 'layout-table']);
function normalizeCategory(category: string | undefined): string | undefined {
  if (!category) return undefined;
  return TABLE_SUBCATEGORIES.has(category) ? 'tables' : category;
}
import { cn } from '@/utils/cn';
import { validateJobId } from '@/utils/validation';
import { useCreateRemediationPlan } from '@/hooks/usePdfRemediation';
import { useComparisonTrial, useInvalidateComparisonTrial } from '@/hooks/useComparisonStudy';
import { useAutoModeStatus, useAutoModeRoundHistory, useStartAutoMode, useStopAutoMode, useRemediationHistory, useBudgetEstimate, useJobSettings, autoModeStartErrorMessage } from '@/hooks/useAutoMode';
import { useStructureTags, useRetagStructureElement } from '@/hooks/useStructureTags';
import { useApplyProgress } from '@/hooks/useApplyProgress';
import { AutoModeStatusCard } from '@/components/pdf/AutoModeStatusCard';
import { AutoModeStartControl } from '@/components/pdf/AutoModeStartControl';
import { PdfPhaseStepper } from '@/components/pdf/PdfPhaseStepper';
import { PdfJobProgressPanel } from '@/components/pdf/PdfJobProgressPanel';
import { useJobPolling } from '@/hooks/useJobPolling';
import { derivePhases } from '@/utils/pdfPhaseStepper';
import { deriveCurrentRoundPhase } from '@/utils/autoModeRoundPhase';
import type { ComparisonTrialMode } from '@/types/comparisonStudy.types';
import type { PdfAuditResult, PdfAuditIssue } from '@/types/pdf.types';
import type { StructureTagElement } from '@/types/pdfStructureTags.types';
import { TeamReviewPanel } from '@/components/pdf/TeamReviewPanel';
import { OwnerReviewBlockedBanner } from '@/components/pdf/OwnerReviewBlockedBanner';
import { isReviewBlockedError } from '@/services/team.service';
import type { IssueSeverity } from '@/types/accessibility.types';
import type { ScanLevel } from '@/types/scan-level.types';

// Filter state interface
interface IssueFilters {
  severity: IssueSeverity | 'all';
  wcagCriterion: string | 'all';
  matterhornCategory: string | 'all';
  categories: Set<string>;
  aiAction: 'all' | 'fixable' | 'guidance-only' | 'applied' | 'rejected' | 'failed' | 'reviewed';
  pageNumber: number | 'all';
  searchText: string;
  showMatterhornOnly: boolean;
}

const initialFilters: IssueFilters = {
  severity: 'all',
  wcagCriterion: 'all',
  matterhornCategory: 'all',
  categories: new Set<string>(),
  aiAction: 'all',
  pageNumber: 'all',
  searchText: '',
  showMatterhornOnly: false,
};

// Type guard for ScanLevel validation
const isScanLevel = (value: unknown): value is ScanLevel => {
  return typeof value === 'string' && ['basic', 'comprehensive', 'custom'].includes(value);
};

// Score color helper
const getScoreColor = (score: number): string => {
  if (score >= 90) return 'text-green-600';
  if (score >= 70) return 'text-yellow-600';
  if (score >= 50) return 'text-orange-600';
  return 'text-red-600';
};

const getScoreBgColor = (score: number): string => {
  if (score >= 90) return 'bg-green-50 border-green-200';
  if (score >= 70) return 'bg-yellow-50 border-yellow-200';
  if (score >= 50) return 'bg-orange-50 border-orange-200';
  return 'bg-red-50 border-red-200';
};

// ISO 8601 timestamps sort lexicographically in chronological order, so this
// avoids needing to parse dates just to find the most recent one.
function latestTimestamp(...timestamps: Array<string | null | undefined>): string | undefined {
  return timestamps.filter((t): t is string => !!t).sort().pop();
}

// Constants
const POLLING_INTERVAL_MS = 5000; // Poll every 5 seconds

export const PdfAuditResultsPage: React.FC = () => {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Only present when the operator arrived via a Comparison Study trial —
  // gates the remediation timer so regular remediation visits don't pay the
  // idle-listener/session overhead they're not part of.
  const comparisonTrialId = searchParams.get('comparisonTrialId');
  const { recordApplied, recordSuggestionDecision, recordBulkApply } = useRemediationTimer(
    comparisonTrialId ? jobId : undefined
  );
  const currentUser = useAuthStore(state => state.user);

  // Track component mount status to prevent setState on unmounted component
  const isMountedRef = useRef(true);

  // React Query hooks
  const createPlanMutation = useCreateRemediationPlan();
  // Only fetched for Comparison Study trials — trial.mode decides whether
  // this page shows the manual Apply Fixes/Re-run AI Analysis/Re-run Audit
  // controls (existing behavior) or the auto-mode start/status/stop flow.
  const {
    data: comparisonTrial,
    isLoading: isComparisonTrialLoading,
    isError: isComparisonTrialError,
  } = useComparisonTrial(comparisonTrialId ?? undefined);
  const invalidateComparisonTrial = useInvalidateComparisonTrial();
  // Three states, not a boolean: while the trial lookup is loading or has
  // failed, render NEITHER control set. A bare boolean would flash the
  // manual controls for a trial that turns out to be auto-mode, or silently
  // fall back to manual on a lookup error.
  const trialMode: 'unknown' | ComparisonTrialMode = !comparisonTrialId
    ? 'manual' // no linked trial at all — a plain (non-Comparison-Study) remediation session
    : isComparisonTrialLoading || isComparisonTrialError || !comparisonTrial
    ? 'unknown'
    : comparisonTrial.mode;
  const isAutoModeTrial = trialMode === 'auto';
  const startAutoMode = useStartAutoMode(jobId);
  // Job-scoped and cheap enough to poll for every job now that Auto Mode
  // works outside Comparison Study trials too — no longer gated on
  // isAutoModeTrial. getStatus returns a "never run" shape instead of
  // 404ing for a job with no run yet, so this is always safe to fire.
  const autoModeStatusQuery = useAutoModeStatus(jobId);
  const stopAutoMode = useStopAutoMode(jobId);
  // Eager (no `enabled` gate), unlike JobSettingsMenu's own lazy use of this
  // same hook -- the Full QC toggle's visibility (below) needs to be known
  // as soon as the page loads, not only once an unrelated popover opens.
  const jobSettingsQuery = useJobSettings(jobId);
  // Real bug, confirmed live (2026-10-19): useMutation's error/success state
  // is tied to this component's own mount lifecycle, not to jobId -- React
  // Router re-renders this page with a new jobId on normal in-app navigation
  // without unmounting it. Without this reset, a Stop (or Start) click that
  // genuinely failed on an EARLIER job keeps rendering its stale error on
  // every job viewed afterward, with no way for an operator to tell it's
  // not about the job currently on screen.
  useEffect(() => {
    startAutoMode.reset();
    stopAutoMode.reset();
    // Intentionally reacting to jobId alone -- startAutoMode/stopAutoMode are
    // new objects every render, so including them would re-run this on every
    // render instead of only when the job actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);
  // Auto Mode's backend loop owns Approve/Apply/Dismiss and the bulk Apply
  // Fixes action while a run is actually active — for any job, trial or
  // not. (Previously keyed off trial mode, which only ever covered the
  // trial-preconfigured-auto path.)
  const disableManualActions = autoModeStatusQuery.data?.autoStatus === 'running';
  // Loads once a run has produced at least one completed round (or is
  // actively running one) — for any job, not just a trial being reviewed
  // after the fact.
  const autoModeRoundHistoryQuery = useAutoModeRoundHistory(jobId, {
    enabled:
      autoModeStatusQuery.data?.autoStatus === 'running' ||
      (autoModeStatusQuery.data?.autoRoundsCompleted ?? 0) > 0,
    isRunning: autoModeStatusQuery.data?.autoStatus === 'running',
    // Also trims off any earlier Auto Mode run's rounds still returned by
    // the job-wide history endpoint — see useAutoModeRoundHistory's own doc
    // comment.
    completedRounds: autoModeStatusQuery.data?.autoRoundsCompleted ?? 0,
  });
  // Named separately so the autoModeProgressKey effect below can list a
  // plain, stable-looking identifier in its dependency array instead of a
  // member expression (react-hooks/exhaustive-deps wants the whole object
  // otherwise, which would re-run that effect on every query state change).
  const refetchAutoModeRoundHistory = autoModeRoundHistoryQuery.refetch;
  // Raw, unfiltered history (unlike the auto_loop-only query above) — feeds
  // PdfPhaseStepper's AI Analysis/Remediation phase durations. Always
  // enabled, not gated on Auto Mode. Polled while running -- see
  // useRemediationHistory's own doc comment for the staleness bug this
  // fixes (AI Analysis duration missing for a round's whole apply/reaudit
  // tail).
  const remediationHistoryQuery = useRemediationHistory(jobId, {
    isRunning: autoModeStatusQuery.data?.autoStatus === 'running',
  });
  const refetchRemediationHistory = remediationHistoryQuery.refetch;

  // State management
  const [auditResult, setAuditResult] = useState<PdfAuditResult | null>(null);
  // Seeds AutoModeStartControl's Cost Limit field below instead of its flat
  // $2 default. Gated on auditResult (not just jobId) -- CodeRabbit finding,
  // confirmed real: this page can mount and poll while the audit is still
  // running, and this query has no refetchInterval of its own, so firing it
  // on jobId alone would cache a stale "no audit yet" ($2, low-confidence)
  // result that never refreshes once the audit actually completes.
  const budgetEstimateQuery = useBudgetEstimate(jobId, { enabled: !!auditResult });
  const [isLoading, setIsLoading] = useState(true);
  const [isPolling, setIsPolling] = useState(false);
  // Supplementary data source for the polling screen below -- /pdf/job/:id/audit/result
  // (fetchAuditResult, the page's actual completion signal) returns almost nothing
  // while a job is still processing ({status, message, error} only), so this
  // mirrors ComparisonTrialWorkspacePage's pattern of also polling the generic
  // GET /jobs/:id via useJobPolling purely to drive PdfJobProgressPanel's filename
  // and step/timing detail. It does not affect completion detection, which stays
  // on fetchAuditResult/isPolling as before.
  const { data: pollJobData, startPolling: startJobDataPolling, stopPolling: stopJobDataPolling } = useJobPolling({
    interval: POLLING_INTERVAL_MS,
  });
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIssueId, setSelectedIssueId] = useState<string | undefined>();
  const [filters, setFilters] = useState<IssueFilters>(initialFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [isDownloading] = useState(false);
  const [isReScanning, setIsReScanning] = useState(false);
  // "Check Status" manually re-fetches the exact same thing the 5s poll
  // already does in the background, so clicking it while the audit is
  // genuinely still in-progress looks like nothing happened -- these give
  // the click its own visible, immediate confirmation independent of
  // whether the underlying status actually changed.
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [justCheckedStatus, setJustCheckedStatus] = useState(false);
  const [currentScanLevel, setCurrentScanLevel] = useState<ScanLevel>('basic');
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Structure Tag QC Review (gated by the Full QC toggle, see
  // jobSettingsQuery below) -- switches the center PdfPreviewPanel from its
  // normal issue-overlay view into a page-by-page structure-tag review
  // mode. Reuses this page's existing full-screen mode for the sustained
  // review session rather than a separate one.
  const [structureTagsMode, setStructureTagsMode] = useState(false);
  const [selectedStructureTagElementId, setSelectedStructureTagElementId] = useState<string | null>(null);
  const structureTagsQuery = useStructureTags(jobId, currentPage, { enabled: structureTagsMode });
  const retagStructureElement = useRetagStructureElement(jobId, currentPage);

  // AI analysis state
  const [aiSuggestions, setAiSuggestions] = useState<Map<string, AiAnalysis>>(new Map());
  // "Mark reviewed": issue codes with no AiAnalysis row at all (outside AI
  // dispatch coverage) -- an issue with no entry in aiSuggestions is only
  // reviewable when its code is in this set. Fixed/job-independent, per the
  // backend's own manualOnlyIssueCodes field.
  const [manualOnlyIssueCodes, setManualOnlyIssueCodes] = useState<Set<string>>(new Set());
  // A remediated file surviving in S3 storage — unlike aiSuggestions, this
  // isn't pruned when analyzeJob drops AiAnalysis rows for issues no longer
  // in the latest audit, so it stays true through Auto Mode's later rounds
  // even after every 'applied' suggestion for a since-fixed issue is gone.
  const [hasRemediatedFile, setHasRemediatedFile] = useState(false);
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiProgress, setAiProgress] = useState<{ analyzed: number; total: number } | null>(null);
  const [isRerunningAiAnalysis, setIsRerunningAiAnalysis] = useState(false);
  // isAnalyzingAi starts false and only reflects reality once the initial
  // fetchAiSuggestions() call resolves — without this, Re-run AI Analysis is
  // clickable during that brief loading window even if analysis is already
  // running server-side (e.g. the very first pass, still in flight).
  const [hasLoadedAiStatus, setHasLoadedAiStatus] = useState(false);
  // Session-only — resets on reload/revisit, never persisted server-side
  // (an explicit, deliberate scope limit: no per-tenant sticky preference).
  const [includeColorContrastFix, setIncludeColorContrastFix] = useState(false);
  // Same scope/lifetime as includeColorContrastFix above -- linkTextMode's
  // apply-to-pdf path only sets the Link annotation's own /Contents (the
  // accessible description screen readers announce), never the page's
  // visible link text, so it carries the same "additive, not a content
  // rewrite" risk profile that already justified color-contrast's own
  // re-run-only checkbox.
  const [includeLinkTextFix, setIncludeLinkTextFix] = useState(false);
  // Same scope/lifetime as the two above, but the opposite direction: the
  // tenant default for altTextMode is 'apply-to-pdf' (AI generates alt
  // text), so this checkbox exists to DOWNGRADE to guidance-only for one
  // re-run — the "this client supplies their own alt text" case — rather
  // than to promote a fix up to apply-to-pdf like the other two.
  const [useClientAltText, setUseClientAltText] = useState(false);
  const [aiStats, setAiStats] = useState<{
    gemini: { totalTokens: number; estimatedCostUsd: number };
    claude: { totalTokens: number; estimatedCostUsd: number };
    totalTokens: number;
    totalCostUsd: number;
    analyzedAt?: string;
  } | null>(null);
  const aiPollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Guards against an out-of-order poll response: fetchAiSuggestions polls
  // every 3s via setInterval regardless of whether the PREVIOUS call's
  // request has resolved yet, so on a slow/busy backend (e.g. a large
  // document's AI Analysis pass competing for the same DB rows) an older
  // request can resolve AFTER a newer one and silently overwrite fresher
  // state — including aiSuggestions — with a stale snapshot. Incremented at
  // the start of every call to hand out a unique, increasing id.
  const aiFetchRequestIdRef = useRef(0);
  // Highest requestId actually applied so far. A response is applied only if
  // its id is greater than this (monotonic), not if it equals the CURRENT
  // latest issued id — the latter would reject every response forever once
  // round-trips routinely exceed the 3s poll interval, since by the time any
  // response arrives a newer request has always already been issued.
  const aiFetchAppliedIdRef = useRef(0);
  // Kept in sync with jobId via an effect below so a response can be checked
  // against the CURRENTLY active job even if it was produced by a stale
  // closure (e.g. an interval started before jobId changed, that the
  // cleanup effect below has since raced to clear). Shared by every
  // response-application site that needs this guard (AI-analysis polling,
  // remediation-cycle lock polling) rather than one ref per concern.
  const activeJobIdRef = useRef<string | undefined>(undefined);
  const autoTagPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoTagFetchedJobRef = useRef<string | null>(null);
  // Separate from autoTagPollRef (auto-tag retry / post-remediation-status
  // polling) so a re-audit recovery poll never clobbers or gets clobbered by
  // those -- see handleReRunAuditForCurrentJob below.
  const reauditRecoveryPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Same monotonic-id guard as aiFetchRequestIdRef/aiFetchAppliedIdRef below —
  // fetchAutoTagStatus is now called both by the one-shot mount effect and by
  // Auto Mode's per-round progress effect, so two requests can be in flight
  // at once; without this, a slower earlier response resolving after a
  // faster later one would overwrite the fresher state it already applied.
  const autoTagFetchRequestIdRef = useRef(0);
  const autoTagFetchAppliedIdRef = useRef(0);

  // Auto-tag status state
  const [autoTagInfo, setAutoTagInfo] = useState<{
    status?: string;
    hasTaggingReport?: boolean;
    hasWordExport?: boolean;
    elementCounts?: Record<string, number> | null;
    adobeFlags?: Array<{ elementType?: string; page?: number; confidence?: string; reviewComment?: string }>;
    postRemediationStatus?: 'pending' | 'complete' | 'failed';
    postRemediationAudit?: { runAt: string; resolved: number; remaining: number; regressions: number; resolutionRate: number };
    postRemediationProgress?: {
      currentPage?: number;
      totalPages?: number;
      completedValidators?: number;
      totalValidators?: number;
      currentValidator?: string;
      updatedAt?: string;
    };
    structureTreeCompleteness?: { totalElements: number; semanticElements: number; isEmptyShell: boolean } | null;
    retagOutcome?: 'success' | 'failed-strip-bailed' | 'failed-retag-error' | null;
    comparisonTrialId?: string | null;
    remediationCycleInProgress?: boolean;
    remediationCycleLockedAt?: string | null;
    remediationCycleLockedBy?: string | null;
    remediationCycleSource?: RemediationCycleSource | null;
  } | null>(null);
  // Server-reported remediation-cycle lock, extracted from the same
  // /auto-tag/status response autoTagInfo already comes from (see
  // applyRemediationCycleLock below). Gates Apply All, single apply,
  // Re-run AI Analysis, and both re-audit actions — this is server truth,
  // so it stays correct regardless of what happened to any one client's own
  // request (a dropped connection no longer means a retry looks safe).
  const [remediationCycleLock, setRemediationCycleLock] = useState<{
    inProgress: boolean;
    lockedAt: string | null;
    lockedBy: string | null;
    source: RemediationCycleSource | null;
  }>({ inProgress: false, lockedAt: null, lockedBy: null, source: null });
  // Monotonic sequence for every /auto-tag/status request that feeds the
  // remediation-cycle lock, across every call site that fetches it
  // (refreshRemediationCycleLock, the periodic lock-poll effect,
  // fetchAutoTagStatus, handleRetryAutoTag's poll, handleManualFixReaudited,
  // pollPostRemediationStatus) -- stamped when a request is SENT (so
  // send-order, not arrival-order, is what's compared), checked when its
  // response is about to apply. applyRemediationCycleLock had no ordering
  // guard at all: an out-of-order response (sent earlier, arriving later
  // than a fresher one already applied) could silently overwrite correct
  // state with stale data -- confirmed live as one real cause of the
  // toolbar staying stuck disabled ("Applying AI fixes still in progress")
  // long after the server had actually finished.
  const lockRequestSeqRef = useRef(0);
  const lastAppliedLockSeqRef = useRef(0);
  // remediationCycleLock is a snapshot from /auto-tag/status — nothing
  // re-polls that endpoint while AI Analysis's own 3s poll (fetchAiSuggestions)
  // is what's actually running, so remediationCycleLock.inProgress can stay
  // stale/false for the entire span of an AI Analysis run (e.g. it just
  // started via Re-run AI Analysis, or was already in flight on page load
  // before the lock had been observed). isAnalyzingAi is that same run's own
  // live signal and doesn't have this gap, so every lock-gated action below
  // ORs it in rather than trusting remediationCycleLock.inProgress alone —
  // otherwise those actions stay clickable during AI Analysis and 409
  // (REMEDIATION_CYCLE_IN_PROGRESS, source 'analyze_job') on click.
  const remediationCycleActive = remediationCycleLock.inProgress || isAnalyzingAi;
  const remediationCycleActiveSource: RemediationCycleSource | null =
    remediationCycleLock.source ?? (isAnalyzingAi ? 'analyze_job' : null);
  // Bumped after a local action succeeds via a path RemediationHistoryCard's
  // own lock-transition detection can't see (upload/current-file re-audit
  // are awaited directly — their one request/response IS the whole cycle,
  // so no intermediate poll ever observes it as "in progress"; single-apply
  // doesn't touch the lock at all; a fast apply-all can finish before the
  // first 5s poll tick).
  const [historyRefreshTrigger, setHistoryRefreshTrigger] = useState(0);
  const bumpHistoryRefreshTrigger = useCallback(() => setHistoryRefreshTrigger(t => t + 1), []);

  // requestJobId is the jobId a caller's closure captured at request time —
  // compared against the LIVE activeJobIdRef so a response for a job the
  // user has since navigated away from (jobId changed without a remount)
  // can't overwrite the current job's lock state. Every call site below
  // passes its own closure's `jobId`, which freezes at the value current
  // when that closure was created.
  const applyRemediationCycleLock = useCallback((requestJobId: string, info: {
    remediationCycleInProgress?: boolean;
    remediationCycleLockedAt?: string | null;
    remediationCycleLockedBy?: string | null;
    remediationCycleSource?: RemediationCycleSource | null;
  } | undefined, seq?: number) => {
    if (requestJobId !== activeJobIdRef.current) return;
    // A response whose own request was sent BEFORE one that already
    // applied is stale, regardless of which one's response arrived first
    // -- ignore it rather than let it overwrite fresher, correct state.
    // Callers that don't participate in the shared sequence (seq
    // omitted) always apply, same as before this guard existed.
    if (seq !== undefined) {
      if (seq < lastAppliedLockSeqRef.current) return;
      lastAppliedLockSeqRef.current = seq;
    }
    setRemediationCycleLock({
      inProgress: info?.remediationCycleInProgress ?? false,
      lockedAt: info?.remediationCycleLockedAt ?? null,
      lockedBy: info?.remediationCycleLockedBy ?? null,
      source: info?.remediationCycleSource ?? null,
    });
  }, []);

  // On-demand refresh used after any of the 5 lock-gated actions errors:
  // rather than a client-side guess at how long to block a retry (the old
  // approach), ask the server what's actually true right now and gate the
  // retry on that. Retries with backoff instead of a single silent
  // attempt -- the single-shot version's own comment here previously
  // claimed "the next regular poll will pick it up", but that poll (the
  // effect right below) only ever runs while remediationCycleLock.inProgress
  // is ALREADY true, which this call is specifically trying to establish
  // in the first place right after an error. A connectivity blip that
  // outlasted one request previously left nothing scheduled to ever
  // re-check at all -- confirmed live: the toolbar stayed stuck disabled
  // until a full page reload even though the server had actually finished
  // the apply and its own post-fix re-audit successfully.
  const refreshRemediationCycleLock = useCallback(async () => {
    if (!jobId) return;
    const requestJobId = jobId;
    const RETRY_DELAYS_MS = [0, 2000, 5000];
    for (const delay of RETRY_DELAYS_MS) {
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      if (!isMountedRef.current || requestJobId !== activeJobIdRef.current) return;
      const lockSeq = ++lockRequestSeqRef.current;
      try {
        const res = await api.get(`/pdf/${encodeURIComponent(requestJobId)}/auto-tag/status`);
        if (!isMountedRef.current) return;
        applyRemediationCycleLock(requestJobId, res.data.data, lockSeq);
        return;
      } catch {
        // Try the next delay; the loop falling through after the last one
        // leaves the lock as its last-known state, same as before this
        // retry loop existed.
      }
    }
  }, [jobId, applyRemediationCycleLock]);

  // Nothing else in this file polls purely because "the lock is still
  // held" — the other intervals below are all driven by a LOCAL action
  // (retrying auto-tag, a just-finished Apply All), not by lock state
  // itself. Without this, a lock acquired by something else entirely (the
  // page loading mid-cycle, another client, or a 409/error re-poll that
  // still shows it active) would leave every gated control disabled until
  // the user manually reloads, since nothing would ever notice it clear.
  useEffect(() => {
    if (!jobId || !remediationCycleLock.inProgress) return;
    const requestJobId = jobId;
    const interval = setInterval(async () => {
      const lockSeq = ++lockRequestSeqRef.current;
      try {
        const res = await api.get(`/pdf/${encodeURIComponent(requestJobId)}/auto-tag/status`);
        if (!isMountedRef.current) return;
        applyRemediationCycleLock(requestJobId, res.data.data, lockSeq);
      } catch {
        // Transient — try again next tick.
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [jobId, remediationCycleLock.inProgress, applyRemediationCycleLock]);

  // Tracked independently of autoTagInfo (not nested inside it) so a
  // just-submitted total is never lost: it can be set before autoTagInfo's
  // first fetch resolves (prev would otherwise be null), and reconciled via
  // Math.max against every subsequent /auto-tag/status response — for a
  // given job the total only ever grows, so the max of any two reads is
  // always the true value, with no risk of a slower in-flight GET stomping
  // a fresher submission. Explicitly reset on jobId change (below) since,
  // unlike this page's other per-job state (which self-corrects via plain
  // overwrite on the next fetch), Math.max would otherwise let a previous
  // job's leftover total incorrectly clamp a new job's lower one.
  const [manualRemediationMs, setManualRemediationMs] = useState(0);
  // Same independent-state, reconciled-via-latestTimestamp treatment as
  // manualRemediationMs above, and for the same reason: nesting this in
  // autoTagInfo would silently drop a just-logged timestamp whenever
  // autoTagInfo was still null, and a slower in-flight status fetch could
  // overwrite a fresher one. Updated both from /auto-tag/status responses
  // (once ninja-backend PR #499 ships manualRemediationLastLoggedAt there)
  // and immediately from ManualRemediationTimeLog's own POST response, so
  // the guided remediation checklist's step 7 doesn't wait on the next poll.
  const [manualRemediationLastLoggedAt, setManualRemediationLastLoggedAt] = useState<string | undefined>(undefined);
  useEffect(() => {
    setManualRemediationLastLoggedAt(undefined);
  }, [jobId]);
  useEffect(() => {
    setManualRemediationMs(0);
  }, [jobId]);
  const [isRetryingAutoTag, setIsRetryingAutoTag] = useState(false);
  const [isReRunningAudit, setIsReRunningAudit] = useState(false);
  // Full comparison from the most recent manual reaudit (Re-run Audit, or
  // VerifyManualFixesCard's Upload Fixed PDF) -- both endpoints already
  // return this in their own response; PdfStatsCards' regressions
  // drill-down (R02-F01) uses it when it's still fresh (see
  // RegressionsDrilldown's own doc comment).
  const [manualReauditDetail, setManualReauditDetail] = useState<ReauditComparisonResult | null>(null);
  // When manualReauditDetail above was captured -- lets the drill-down tell
  // a still-current snapshot apart from one a later reaudit has superseded,
  // without relying on aggregate counts happening to differ (see
  // RegressionsDrilldown's own doc comment).
  const [manualReauditDetailCapturedAt, setManualReauditDetailCapturedAt] = useState<string | null>(null);
  // This page instance is reused across job navigations (no key={jobId} on
  // the route) -- without this, a manual reaudit captured for the
  // previously-viewed job would keep being shown (and could even pass
  // RegressionsDrilldown's freshness check) after navigating to a
  // different job whose own history simply doesn't happen to have a later
  // completedAt.
  useEffect(() => {
    setManualReauditDetail(null);
    setManualReauditDetailCapturedAt(null);
  }, [jobId]);
  const [showPacReport, setShowPacReport] = useState(false);
  const [showAcrobatReport, setShowAcrobatReport] = useState(false);
  const [showCertification, setShowCertification] = useState(false);
  const [showAccessibleEpub, setShowAccessibleEpub] = useState(false);
  const [showApplyAllPanel, setShowApplyAllPanel] = useState(false);
  const [showApplyFailureReport, setShowApplyFailureReport] = useState(false);
  const [showHandoffNoteModal, setShowHandoffNoteModal] = useState(false);
  const [showQcNotes, setShowQcNotes] = useState(false);
  const [showFiguresReview, setShowFiguresReview] = useState(false);
  const [flaggedStructureTagElement, setFlaggedStructureTagElement] = useState<StructureTagElement | null>(null);
  // Lifted from ApplyAllSuggestionsPanel's own mutation (via onPendingChange)
  // — the panel owns the mutation, but the live-progress SSE connection
  // below needs to span both that step and Auto Mode's own apply step, so
  // it lives at the page level instead of duplicating it in each place.
  const [isApplyAllPending, setIsApplyAllPending] = useState(false);
  // Purely additive progress indicator (see useApplyProgress's own doc
  // comment) — enabled while either apply path is actually running;
  // existing polling remains authoritative regardless of whether this ever
  // connects.
  const applyProgress = useApplyProgress(jobId, {
    enabled: isApplyAllPending || autoModeStatusQuery.data?.autoStatus === 'running',
  });

  // Guided remediation checklist state — aiAnalysisStatus/guidanceAcknowledgment
  // ride on the existing AI-analysis fetch; jobFlags needs one extra lookup
  // since acrGenerated/pacReportGenerated/lastReauditAt only live on job.output.
  const [aiAnalysisStatus, setAiAnalysisStatus] = useState<string | null>(null);
  const [guidanceAcknowledgment, setGuidanceAcknowledgment] = useState<GuidanceAcknowledgment | null>(null);
  const [jobFlags, setJobFlags] = useState<{ acrGenerated: boolean; pacReportGenerated: boolean; lastReauditAt?: string } | null>(null);
  const jobFlagsFetchedRef = useRef<string | null>(null);

  // Tenant-level override for whether Compliance needs a generated ACR, in
  // addition to the PAC Report, to show done (defaults to true — the
  // pre-existing, pre-toggle behavior — until this loads). Fetched once
  // per page load, not per job, same pattern EPUBUploader uses for its own
  // one-off workflow-config fetch.
  const [acrRequiredForCompliance, setAcrRequiredForCompliance] = useState(true);
  useEffect(() => {
    let cancelled = false;
    tenantConfigService.getComplianceConfig()
      .then((cfg) => { if (!cancelled) setAcrRequiredForCompliance(cfg.acrRequired); })
      .catch((error) => console.error('[PdfAuditResultsPage] Failed to fetch compliance config:', error));
    return () => { cancelled = true; };
  }, []);

  // Counts driving the "Apply All Approved" bulk action — only apply-to-pdf
  // suggestions are eligible; guidance-only/auto-resolve ones have nothing to apply.
  const eligibleForApplyAll = useMemo(
    () => Array.from(aiSuggestions.values())
      .filter(s => s.applyMode === 'apply-to-pdf' && s.status === 'approved').length,
    [aiSuggestions]
  );
  const pendingEligible = useMemo(
    () => Array.from(aiSuggestions.values())
      .filter(s => s.applyMode === 'apply-to-pdf' && s.status === 'pending').length,
    [aiSuggestions]
  );
  // Mirrors RemediationChecklist's own pendingGuidance memo — feeds
  // PdfPhaseStepper's Verification phase, computed independently here since
  // the checklist doesn't expose it as a prop.
  const pendingGuidanceCount = useMemo(
    () => Array.from(aiSuggestions.values())
      .filter(s => s.status === 'pending' && s.applyMode === 'guidance-only').length,
    [aiSuggestions]
  );

  const phases = useMemo(() => derivePhases({
    auditResult: auditResult ? { createdAt: auditResult.createdAt, completedAt: auditResult.completedAt } : null,
    aiAnalysisStatus,
    aiAnalyzedAt: aiStats?.analyzedAt,
    remediationHistory: remediationHistoryQuery.data ?? [],
    autoModeStatus: autoModeStatusQuery.data,
    remediationCycleActive,
    remediationCycleSource: remediationCycleActiveSource,
    postRemediationStatus: autoTagInfo?.postRemediationStatus,
    lastVerifiedAt: latestTimestamp(autoTagInfo?.postRemediationAudit?.runAt, jobFlags?.lastReauditAt) ?? null,
    pendingGuidanceCount,
    guidanceAcknowledgment,
    acrGenerated: jobFlags?.acrGenerated ?? false,
    pacReportGenerated: jobFlags?.pacReportGenerated ?? false,
    acrRequiredForCompliance,
  }), [
    auditResult, aiAnalysisStatus, aiStats?.analyzedAt, remediationHistoryQuery.data, autoModeStatusQuery.data,
    remediationCycleActive, remediationCycleActiveSource, autoTagInfo?.postRemediationStatus,
    autoTagInfo?.postRemediationAudit?.runAt, jobFlags?.lastReauditAt, pendingGuidanceCount, guidanceAcknowledgment,
    jobFlags?.acrGenerated, jobFlags?.pacReportGenerated, acrRequiredForCompliance,
  ]);

  const currentRoundPhase = useMemo(() => {
    if (!autoModeStatusQuery.data) return null;
    return deriveCurrentRoundPhase(
      autoModeStatusQuery.data,
      remediationHistoryQuery.data ?? [],
      autoModeRoundHistoryQuery.data ?? [],
    );
  }, [autoModeStatusQuery.data, remediationHistoryQuery.data, autoModeRoundHistoryQuery.data]);

  // Fetch audit result
  const fetchAuditResult = useCallback(async () => {
    // Validate jobId to prevent path traversal attacks
    if (!validateJobId(jobId)) {
      if (isMountedRef.current) {
        setError('Invalid job ID');
        setIsLoading(false);
      }
      return;
    }

    try {
      // encodeURIComponent provides defense-in-depth despite regex validation
      const response = await api.get(`/pdf/job/${encodeURIComponent(jobId)}/audit/result`);
      const data = response.data.data || response.data;

      // Only update state if component is still mounted
      if (!isMountedRef.current) return;

      // Check if still processing (case-insensitive to handle backend uppercase values)
      const statusLower = typeof data.status === 'string' ? data.status.toLowerCase() : '';
      if (statusLower === 'processing' || statusLower === 'pending' || statusLower === 'queued') {
        setIsPolling(true);
        setIsLoading(false);
        return;
      }

      // Check if failed. The backend now includes the real failure reason
      // (job.error) here -- previously this always showed a generic
      // "Audit failed. Please try again." with no way to tell a genuine bug
      // apart from e.g. a file exceeding a size limit (real incident,
      // 2026-09-25: this hid "PDF file exceeds maximum size of 500MB").
      if (statusLower === 'failed') {
        const failureData = data as { error?: string | null; message?: string };
        setError(failureData.error || failureData.message || 'Audit failed. Please try again.');
        setIsLoading(false);
        setIsPolling(false);
        return;
      }

      setAuditResult(data as PdfAuditResult);
      // Extract scan level from output metadata (default to 'basic' if not specified)
      const resultData = data as PdfAuditResult & { scanLevel?: string };
      setCurrentScanLevel(isScanLevel(resultData.scanLevel) ? resultData.scanLevel : 'basic');
      setIsLoading(false);
      setIsPolling(false);
      setIsReScanning(false);
      setError(null);
    } catch (err) {
      // Only update state if component is still mounted
      if (!isMountedRef.current) return;

      setError(getErrorMessage(err) || 'Failed to load audit results');
      setIsLoading(false);
      setIsPolling(false);
    }
  }, [jobId]);

  // "Check Status" button's own click handler -- see isCheckingStatus's doc
  // comment above for why this exists separately from fetchAuditResult
  // itself (which the 5s background poll also calls, silently).
  const handleCheckStatusClick = useCallback(async () => {
    setJustCheckedStatus(false);
    setIsCheckingStatus(true);
    await fetchAuditResult();
    if (isMountedRef.current) {
      setIsCheckingStatus(false);
      setJustCheckedStatus(true);
    }
  }, [fetchAuditResult]);

  // Flashes the "Checked just now" confirmation for a few seconds rather
  // than leaving it up indefinitely, where it would go stale and read as a
  // false claim about when the check actually happened.
  useEffect(() => {
    if (!justCheckedStatus) return;
    const timer = setTimeout(() => setJustCheckedStatus(false), 4000);
    return () => clearTimeout(timer);
  }, [justCheckedStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Initial load
  useEffect(() => {
    fetchAuditResult();
  }, [fetchAuditResult]);

  // Polling for processing jobs
  useEffect(() => {
    if (!isPolling) return;

    const pollInterval = setInterval(() => {
      fetchAuditResult();
    }, POLLING_INTERVAL_MS);

    return () => clearInterval(pollInterval);
  }, [isPolling, fetchAuditResult]);

  // Mirrors the poll above against the richer GET /jobs/:id (see pollJobData
  // declaration) purely so the polling screen has filename/step/timing detail
  // to show -- stopped as soon as isPolling flips false so it doesn't keep
  // hitting /jobs/:id after the real result has already loaded.
  useEffect(() => {
    if (!isPolling || !jobId) {
      stopJobDataPolling();
      return;
    }
    startJobDataPolling(jobId);
  }, [isPolling, jobId, startJobDataPolling, stopJobDataPolling]);

  // Build issues by page map
  const issuesByPage = useMemo(() => {
    if (!auditResult || !auditResult.issues) return new Map<number, PdfAuditIssue[]>();

    const map = new Map<number, PdfAuditIssue[]>();
    auditResult.issues.forEach((issue) => {
      // Skip issues without a valid page number
      if (!issue.pageNumber || issue.pageNumber < 1) return;

      const page = issue.pageNumber;
      if (!map.has(page)) {
        map.set(page, []);
      }
      map.get(page)!.push(issue);
    });
    return map;
  }, [auditResult]);

  // Compute global sequential issue numbers — stable across filter changes
  // Order: page ascending → severity weight descending → original array index
  const issueNumberMap = useMemo(() => {
    if (!auditResult || !auditResult.issues) return new Map<string, number>();
    const SEVERITY_WEIGHT: Record<string, number> = { critical: 4, serious: 3, moderate: 2, minor: 1 };
    const sorted = auditResult.issues
      .map((issue, originalIndex) => ({ issue, originalIndex }))
      .sort((a, b) => {
        const pageDiff = (a.issue.pageNumber ?? 0) - (b.issue.pageNumber ?? 0);
        if (pageDiff !== 0) return pageDiff;
        const weightDiff = (SEVERITY_WEIGHT[b.issue.severity] ?? 0) - (SEVERITY_WEIGHT[a.issue.severity] ?? 0);
        if (weightDiff !== 0) return weightDiff;
        return a.originalIndex - b.originalIndex;
      });
    const map = new Map<string, number>();
    sorted.forEach(({ issue }, idx) => map.set(issue.id, idx + 1));
    return map;
  }, [auditResult]);

  // QC brief Theme A (internal 2026-11-23 QC brief): issue.id
  // is a per-run sequential counter that can be reused by a different finding
  // on the next audit, so a suggestion keyed by the old id can be stale.
  // Defense-in-depth on top of the backend's own stale-row clearing
  // (clearStaleRowForReusedId): only trust the id-based lookup when both
  // sides' fingerprints are present and actually agree; a missing fingerprint
  // on either side (pre-migration data) falls back to trusting the id match.
  const getSuggestionForIssue = useCallback(
    (issue: PdfAuditIssue): AiAnalysis | undefined => {
      const suggestion = aiSuggestions.get(issue.id);
      if (!suggestion) return undefined;
      if (suggestion.issueFingerprint != null && issue.fingerprint != null && suggestion.issueFingerprint !== issue.fingerprint) {
        return undefined;
      }
      return suggestion;
    },
    [aiSuggestions]
  );

  // "Mark reviewed": whether an issue may be marked reviewed, read from the
  // backend only -- never derived from applyMode/requiresManualReview here.
  // A suggestion row carries its own canReview; an issue with no row at all
  // (outside AI dispatch coverage) falls back to manualOnlyIssueCodes.
  const getCanReviewForIssue = useCallback(
    (issue: PdfAuditIssue, suggestion: AiAnalysis | undefined): boolean => {
      if (suggestion) return suggestion.canReview === true;
      const code = issue.ruleId || (issue as unknown as { code?: string }).code;
      return !!code && manualOnlyIssueCodes.has(code);
    },
    [manualOnlyIssueCodes]
  );

  // Filter issues
  const filteredIssues = useMemo(() => {
    if (!auditResult || !auditResult.issues) return [];

    let issues = [...auditResult.issues];

    // Filter by severity
    if (filters.severity !== 'all') {
      issues = issues.filter((issue) => issue.severity === filters.severity);
    }

    // Filter by WCAG criterion
    if (filters.wcagCriterion !== 'all') {
      issues = issues.filter(
        (issue) => issue.wcagCriteria?.includes(filters.wcagCriterion)
      );
    }

    // Filter by Matterhorn category
    if (filters.matterhornCategory !== 'all') {
      issues = issues.filter((issue) => {
        const checkpoint = getMatterhornCheckpoint(issue);
        return checkpoint?.startsWith(filters.matterhornCategory);
      });
    }

    // Filter by category (multi-select)
    if (filters.categories.size > 0) {
      issues = issues.filter((issue) => {
        const category = normalizeCategory((issue as PdfAuditIssue & { category?: string }).category);
        return category ? filters.categories.has(category) : false;
      });
    }

    // Filter by AI action
    if (filters.aiAction !== 'all') {
      issues = issues.filter((issue) => {
        const suggestion = getSuggestionForIssue(issue);
        switch (filters.aiAction) {
          case 'fixable':
            return suggestion?.applyMode === 'apply-to-pdf' &&
              (suggestion.status === 'pending' || suggestion.status === 'approved');
          case 'guidance-only':
            // Mutually exclusive with 'reviewed' -- a reviewed guidance-only
            // issue has moved into that bucket instead.
            return suggestion?.applyMode === 'guidance-only' && !suggestion.reviewedAt;
          case 'applied':
            return suggestion?.status === 'applied';
          case 'rejected':
            return suggestion?.status === 'rejected';
          case 'failed':
            return suggestion?.status === 'failed';
          case 'reviewed':
            return !!suggestion?.reviewedAt;
          default:
            return true;
        }
      });
    }

    // Filter by page number
    if (filters.pageNumber !== 'all') {
      issues = issues.filter((issue) => issue.pageNumber === filters.pageNumber);
    }

    // Filter by search text
    if (filters.searchText.trim()) {
      const searchLower = filters.searchText.toLowerCase();
      issues = issues.filter(
        (issue) =>
          issue.message.toLowerCase().includes(searchLower) ||
          issue.description.toLowerCase().includes(searchLower) ||
          issue.ruleId.toLowerCase().includes(searchLower)
      );
    }

    // Filter by Matterhorn mapping only
    if (filters.showMatterhornOnly) {
      issues = issues.filter(isMatterhornIssue);
    }

    return issues;
  }, [auditResult, filters, getSuggestionForIssue]);

  // Count Matterhorn-related issues (shared classifier — keeps this count in
  // sync with PdfStatsCards, which consumes the same function)
  const matterhornIssueCount = useMemo(() => {
    if (!auditResult || !auditResult.issues) return 0;
    return auditResult.issues.filter(isMatterhornIssue).length;
  }, [auditResult]);

  // Get unique WCAG criteria
  const uniqueWcagCriteria = useMemo(() => {
    if (!auditResult || !auditResult.issues) return [];
    const criteria = new Set<string>();
    auditResult.issues.forEach((issue) => {
      issue.wcagCriteria?.forEach((c) => criteria.add(c));
    });
    return Array.from(criteria).sort();
  }, [auditResult]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!auditResult?.issues) return counts;
    for (const issue of auditResult.issues) {
      const category = normalizeCategory((issue as PdfAuditIssue & { category?: string }).category);
      if (!category) continue;
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return counts;
  }, [auditResult]);

  // Mirrors the "fixable" definition used in the filteredIssues filter logic
  // below — keep both in sync if that logic ever changes.
  const aiActionCounts = useMemo(() => {
    let fixable = 0, guidanceOnly = 0, applied = 0, rejected = 0, failed = 0, reviewed = 0;
    for (const suggestion of aiSuggestions.values()) {
      if (suggestion.applyMode === 'apply-to-pdf' && (suggestion.status === 'pending' || suggestion.status === 'approved')) {
        fixable++;
      }
      // Mutually exclusive with 'reviewed' -- see the matching filteredIssues case.
      if (suggestion.applyMode === 'guidance-only' && !suggestion.reviewedAt) guidanceOnly++;
      if (suggestion.status === 'applied') applied++;
      if (suggestion.status === 'rejected') rejected++;
      if (suggestion.status === 'failed') failed++;
      if (suggestion.reviewedAt) reviewed++;
    }
    return { fixable, guidanceOnly, applied, rejected, failed, reviewed };
  }, [aiSuggestions]);

  // Handlers
  const handlePageChange = useCallback((page: number) => {
    setCurrentPage(page);
    setSelectedStructureTagElementId(null);
  }, []);

  const handleStructureTagChange = useCallback((element: StructureTagElement, newTag: string) => {
    retagStructureElement.mutate(
      { elementId: element.elementId, newTag },
      { onError: (err) => toast.error(getErrorMessage(err) || 'Failed to change structure tag') }
    );
  }, [retagStructureElement]);

  const scrollToIssueCard = useCallback((issueId: string) => {
    document.getElementById(`issue-card-${issueId}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const handleIssueSelect = useCallback((issue: PdfAuditIssue) => {
    setSelectedIssueId(issue.id);
    if (issue.pageNumber && issue.pageNumber !== currentPage) {
      setCurrentPage(issue.pageNumber);
    }
    scrollToIssueCard(issue.id);
  }, [currentPage, scrollToIssueCard]);

  const handlePageClick = useCallback((pageNumber: number) => {
    setCurrentPage(pageNumber);
    // Select first issue on that page
    const pageIssues = issuesByPage.get(pageNumber);
    if (pageIssues && pageIssues.length > 0) {
      setSelectedIssueId(pageIssues[0].id);
    }
  }, [issuesByPage]);

  const handleViewAutoTagReport = useCallback(async () => {
    if (!jobId) return;
    try {
      const res = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-tag/report`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      toast.error('Failed to open report');
    }
  }, [jobId]);

  const handleMatterhornCheckpointClick = useCallback((checkpointId: string) => {
    // Filter to show issues for this checkpoint
    setFilters((prev) => ({
      ...prev,
      matterhornCategory: checkpointId.substring(0, 2), // Extract category (e.g., "01" from "01-003")
    }));
    setShowFilters(true);
  }, []);

  // Fetch AI suggestions and update state
  const fetchAiSuggestions = useCallback(async () => {
    if (!jobId) return;
    const requestId = ++aiFetchRequestIdRef.current;
    const requestJobId = jobId;
    try {
      const res = await api.get<{
        data: {
          suggestions: AiAnalysis[];
          analyzed: number;
          total: number;
          status: string;
          stats?: {
            gemini: { totalTokens: number; estimatedCostUsd: number };
            claude: { totalTokens: number; estimatedCostUsd: number };
            totalTokens: number;
            totalCostUsd: number;
            analyzedAt?: string;
          } | null;
          guidanceAcknowledgment?: GuidanceAcknowledgment | null;
          hasRemediatedFile?: boolean;
          /** "Mark reviewed": fixed, job-independent list of issue codes that never get an AiAnalysis row at all. */
          manualOnlyIssueCodes?: string[];
        };
      }>(`/pdf/${encodeURIComponent(jobId)}/ai-analysis`);
      const { suggestions, analyzed, total, status, stats, guidanceAcknowledgment: ack, hasRemediatedFile: remediatedFileExists, manualOnlyIssueCodes: manualOnlyCodes } = res.data.data;
      const map = new Map<string, AiAnalysis>();
      suggestions.forEach((s) => map.set(s.issueId, s));
      // Discard a response that is either stale (an older request resolving
      // after a newer one already applied — the reported bug where the
      // checklist briefly showed contradictory step badges) or for a job the
      // user has since navigated away from (activeJobIdRef tracks the
      // CURRENT jobId, which a stale closure's own `jobId` cannot).
      if (
        isMountedRef.current &&
        requestJobId === activeJobIdRef.current &&
        requestId > aiFetchAppliedIdRef.current
      ) {
        aiFetchAppliedIdRef.current = requestId;
        setAiSuggestions(map);
        setAiProgress({ analyzed, total });
        setAiAnalysisStatus(status);
        setGuidanceAcknowledgment(ack ?? null);
        setHasRemediatedFile(remediatedFileExists ?? false);
        setManualOnlyIssueCodes(new Set(manualOnlyCodes ?? []));
        setHasLoadedAiStatus(true);
        if (stats) setAiStats(stats);
        if (status === 'complete') {
          setIsAnalyzingAi(false);
          if (aiPollingRef.current) {
            clearInterval(aiPollingRef.current);
            aiPollingRef.current = null;
          }
        } else if (status === 'error' || status === 'failed') {
          // Terminal failure — stop polling so we don't loop forever
          setIsAnalyzingAi(false);
          if (aiPollingRef.current) {
            clearInterval(aiPollingRef.current);
            aiPollingRef.current = null;
          }
        } else if ((status === 'processing' || status === 'pending') && !aiPollingRef.current) {
          // AI analysis is queued ('pending') or running ('processing') in the
          // background — start polling so suggestions appear without a manual refresh.
          setIsAnalyzingAi(true);
          aiPollingRef.current = setInterval(fetchAiSuggestions, 3000);
        }
      }
    } catch {
      // Non-fatal — silently ignore fetch errors during polling, but still
      // unblock the button rather than leaving it disabled forever on a
      // transient failure of the initial load. Setting this true is
      // idempotent, so no ordering guard is needed here — only the jobId
      // check, so a failure for an abandoned job can't affect the current one.
      if (isMountedRef.current && requestJobId === activeJobIdRef.current) setHasLoadedAiStatus(true);
    }
  }, [jobId]);

  const handleRerunAiAnalysis = useCallback(async () => {
    if (!jobId || remediationCycleLock.inProgress) return;
    setIsRerunningAiAnalysis(true);
    try {
      const overrides: AiRemediationOverrides = {
        ...(includeColorContrastFix ? { colorContrastMode: 'apply-to-pdf' as const } : {}),
        ...(includeLinkTextFix ? { linkTextMode: 'apply-to-pdf' as const } : {}),
        ...(useClientAltText ? { altTextMode: 'guidance-only' as const } : {}),
      };
      const activeFixLabels = [
        includeColorContrastFix && 'color-contrast',
        includeLinkTextFix && 'link-text',
        useClientAltText && 'client alt text',
      ].filter((v): v is string => typeof v === 'string');

      await triggerAiAnalysis(jobId, Object.keys(overrides).length > 0 ? overrides : undefined);
      toast.success(
        activeFixLabels.length > 0
          ? `Re-running AI analysis with ${activeFixLabels.join(' + ')} auto-fix…`
          : 'Re-running AI analysis…'
      );
      setIsAnalyzingAi(true);
      if (!aiPollingRef.current) {
        aiPollingRef.current = setInterval(fetchAiSuggestions, 3000);
      }
    } catch (err) {
      // Re-run AI analysis holds the remediation-cycle lock for its entire
      // run (can be minutes on large documents) — refreshRemediationCycleLock
      // below picks that up and other actions correctly stay disabled for
      // that whole span, not just this button.
      const lockDetails = getRemediationCycleLockDetails(err);
      if (lockDetails) {
        toast('A remediation cycle is already in progress. This page will update automatically.');
      } else {
        toast.error(getErrorMessage(err) || 'Failed to start AI re-analysis');
      }
      await refreshRemediationCycleLock();
    } finally {
      setIsRerunningAiAnalysis(false);
    }
  }, [jobId, includeColorContrastFix, includeLinkTextFix, useClientAltText, fetchAiSuggestions, remediationCycleLock.inProgress, refreshRemediationCycleLock]);

  // Keep activeJobIdRef in sync with jobId, and stop any AI-analysis
  // polling interval left over from a previous jobId before it can run
  // fetchAiSuggestions again with a stale closure. Declared before the
  // "load on mount" effect below so its cleanup (for the OLD jobId) runs
  // before that effect re-fires fetchAiSuggestions for the NEW jobId.
  //
  // Also resets aiSuggestions/hasRemediatedFile here: the route
  // (/pdf/audit/:jobId) has no key={jobId}, so navigating between jobs
  // reuses this same component instance rather than remounting it. Without
  // this reset, the PREVIOUS job's suggestions/remediated-file state would
  // stay visible — and could show the Download AI-Fixed PDF button for a
  // job that hasn't actually been checked yet — until this job's own
  // fetchAiSuggestions resolves.
  useEffect(() => {
    activeJobIdRef.current = jobId;
    setAiSuggestions(new Map());
    setHasRemediatedFile(false);
    return () => {
      if (aiPollingRef.current) {
        clearInterval(aiPollingRef.current);
        aiPollingRef.current = null;
      }
    };
  }, [jobId]);

  // Load existing AI suggestions on mount (in case analysis was already run)
  useEffect(() => {
    if (jobId && auditResult) {
      fetchAiSuggestions();
    }
  }, [jobId, auditResult, fetchAiSuggestions]);

  // Cleanup polling intervals on unmount
  useEffect(() => {
    return () => {
      if (aiPollingRef.current) clearInterval(aiPollingRef.current);
      if (autoTagPollRef.current) clearInterval(autoTagPollRef.current);
    };
  }, []);

  // Merge a terminal auto-tag outcome into auditResult so the header badge
  // reflects the latest result. Skipped while status is 'processing' so the
  // badge keeps showing the previous outcome instead of flickering away
  // mid-retry (the stats card already shows a dedicated in-progress state).
  const applyAutoTagStatus = useCallback((info: {
    status?: string;
    taggerSource?: string | null;
    error?: string | null;
    skipReason?: string | null;
  } | undefined) => {
    if (!info || info.status === 'processing') return;
    setAuditResult(prev => prev ? {
      ...prev,
      autoTagStatus: (info.status as PdfAuditResult['autoTagStatus']) ?? prev.autoTagStatus,
      taggerSource: (info.taggerSource as PdfAuditResult['taggerSource']) ?? prev.taggerSource,
      autoTagError: info.error ?? prev.autoTagError,
      autoTagSkipReason: (info.skipReason as PdfAuditResult['autoTagSkipReason']) ?? prev.autoTagSkipReason,
    } : prev);
  }, []);

  // Fetches /auto-tag/status and merges the result everywhere it's consumed
  // (autoTagInfo, the header badge, the remediation-cycle lock, manual-time
  // totals). Used both for the one-shot mount fetch below and by Auto Mode's
  // own progress effect, which needs this re-run every round — otherwise
  // postRemediationStatus/postRemediationAudit go stale and Remediation
  // Checklist steps 4-7 never advance while auto mode runs unattended.
  const fetchAutoTagStatus = useCallback(async () => {
    if (!jobId) return;
    const requestId = ++autoTagFetchRequestIdRef.current;
    const requestJobId = jobId;
    const lockSeq = ++lockRequestSeqRef.current;
    try {
      const res = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-tag/status`);
      const info = res.data.data;
      // Discard a response that is either stale (an older request resolving
      // after a newer one already applied) or for a job the user has since
      // navigated away from — same guard as fetchAiSuggestions above.
      if (
        isMountedRef.current &&
        requestJobId === activeJobIdRef.current &&
        requestId > autoTagFetchAppliedIdRef.current
      ) {
        autoTagFetchAppliedIdRef.current = requestId;
        setAutoTagInfo(info);
        applyAutoTagStatus(info);
        applyRemediationCycleLock(jobId, info, lockSeq);
        setManualRemediationMs(prev => Math.max(prev, info?.manualRemediationMs ?? 0));
        setManualRemediationLastLoggedAt(prev => latestTimestamp(prev, info?.manualRemediationLastLoggedAt));
      }
    } catch {
      autoTagFetchedJobRef.current = null; // allow retry if the fetch itself failed
    }
  }, [jobId, applyAutoTagStatus, applyRemediationCycleLock]);

  // Fetch auto-tag status after audit result loads
  useEffect(() => {
    if (!jobId || !auditResult || autoTagFetchedJobRef.current === jobId) return;
    autoTagFetchedJobRef.current = jobId;
    fetchAutoTagStatus();
  }, [jobId, auditResult, fetchAutoTagStatus]);

  // Whether ACR/PAC have already been generated for this job, plus the
  // last manual re-audit time — all three live on job.output, which no
  // endpoint this page otherwise calls exposes, so this is one extra lookup
  // against the existing GET /jobs/:id route (not a new backend endpoint,
  // just a new call site). Re-called after a manual re-audit succeeds (see
  // handleReRunAuditForCurrentJob) so lastReauditAt doesn't go stale — that
  // manual path never touches postRemediationStatus/postRemediationAudit,
  // so it's otherwise the only signal that a fresh re-audit just happened.
  const fetchJobFlags = useCallback(async () => {
    if (!jobId) return;
    try {
      const res = await api.get(`/jobs/${encodeURIComponent(jobId)}`);
      if (!isMountedRef.current) return;
      const output = (res.data.data?.output ?? {}) as Record<string, unknown>;
      setJobFlags({
        acrGenerated: output.acrGenerated === true,
        pacReportGenerated: output.pacReportGenerated === true,
        lastReauditAt: output.lastReauditAt as string | undefined,
      });
    } catch {
      jobFlagsFetchedRef.current = null; // allow retry if the fetch itself failed
    }
  }, [jobId]);

  useEffect(() => {
    if (!jobId || !auditResult || jobFlagsFetchedRef.current === jobId) return;
    jobFlagsFetchedRef.current = jobId;
    fetchJobFlags();
  }, [jobId, auditResult, fetchJobFlags]);

  // Auto Mode's backend loop applies fixes and re-audits entirely
  // server-side, round by round — without this, the page's own audit/AI
  // suggestion state would go stale until the operator manually reloads.
  // Keyed on round-count + status together (not just round count) so a
  // terminal transition at the same round count (e.g. an immediate error)
  // still triggers a refresh.
  const autoModeProgressKey = autoModeStatusQuery.data
    ? `${autoModeStatusQuery.data.autoRoundsCompleted}:${autoModeStatusQuery.data.autoStatus}`
    : null;
  // A plain, stable-looking primitive for the effect below's own deps array
  // — same reason autoModeProgressKey exists instead of a member expression.
  const isAutoModeNeverRun = autoModeStatusQuery.data?.autoStatus === null && autoModeStatusQuery.data?.autoRoundsCompleted === 0;
  const lastRefreshedAutoModeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (autoModeProgressKey === null) return;
    if (lastRefreshedAutoModeKeyRef.current === autoModeProgressKey) return;
    const isFirstObservation = lastRefreshedAutoModeKeyRef.current === null;
    lastRefreshedAutoModeKeyRef.current = autoModeProgressKey;
    // Every job, Auto Mode or not, starts out at this same "no run has ever
    // started" baseline — now that this runs for every job (not just
    // trial-auto ones), the very first observation of it isn't a round
    // transition to react to, and refreshing audit/AI/history state on
    // every single page load for jobs that never touch Auto Mode would be
    // pure waste. A later, real transition (including one that lands on
    // this exact 0/null shape again, e.g. after a stop+restart) still goes
    // through the `current === autoModeProgressKey` short-circuit above.
    if (isFirstObservation && isAutoModeNeverRun) {
      return;
    }
    fetchAuditResult();
    fetchAiSuggestions();
    fetchJobFlags();
    fetchAutoTagStatus();
    bumpHistoryRefreshTrigger();
    // Explicit refetch rather than relying solely on the round-history
    // query's own 5s interval — that interval isn't synchronized with this
    // one, so without this the just-finished final round (or any round,
    // really) could sit unfetched until its own next independent tick.
    refetchAutoModeRoundHistory();
    // PdfPhaseStepper's Remediation-phase duration (manual cycles) and
    // Auto Mode's own round detail are both derived from this same raw
    // history — keep it in sync the same way.
    refetchRemediationHistory();
    // The comparison-study trial's own taggerSource/aiFixesAppliedCount/
    // manualFixesRequiredCount go stale the same way — without this, an
    // operator who opens the trial report right after a round (or right
    // after the run finishes) sees pre-run numbers until the app-wide
    // 5-minute staleTime happens to expire.
    if (comparisonTrialId) invalidateComparisonTrial(comparisonTrialId);
  }, [
    autoModeProgressKey, isAutoModeNeverRun, fetchAuditResult, fetchAiSuggestions, fetchJobFlags, fetchAutoTagStatus,
    bumpHistoryRefreshTrigger, refetchAutoModeRoundHistory, refetchRemediationHistory, comparisonTrialId, invalidateComparisonTrial,
  ]);

  const handleRetryAutoTag = async () => {
    if (!jobId || isRetryingAutoTag) return;
    setIsRetryingAutoTag(true);
    try {
      await api.post(`/pdf/${encodeURIComponent(jobId)}/auto-tag`);
      setAutoTagInfo(prev => ({ ...prev, status: 'processing' }));
      toast.success('Auto-tagging started — this may take a minute');
      // Poll status every 5s until complete; track in a ref so it can be cleared
      // on unmount and so state updates are guarded against late firings.
      if (autoTagPollRef.current) clearInterval(autoTagPollRef.current);
      autoTagPollRef.current = setInterval(async () => {
        const lockSeq = ++lockRequestSeqRef.current;
        try {
          const res = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-tag/status`);
          const info = res.data.data;
          if (isMountedRef.current) {
            setAutoTagInfo(info);
            applyAutoTagStatus(info);
            applyRemediationCycleLock(jobId, info, lockSeq);
            setManualRemediationMs(prev => Math.max(prev, info?.manualRemediationMs ?? 0));
        setManualRemediationLastLoggedAt(prev => latestTimestamp(prev, info?.manualRemediationLastLoggedAt));
          }
          if (info?.status === 'complete' || info?.status === 'failed') {
            if (autoTagPollRef.current) {
              clearInterval(autoTagPollRef.current);
              autoTagPollRef.current = null;
            }
            if (isMountedRef.current) setIsRetryingAutoTag(false);
          }
        } catch {
          if (autoTagPollRef.current) {
            clearInterval(autoTagPollRef.current);
            autoTagPollRef.current = null;
          }
          if (isMountedRef.current) setIsRetryingAutoTag(false);
        }
      }, 5000);
    } catch (err) {
      setIsRetryingAutoTag(false);
      toast.error(err instanceof Error ? err.message : 'Failed to start auto-tag');
    }
  };

  // VerifyManualFixesCard's upload already awaits reauditPdf itself and
  // shows its own toast/success note — this only needs to refresh this
  // page's own state afterward: auditResult (the audit report was
  // replaced) and autoTagInfo (postRemediationAudit.runAt is now fresh,
  // which is what the checklist's re-audit steps key off — same field
  // reauditCurrentFile's fresh-fetch below reads, just via upload instead
  // of re-auditing the current stored file).
  const handleManualFixReaudited = useCallback(async (result: ReauditComparisonResult) => {
    // Same guard as handleReRunAuditForCurrentJob's own capture -- only
    // trust a real comparison, not a minimal/legacy success payload. Also
    // guards against the operator having since navigated to a different
    // job while this upload's own request was in flight (this page
    // instance is reused across job navigations, see activeJobIdRef).
    if (result?.comparison && jobId === activeJobIdRef.current) {
      setManualReauditDetail(result);
      setManualReauditDetailCapturedAt(new Date().toISOString());
    }
    await fetchAuditResult();
    bumpHistoryRefreshTrigger();
    if (!jobId) return;
    const lockSeq = ++lockRequestSeqRef.current;
    try {
      const res = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-tag/status`);
      if (!isMountedRef.current) return;
      const info = res.data.data;
      setAutoTagInfo(info);
      applyAutoTagStatus(info);
      applyRemediationCycleLock(jobId, info, lockSeq);
      setManualRemediationMs(prev => Math.max(prev, info?.manualRemediationMs ?? 0));
      setManualRemediationLastLoggedAt(prev => latestTimestamp(prev, info?.manualRemediationLastLoggedAt));
    } catch {
      // Non-fatal — the checklist just won't reflect this until the next
      // poll/visit; the upload itself already succeeded and was reported.
    }
  }, [jobId, fetchAuditResult, applyAutoTagStatus, applyRemediationCycleLock, bumpHistoryRefreshTrigger]);

  // On a non-2xx/network failure (real incident: a CloudFront gateway
  // timeout on this job's 190-page comprehensive re-audit), the backend
  // keeps running and eventually persists the real result -- the client
  // just gave up waiting on that one HTTP response. refreshRemediationCycleLock
  // only retries for ~7s, so without this the lock (and hence the stale
  // audit report already on screen) could sit unrefreshed indefinitely,
  // even though the toasts below promise the page "will update
  // automatically". Poll /auto-tag/status every 5s -- same cadence as
  // pollPostRemediationStatus/handleRetryAutoTag -- until the lock this
  // request held actually clears, then refetch.
  const pollUntilReauditCycleClears = useCallback((requestJobId: string) => {
    if (reauditRecoveryPollRef.current) clearInterval(reauditRecoveryPollRef.current);
    reauditRecoveryPollRef.current = setInterval(async () => {
      if (!isMountedRef.current || requestJobId !== activeJobIdRef.current) {
        if (reauditRecoveryPollRef.current) {
          clearInterval(reauditRecoveryPollRef.current);
          reauditRecoveryPollRef.current = null;
        }
        return;
      }
      const lockSeq = ++lockRequestSeqRef.current;
      try {
        const res = await api.get(`/pdf/${encodeURIComponent(requestJobId)}/auto-tag/status`);
        if (!isMountedRef.current) return;
        const info = res.data.data;
        applyRemediationCycleLock(requestJobId, info, lockSeq);
        if (!info?.remediationCycleInProgress) {
          if (reauditRecoveryPollRef.current) {
            clearInterval(reauditRecoveryPollRef.current);
            reauditRecoveryPollRef.current = null;
          }
          await fetchAuditResult();
          await fetchJobFlags();
          bumpHistoryRefreshTrigger();
        }
      } catch {
        if (reauditRecoveryPollRef.current) {
          clearInterval(reauditRecoveryPollRef.current);
          reauditRecoveryPollRef.current = null;
        }
      }
    }, 5000);
  }, [applyRemediationCycleLock, fetchAuditResult, fetchJobFlags, bumpHistoryRefreshTrigger]);

  const handleReRunAuditForCurrentJob = async () => {
    if (!jobId || isReRunningAudit || remediationCycleActive) return;
    setIsReRunningAudit(true);
    try {
      const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/remediation/re-audit-current`);
      const result = response.data?.data as ReauditComparisonResult | undefined;
      // Guards against a response that isn't actually a full comparison
      // (e.g. a legacy/minimal success payload) -- RegressionsDrilldown
      // expects a real comparison.regressions array once it trusts this.
      // Also guards against the operator having since navigated to a
      // different job while this request was in flight (this page
      // instance is reused across job navigations, see activeJobIdRef).
      if (result?.comparison && jobId === activeJobIdRef.current) {
        setManualReauditDetail(result);
        setManualReauditDetailCapturedAt(new Date().toISOString());
      }
      toast.success('Audit re-run complete');
      await fetchAuditResult();
      await fetchJobFlags();
      bumpHistoryRefreshTrigger();
    } catch (err) {
      const lockDetails = getRemediationCycleLockDetails(err);
      if (lockDetails) {
        // Not fatal — a genuine click/poll race (should be rare, the button
        // is pre-disabled once the lock is known).
        toast('A remediation cycle is already in progress. This page will update automatically.');
      } else {
        toast.error(`${getErrorMessage(err)} — it may still be finishing in the background. This page will update automatically.`);
      }
      await refreshRemediationCycleLock();
      pollUntilReauditCycleClears(jobId);
    } finally {
      setIsReRunningAudit(false);
    }
  };

  // Apply-all kicks off an automatic post-fix validation audit server-side.
  // Reflect that immediately so the existing "Validating…" state (Generate ACR
  // button, PdfStatsCards post-fix validation card) shows right away, then poll
  // until the backend reports a terminal outcome.
  const pollPostRemediationStatus = useCallback(() => {
    if (!jobId) return;
    if (autoTagPollRef.current) clearInterval(autoTagPollRef.current);
    setAutoTagInfo(prev => prev ? { ...prev, postRemediationStatus: 'pending', postRemediationProgress: undefined } : prev);
    autoTagPollRef.current = setInterval(async () => {
      const lockSeq = ++lockRequestSeqRef.current;
      try {
        const res = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-tag/status`);
        const info = res.data.data;
        if (isMountedRef.current) {
          setAutoTagInfo(info);
          applyRemediationCycleLock(jobId, info, lockSeq);
          setManualRemediationMs(prev => Math.max(prev, info?.manualRemediationMs ?? 0));
        setManualRemediationLastLoggedAt(prev => latestTimestamp(prev, info?.manualRemediationLastLoggedAt));
        }
        if (info?.postRemediationStatus !== 'pending') {
          if (autoTagPollRef.current) {
            clearInterval(autoTagPollRef.current);
            autoTagPollRef.current = null;
          }
          if (isMountedRef.current && info?.postRemediationStatus === 'complete') {
            fetchAuditResult();
          }
        }
      } catch {
        if (autoTagPollRef.current) {
          clearInterval(autoTagPollRef.current);
          autoTagPollRef.current = null;
        }
      }
    }, 5000);
  }, [jobId, fetchAuditResult, applyRemediationCycleLock]);

  // After a successful bulk apply, refetch suggestions from the server instead
  // of patching aiSuggestions locally — apply-all's response only carries
  // aggregate counts, not which issues succeeded.
  const handleApplyAllSuccess = useCallback((result: ApplyAllAiSuggestionsResult) => {
    fetchAiSuggestions();
    pollPostRemediationStatus();
    recordBulkApply(result.applied);
    bumpHistoryRefreshTrigger();
  }, [fetchAiSuggestions, pollPostRemediationStatus, recordBulkApply, bumpHistoryRefreshTrigger]);

  const handleDownloadReport = (_format: 'pdf' | 'docx' | 'json' = 'json') => {
    if (!auditResult || !jobId) return;
    const blob = new Blob([JSON.stringify(auditResult, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pdf-audit-report-${jobId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const [isDownloadingHistory, setIsDownloadingHistory] = useState(false);
  const handleDownloadRemediationHistory = async () => {
    if (!jobId) return;
    setIsDownloadingHistory(true);
    try {
      const result = await refetchRemediationHistory();
      if (result.error) throw result.error;
      const blob = new Blob([JSON.stringify(result.data ?? [], null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${jobId}-remediation-history.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Download started');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setIsDownloadingHistory(false);
    }
  };

  const handleReturnToUpload = () => {
    navigate('/pdf');
  };

  const [isDownloadingRemediated, setIsDownloadingRemediated] = useState(false);
  const handleDownloadRemediatedPdf = async () => {
    if (!jobId || !auditResult) return;
    setIsDownloadingRemediated(true);
    try {
      const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/remediation/download`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(response.data);
      const a = document.createElement('a');
      a.href = url;
      // Dated at download time (matches the server's own Content-Disposition
      // convention, pdf-remediation.controller.ts's downloadRemediatedPdf) --
      // this `a.download` value is what the browser actually uses for a
      // blob response, overriding the server's filename header entirely, so
      // it has to carry the version stamp itself rather than relying on the
      // header. Built for the one-clean-final-handoff process agreed with
      // S4 Carlisle: no ambiguity about which run a downloaded file reflects.
      const versionStamp = new Date().toISOString().slice(0, 10);
      a.download = auditResult.fileName.replace(/\.pdf$/i, `_v${versionStamp}.pdf`);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      toast.success('Download started');
    } catch (err) {
      toast.error(
        isReviewBlockedError(err)
          ? getErrorMessage(err)
          : 'Remediated PDF not available — apply at least one AI fix first'
      );
    } finally {
      setIsDownloadingRemediated(false);
    }
  };

  const handleShareResults = async () => {
    const url = window.location.href;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        // TODO: Replace with toast notification system
        alert('Results link copied to clipboard!');
      } else {
        // Fallback: create a temporary input element
        const input = document.createElement('input');
        input.value = url;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        alert('Results link copied to clipboard!');
      }
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
      alert('Failed to copy link. Please copy manually: ' + url);
    }
  };

  const clearFilters = () => {
    setFilters(initialFilters);
  };

  const handleCreatePlan = async () => {
    if (!jobId) return;

    try {
      await createPlanMutation.mutateAsync(jobId);
      toast.success('Remediation plan created successfully');
      navigate(`/pdf/${jobId}/remediation`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create remediation plan';
      toast.error(message);
    }
  };

  const hasActiveFilters =
    filters.severity !== 'all' ||
    filters.wcagCriterion !== 'all' ||
    filters.matterhornCategory !== 'all' ||
    filters.categories.size > 0 ||
    filters.aiAction !== 'all' ||
    filters.pageNumber !== 'all' ||
    filters.searchText.trim() !== '';

  // Loading state
  if (isLoading) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <Card>
          <CardContent className="py-12">
            <div className="flex flex-col items-center justify-center gap-3">
              <Loader2 className="h-12 w-12 animate-spin text-primary-600" />
              <span className="text-gray-600 text-lg">Loading audit results...</span>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Polling state
  if (isPolling) {
    // auditResult is still around (not cleared) across a re-scan, so prefer
    // it over pollJobData.input.fileName -- it's only null on a fresh
    // upload's very first poll, before /jobs/:id has responded even once.
    const pollingFileName = auditResult?.fileName ?? (pollJobData?.input?.fileName as string | undefined);
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <Card>
          <CardContent className="py-12">
            <div className="flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="h-12 w-12 animate-spin text-blue-600" />
              <p className="text-gray-700 font-medium text-lg">
                {isReScanning ? 'Re-scanning document...' : 'Audit in progress...'}
              </p>
              {pollingFileName && (
                <p className="text-gray-900 font-semibold break-all">{pollingFileName}</p>
              )}
              <p className="text-gray-500">This may take a few moments</p>
              {pollJobData && (
                <div className="w-full max-w-md mt-2">
                  <PdfJobProgressPanel jobData={pollJobData} progress={pollJobData.progress ?? 0} />
                </div>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={handleCheckStatusClick}
                disabled={isCheckingStatus}
                className="mt-4"
              >
                {isCheckingStatus && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                {isCheckingStatus ? 'Checking...' : 'Check Status'}
              </Button>
              {justCheckedStatus && (
                <p className="text-xs text-gray-400">Checked just now — still in progress</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Error state
  if (error || !auditResult) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <Breadcrumbs
          items={[
            { label: 'PDF Accessibility', path: '/pdf' },
            { label: 'Audit Results' },
          ]}
        />
        <Alert variant="error" className="mt-6">
          {error || 'Failed to load audit results'}
        </Alert>
        <Button variant="primary" onClick={handleReturnToUpload} className="mt-4">
          Return to Upload
        </Button>
      </div>
    );
  }

  // Generate PDF URL using API service configuration
  const pdfUrl = `${api.defaults.baseURL}/pdf/job/${encodeURIComponent(jobId!)}/file`;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="px-6 py-4">
          <Breadcrumbs
            items={[
              { label: 'PDF Accessibility', path: '/pdf' },
              { label: 'Audit Results' },
            ]}
          />
          <div className="flex items-start justify-between mt-3">
            <div className="flex-1">
              <div className="flex items-center gap-3">
                <FileText className="h-7 w-7 text-primary-600" />
                <div>
                  <h1 className="text-2xl font-bold text-gray-900">{auditResult.fileName}</h1>
                  {jobId && (
                    <div className="flex items-center gap-1.5 mt-0.5" data-testid="job-id">
                      <span className="text-xs font-mono text-gray-500">Job ID: {jobId}</span>
                      <CopyJobIdButton jobId={jobId} />
                    </div>
                  )}
                  <p className="text-sm text-gray-600 mt-1">
                    {auditResult.pageCount} pages • {Math.round(auditResult.fileSize / 1024)} KB
                    {auditResult.metadata?.pdfVersion && ` • PDF ${auditResult.metadata.pdfVersion}`}
                    {auditResult.metadata?.isTagged && (
                      <Badge variant="success" className="ml-2">
                        Tagged
                      </Badge>
                    )}
                    {auditResult.autoTagStatus === 'complete' && auditResult.taggerSource && (
                      <Badge variant="info" className="ml-2">
                        Auto-tagged: {auditResult.taggerSource === 'seam-c' ? 'Seam-C (YOLO)' : 'Adobe AutoTag'}
                      </Badge>
                    )}
                    {auditResult.autoTagStatus === 'skipped' && auditResult.autoTagSkipReason === 'already-tagged' && (
                      <Badge variant="info" className="ml-2">
                        Already tagged
                      </Badge>
                    )}
                    {auditResult.autoTagStatus === 'failed' && (
                      <Badge variant="error" className="ml-2" title={auditResult.autoTagError ?? undefined}>
                        Auto-tag failed
                        {auditResult.autoTagError && (
                          <span className="sr-only"> — {auditResult.autoTagError}</span>
                        )}
                      </Badge>
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* Score Display */}
            <div className={cn('flex flex-col items-center p-4 rounded-lg border-2', getScoreBgColor(auditResult.score))}>
              <div className={cn('text-4xl font-bold', getScoreColor(auditResult.score))}>
                {auditResult.score}
              </div>
              <div className="text-sm text-gray-600 mt-1">Accessibility Score</div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center flex-wrap gap-2 mt-4">
            <Button
              variant="primary"
              size="sm"
              onClick={handleCreatePlan}
              disabled={createPlanMutation.isPending || (auditResult?.issues?.length ?? 0) === 0}
            >
              <ListChecks className="h-4 w-4 mr-1" />
              {createPlanMutation.isPending ? 'Creating Plan...' : 'Create Remediation Plan'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownloadReport('json')}
              disabled={isDownloading}
            >
              <Download className="h-4 w-4 mr-1" />
              Download Report
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadRemediationHistory}
              disabled={isDownloadingHistory}
            >
              {isDownloadingHistory
                ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Downloading…</>
                : <><Download className="h-4 w-4 mr-1" />Download remediation history (JSON)</>}
            </Button>
            {(hasRemediatedFile || Array.from(aiSuggestions.values()).some(s => s.status === 'applied')) && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadRemediatedPdf}
                disabled={isDownloadingRemediated || auditResult.reviewBlocked}
                title={auditResult.reviewBlocked ? 'Blocked: the most recent QC review flagged this job as needing correction' : undefined}
              >
                {isDownloadingRemediated
                  ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Downloading…</>
                  : <><Download className="h-4 w-4 mr-1" />Download AI-Fixed PDF</>
                }
              </Button>
            )}
            {(hasRemediatedFile || Array.from(aiSuggestions.values()).some(s => s.status === 'applied')) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowHandoffNoteModal(true)}
                title="Generate a factual cover note for an external QC partner"
              >
                <FileText className="h-4 w-4 mr-1" />
                Generate Handoff Note
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={handleShareResults}>
              <Share2 className="h-4 w-4 mr-1" />
              Share
            </Button>
            {trialMode === 'unknown' ? (
              <Button variant="outline" size="sm" disabled title="Loading trial configuration…">
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                Loading…
              </Button>
            ) : isAutoModeTrial ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => startAutoMode.mutate(undefined, {
                  onError: (err) => toast.error(autoModeStartErrorMessage(err)),
                })}
                disabled={
                  startAutoMode.isPending ||
                  remediationCycleActive ||
                  autoModeStatusQuery.data?.autoStatus === 'running'
                }
                title={
                  autoModeStatusQuery.data?.autoStatus === 'running' ? 'A run is already in progress'
                    : remediationCycleActive ? remediationCycleSourceMessage(remediationCycleActiveSource)
                    : undefined
                }
              >
                {startAutoMode.isPending
                  ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Starting…</>
                  : <><Sparkles className="h-4 w-4 mr-1" />Start Auto Remediation</>
                }
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleReRunAuditForCurrentJob}
                  disabled={isReRunningAudit || remediationCycleActive}
                  title={remediationCycleActive ? remediationCycleSourceMessage(remediationCycleActiveSource) : undefined}
                >
                  {isReRunningAudit
                    ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Re-running…</>
                    : <><RotateCw className="h-4 w-4 mr-1" />Re-run Audit</>
                  }
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRerunAiAnalysis}
                    disabled={isRerunningAiAnalysis || isAnalyzingAi || !hasLoadedAiStatus || remediationCycleLock.inProgress}
                    title={
                      !hasLoadedAiStatus ? 'Loading AI analysis status…'
                        : isAnalyzingAi ? 'AI analysis is already running'
                        : remediationCycleLock.inProgress ? remediationCycleSourceMessage(remediationCycleLock.source)
                        : undefined
                    }
                  >
                    {isRerunningAiAnalysis
                      ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Re-running…</>
                      : <><Sparkles className="h-4 w-4 mr-1" />Re-run AI Analysis</>
                    }
                  </Button>
                  {/* A <div>, not <label> — <label> would auto-forward its click to the
                      nested Checkbox <button> (buttons are labelable elements), which
                      combined with this span's own onClick would double-toggle. */}
                  <div className="flex items-center gap-1.5 text-xs text-gray-600 select-none">
                    <Checkbox
                      checked={includeColorContrastFix}
                      onChange={setIncludeColorContrastFix}
                      aria-label="Include color-contrast auto-fix on Re-run AI Analysis only"
                    />
                    <span
                      className="cursor-pointer"
                      onClick={() => setIncludeColorContrastFix(v => !v)}
                      title="When checked, the system attempts to locate each contrast issue's text run on the page and, if confidently found, offers a real Apply-to-PDF fix instead of guidance only. Issues it can't confidently locate still fall back to guidance-only either way. Scope: this only affects the Re-run AI Analysis button above — Start Auto Remediation has its own separate Color-contrast handling setting in its popover, with its own default."
                    >
                      Include color-contrast auto-fix (re-run only)
                    </span>
                  </div>
                  {/* Same double-toggle-avoidance reasoning as the color-contrast
                      checkbox above — see that one's own comment. */}
                  <div className="flex items-center gap-1.5 text-xs text-gray-600 select-none">
                    <Checkbox
                      checked={includeLinkTextFix}
                      onChange={setIncludeLinkTextFix}
                      aria-label="Include link-text auto-fix on Re-run AI Analysis only"
                    />
                    <span
                      className="cursor-pointer"
                      onClick={() => setIncludeLinkTextFix(v => !v)}
                      title="When checked, the system positionally matches each non-descriptive link to its Link annotation and, if confidently found (and unambiguous), sets the link's accessible description instead of guidance only. This only sets the link's accessible description (what a screen reader announces) — the visible link text on the page is never changed. Links it can't confidently or unambiguously locate still fall back to guidance-only either way. Scope: this only affects the Re-run AI Analysis button above."
                    >
                      Include link-text auto-fix (re-run only)
                    </span>
                  </div>
                  {/* Same double-toggle-avoidance reasoning as the two
                      checkboxes above. Opposite direction from them, though:
                      checking this DOWNGRADES alt text to guidance-only for
                      this re-run, since the tenant default is apply-to-pdf. */}
                  <div className="flex items-center gap-1.5 text-xs text-gray-600 select-none">
                    <Checkbox
                      checked={useClientAltText}
                      onChange={setUseClientAltText}
                      aria-label="Use client-supplied alt text on Re-run AI Analysis only"
                    />
                    <span
                      className="cursor-pointer"
                      onClick={() => setUseClientAltText(v => !v)}
                      title="When checked, AI-generated alt text is skipped for this re-run — every alt-text suggestion comes back as guidance only, so the client's own alt text can be applied instead without being overwritten. Scope: this only affects the Re-run AI Analysis button above — Start Auto Remediation has its own separate Alt text handling setting in its popover, with its own default."
                    >
                      Client supplied their own alt text (re-run only)
                    </span>
                  </div>
                </div>
                <AutoModeStartControl
                  onStart={(overrides) => startAutoMode.mutate(overrides, {
                    onError: (err) => toast.error(autoModeStartErrorMessage(err)),
                  })}
                  isPending={startAutoMode.isPending}
                  disabled={remediationCycleActive || autoModeStatusQuery.data?.autoStatus === 'running'}
                  disabledTitle={
                    autoModeStatusQuery.data?.autoStatus === 'running' ? 'A run is already in progress'
                      : remediationCycleActive ? remediationCycleSourceMessage(remediationCycleActiveSource)
                      : undefined
                  }
                  // A trial-linked job (even one in manual mode) ignores
                  // per-run overrides server-side and keeps using the
                  // trial's own pre-configured settings — only offer the
                  // config form for a job with no trial at all.
                  showConfig={!comparisonTrialId}
                  budgetEstimate={budgetEstimateQuery.data}
                  mentionsPageCheckbox
                  showAltTextOption
                  showBookmarkOption
                />
              </>
            )}
            <JobSettingsMenu
              jobId={jobId}
              onGenerateAcr={() => navigate(`/acr/workflow?jobId=${jobId}&jobType=PDF_ACCESSIBILITY`)}
              generateAcrPending={autoTagInfo?.postRemediationStatus === 'pending'}
              generateAcrDisabled={autoTagInfo?.postRemediationStatus === 'pending'}
              generateAcrDisabledTitle={autoTagInfo?.postRemediationStatus === 'pending' ? 'Validating fixes — please wait…' : undefined}
              onSettingsSaved={fetchAuditResult}
              onAltTextReconciled={fetchAiSuggestions}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowPacReport(true)}
            >
              <FileText className="h-4 w-4 mr-1" />
              PAC Report
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowAcrobatReport(true)}
            >
              <FileText className="h-4 w-4 mr-1" />
              Acrobat Report
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCertification(true)}
            >
              <ShieldCheck className="h-4 w-4 mr-1" />
              Certification
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowAccessibleEpub(true)}
            >
              <BookOpen className="h-4 w-4 mr-1" />
              Accessible EPUB
            </Button>
          </div>

        </div>
      </div>

      <PdfPhaseStepper phases={phases} pipelineStartedAt={auditResult?.createdAt} />

      <PdfStatsCards
        autoTagInfo={autoTagInfo}
        auditResult={auditResult}
        aiSuggestions={aiSuggestions}
        aiStats={aiStats}
        matterhornIssueCount={matterhornIssueCount}
        isAnalyzingAi={isAnalyzingAi}
        aiProgress={aiProgress}
        onViewAutoTagReport={handleViewAutoTagReport}
        onRetryAutoTag={handleRetryAutoTag}
        isRetryingAutoTag={isRetryingAutoTag}
        jobId={jobId!}
        rounds={autoModeRoundHistoryQuery.data ?? []}
        remediationHistory={remediationHistoryQuery.data ?? []}
        manualReauditDetail={manualReauditDetail}
        manualReauditDetailCapturedAt={manualReauditDetailCapturedAt}
      />

      {auditResult.jobOptions && <JobOptionsCard jobOptions={auditResult.jobOptions} />}

      {autoModeStatusQuery.data && autoModeStatusQuery.data.autoStatus !== null && (
        <AutoModeStatusCard
          status={autoModeStatusQuery.data}
          onStop={() => stopAutoMode.mutate()}
          isStopping={stopAutoMode.isPending}
          stopError={stopAutoMode.isError ? stopAutoMode.error : undefined}
          stopSucceeded={stopAutoMode.isSuccess}
          rounds={autoModeRoundHistoryQuery.data ?? []}
          applyProgress={applyProgress}
          currentPhase={currentRoundPhase}
        />
      )}

      <RemediationChecklist
        jobId={jobId!}
        aiAnalysisStatus={aiAnalysisStatus}
        aiSuggestions={aiSuggestions}
        guidanceAcknowledgment={guidanceAcknowledgment}
        onGuidanceAcknowledged={setGuidanceAcknowledgment}
        postRemediationStatus={autoTagInfo?.postRemediationStatus}
        lastVerifiedAt={latestTimestamp(autoTagInfo?.postRemediationAudit?.runAt, jobFlags?.lastReauditAt)}
        aiAnalyzedAt={aiStats?.analyzedAt}
        manualRemediationLastLoggedAt={manualRemediationLastLoggedAt}
        acrGenerated={jobFlags?.acrGenerated ?? false}
        pacReportGenerated={jobFlags?.pacReportGenerated ?? false}
        comparisonTrialId={autoTagInfo?.comparisonTrialId}
        userRole={currentUser?.role}
        autoModeActive={autoModeStatusQuery.data?.autoStatus === 'running'}
        applyProgress={applyProgress}
      />

      <ManualRemediationTimeLog
        jobId={jobId!}
        manualRemediationMs={manualRemediationMs}
        onLogged={(totalMs, lastLoggedAt) => {
          setManualRemediationMs(prev => Math.max(prev, totalMs));
          setManualRemediationLastLoggedAt(prev => latestTimestamp(prev, lastLoggedAt));
        }}
      />

      <VerifyManualFixesCard
        jobId={jobId!}
        onReaudited={handleManualFixReaudited}
        remediationCycleInProgress={remediationCycleActive}
        remediationCycleSource={remediationCycleActiveSource}
        onApplyError={() => { void refreshRemediationCycleLock(); }}
      />

      <RemediationHistoryCard
        jobId={jobId!}
        remediationCycleInProgress={remediationCycleActive}
        refreshTrigger={historyRefreshTrigger}
      />

      {auditResult.isOwner === false && (
        <TeamReviewPanel
          jobId={jobId!}
          teamReviews={auditResult.teamReviews ?? []}
          onSubmitted={fetchAuditResult}
        />
      )}

      {auditResult.isOwner === true && auditResult.reviewBlocked && auditResult.teamReviews?.[0] && (
        <OwnerReviewBlockedBanner jobId={jobId!} latestReview={auditResult.teamReviews[0]} />
      )}

      {/* Matterhorn Summary */}
      <div className="px-6 py-4 bg-white border-b border-gray-200">
        <MatterhornSummary
          summary={auditResult.matterhornSummary}
          onCheckpointClick={handleMatterhornCheckpointClick}
          collapsed={true}
        />

        {/* Info Note: Matterhorn vs All Issues */}
        {auditResult.issues && auditResult.issues.length > matterhornIssueCount && (
          <Alert variant="info" className="mt-4">
            <div className="flex items-start gap-2">
              <ListChecks className="h-5 w-5 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-medium mb-1">
                  Understanding Issue Counts
                </p>
                <p className="text-sm text-gray-700 mb-2">
                  <strong>{matterhornIssueCount} issues</strong> relate to Matterhorn Protocol compliance (includes explicit MATTERHORN codes and related codes like TABLE-, ALT-TEXT-, LIST-),
                  while <strong>{auditResult.issues.length} total issues</strong> were found across all validators.
                </p>
                <p className="text-sm text-gray-700 mb-2">
                  The Matterhorn Summary above shows <strong>{auditResult.matterhornSummary?.failed || 0} failed checkpoints</strong> with a total of{' '}
                  <strong>
                    {auditResult.matterhornSummary?.categories?.reduce(
                      (sum, cat) => sum + cat.checkpoints.reduce((s, cp) => s + (cp.status === 'failed' ? cp.issueCount : 0), 0),
                      0
                    ) || 0} checkpoint violations
                  </strong>.
                  {' '}Note that one issue can violate multiple checkpoints, so the violation count may be higher than the unique issue count.
                </p>
                <p className="text-xs text-gray-600 mt-1">
                  <strong>Tip:</strong> Use the toggle in the Issues panel to switch between "All Issues" and "Matterhorn-Related Issues" views.
                </p>
              </div>
            </div>
          </Alert>
        )}
      </div>

      {/* Debug: Show scan level */}
      {process.env.NODE_ENV === 'development' && (
        <div className="px-6 py-2 bg-yellow-50 text-xs border-b">
          Debug: scanLevel={currentScanLevel}, auditResult={auditResult ? 'loaded' : 'null'}, isReScanning={isReScanning}, bannerVisible={currentScanLevel !== 'comprehensive' && !!auditResult}
        </div>
      )}


      {/* Three-column layout */}
      <div className={isFullscreen ? 'fixed inset-0 z-50 flex flex-col bg-white' : 'flex h-[calc(100vh-320px)]'}>
        {/* Fullscreen toolbar */}
        {isFullscreen && (
          <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-white shrink-0">
            <span className="text-sm font-medium text-gray-700">
              {auditResult.fileName} — {auditResult.issues.length} issues
            </span>
            <button
              type="button"
              onClick={() => setIsFullscreen(false)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded transition-colors"
            >
              <Minimize2 className="h-4 w-4" />
              Exit full screen
            </button>
          </div>
        )}
        <div className={isFullscreen ? 'flex flex-1 overflow-hidden' : 'flex h-full w-full'}>
        {/* Left: Page Navigator */}
        <div className="w-64 border-r border-gray-200 bg-white overflow-hidden">
          <PdfPageNavigator
            pageCount={auditResult.pageCount}
            currentPage={currentPage}
            issuesByPage={issuesByPage}
            onPageChange={handlePageChange}
            pageLabels={auditResult.metadata?.pageLabels}
            orientation="vertical"
            className="h-full"
          />
        </div>

        {/* Center: PDF Preview */}
        <div className="flex-1 overflow-hidden">
          <PdfPreviewPanel
            pdfUrl={pdfUrl}
            currentPage={currentPage}
            issues={auditResult.issues}
            selectedIssueId={selectedIssueId}
            onPageChange={handlePageChange}
            onIssueSelect={handleIssueSelect}
            issueNumberMap={issueNumberMap}
            structureTagElements={structureTagsMode ? (structureTagsQuery.data ?? []) : undefined}
            selectedStructureTagElementId={selectedStructureTagElementId}
            onStructureTagElementSelect={(element) => setSelectedStructureTagElementId(element.elementId)}
            onStructureTagChange={handleStructureTagChange}
            onFlagStructureTagElement={setFlaggedStructureTagElement}
            structureTagSaving={retagStructureElement.isPending}
          />
        </div>

        {/* Right: Issues List */}
        <div className="w-96 border-l border-gray-200 bg-white flex flex-col">
          {/* Filter Header */}
          <div className="p-4 border-b border-gray-200">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-semibold text-gray-900">
                Issues ({filteredIssues.length})
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  title={isFullscreen ? 'Exit full screen' : 'Full screen'}
                  onClick={() => setIsFullscreen((v) => !v)}
                  className="p-1.5 text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded transition-colors"
                >
                  {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  title="Figure Alt-Text Review — see and correct alt text Auto Mode already applied"
                  aria-label="Figure alt-text review"
                  onClick={() => setShowFiguresReview(true)}
                  className="p-1.5 rounded transition-colors text-gray-500 hover:text-gray-800 hover:bg-gray-100"
                >
                  <ImageIcon className="h-4 w-4" />
                </button>
                {jobSettingsQuery.data?.fullQC.effective && (
                  <button
                    type="button"
                    title={structureTagsMode ? 'Exit structure tag review' : 'Review structure tags — inspect and correct every structure tag on this page'}
                    onClick={() => {
                      setStructureTagsMode((v) => !v);
                      setSelectedStructureTagElementId(null);
                    }}
                    className={cn(
                      'p-1.5 rounded transition-colors',
                      structureTagsMode
                        ? 'text-blue-700 bg-blue-100 hover:bg-blue-200'
                        : 'text-gray-500 hover:text-gray-800 hover:bg-gray-100'
                    )}
                  >
                    <Tags className="h-4 w-4" />
                  </button>
                )}
                {jobSettingsQuery.data?.fullQC.effective && (
                  <button
                    type="button"
                    title="QC Notes — notes flagged during the structure tag review"
                    onClick={() => setShowQcNotes(true)}
                    className="p-1.5 rounded transition-colors text-gray-500 hover:text-gray-800 hover:bg-gray-100"
                  >
                    <ClipboardList className="h-4 w-4" />
                  </button>
                )}
              {!disableManualActions && (eligibleForApplyAll + pendingEligible) > 0 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setShowApplyAllPanel(true)}
                  disabled={remediationCycleActive}
                  title={remediationCycleActive ? remediationCycleSourceMessage(remediationCycleActiveSource) : undefined}
                >
                  <Zap className="h-4 w-4 mr-1" />
                  Apply Fixes ({eligibleForApplyAll + pendingEligible})
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowFilters(!showFilters)}
              >
                <Filter className="h-4 w-4 mr-1" />
                Filters
                <ChevronDown
                  className={cn(
                    'h-4 w-4 ml-1 transition-transform',
                    showFilters && 'rotate-180'
                  )}
                />
              </Button>
              </div>
            </div>

            {/* Matterhorn Toggle */}
            <div className="flex items-center gap-2 mb-3">
              <button
                onClick={() => setFilters((prev) => ({ ...prev, showMatterhornOnly: false }))}
                className={cn(
                  'px-3 py-1.5 text-sm font-medium rounded-md transition-colors',
                  !filters.showMatterhornOnly
                    ? 'bg-primary-100 text-primary-700 border border-primary-200'
                    : 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200'
                )}
              >
                All Issues ({auditResult?.issues?.length || 0})
              </button>
              <button
                onClick={() => setFilters((prev) => ({ ...prev, showMatterhornOnly: true }))}
                className={cn(
                  'px-3 py-1.5 text-sm font-medium rounded-md transition-colors',
                  filters.showMatterhornOnly
                    ? 'bg-primary-100 text-primary-700 border border-primary-200'
                    : 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200'
                )}
                title="Includes MATTERHORN-, TABLE-, ALT-TEXT-, LIST-, and related codes"
              >
                Matterhorn-Related ({matterhornIssueCount})
              </button>
            </div>

            {/* Category filter chips */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-gray-600 mr-1">Category:</span>
              {CATEGORY_ORDER.map((cat) => {
                const count = categoryCounts.get(cat) ?? 0;
                if (count === 0) return null;
                const selected = filters.categories.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setFilters((prev) => {
                        const next = new Set(prev.categories);
                        if (next.has(cat)) next.delete(cat);
                        else next.add(cat);
                        return { ...prev, categories: next };
                      })
                    }
                    className={cn(
                      'px-2.5 py-1 text-xs font-medium rounded-full border transition-colors',
                      selected
                        ? 'bg-primary-100 text-primary-700 border-primary-300'
                        : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                    )}
                  >
                    {CATEGORY_LABELS[cat] ?? cat} ({count})
                  </button>
                );
              })}
              {filters.categories.size > 0 && (
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, categories: new Set() }))}
                  className="text-xs text-gray-500 hover:text-gray-700 underline"
                >
                  Clear categories
                </button>
              )}
              {filters.matterhornCategory !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full bg-blue-100 text-blue-700 border border-blue-300">
                  Checkpoint {filters.matterhornCategory}
                  <button
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, matterhornCategory: 'all' }))}
                    className="hover:text-blue-900"
                    aria-label={`Clear checkpoint ${filters.matterhornCategory} filter`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>

            {/* AI action filter */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-gray-600 mr-1">AI:</span>
              {(
                [
                  ['all', 'All', aiSuggestions.size],
                  ['fixable', 'Fixable now', aiActionCounts.fixable],
                  ['guidance-only', 'Guidance only', aiActionCounts.guidanceOnly],
                  ['reviewed', 'Reviewed', aiActionCounts.reviewed],
                  ['applied', 'Applied', aiActionCounts.applied],
                  ['rejected', 'Rejected', aiActionCounts.rejected],
                  ['failed', 'Failed', aiActionCounts.failed],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, aiAction: value }))}
                  className={cn(
                    'px-2.5 py-1 text-xs font-medium rounded-full border transition-colors',
                    filters.aiAction === value
                      ? value === 'fixable'
                        ? 'bg-green-100 text-green-800 border-green-300'
                        : value === 'failed'
                        ? 'bg-red-100 text-red-800 border-red-300'
                        : 'bg-primary-100 text-primary-700 border-primary-300'
                      : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                  )}
                >
                  {label} ({count})
                </button>
              ))}
              {/* On-demand, same convention as Download Report/Generate ACR --
                  not a new always-visible panel. Only worth surfacing once
                  there's something to report. */}
              {aiActionCounts.failed > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowApplyFailureReport(true)}
                  className="ml-1"
                >
                  <FileWarning className="h-3.5 w-3.5 mr-1" />
                  Apply Failure Report
                </Button>
              )}
            </div>

            {hasActiveFilters && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">Active filters:</span>
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X className="h-3 w-3 mr-1" />
                  Clear
                </Button>
              </div>
            )}

            {/* Filter Panel */}
            {showFilters && (
              <div className="space-y-3 mt-3 pt-3 border-t border-gray-200">
                {/* Search */}
                <input
                  type="text"
                  placeholder="Search issues..."
                  value={filters.searchText}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, searchText: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
                />

                {/* Severity filter */}
                <select
                  value={filters.severity}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      severity: e.target.value as IssueSeverity | 'all',
                    }))
                  }
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
                  aria-label="Filter by severity"
                >
                  <option value="all">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="serious">Serious</option>
                  <option value="moderate">Moderate</option>
                  <option value="minor">Minor</option>
                </select>

                {/* WCAG filter */}
                <select
                  value={filters.wcagCriterion}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, wcagCriterion: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="all">All WCAG Criteria</option>
                  {uniqueWcagCriteria.map((criterion) => (
                    <option key={criterion} value={criterion}>
                      WCAG {criterion}
                    </option>
                  ))}
                </select>

                {/* Page filter */}
                <input
                  type="number"
                  min={1}
                  max={auditResult.pageCount}
                  placeholder={`Page (1-${auditResult.pageCount})`}
                  value={filters.pageNumber === 'all' ? '' : filters.pageNumber}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') {
                      setFilters((prev) => ({ ...prev, pageNumber: 'all' }));
                    } else {
                      const parsed = parseInt(val, 10);
                      // Validate range instead of checking isInteger (parseInt always returns integers)
                      if (!isNaN(parsed) && parsed >= 1 && parsed <= auditResult.pageCount) {
                        setFilters((prev) => ({ ...prev, pageNumber: parsed }));
                      }
                      // If invalid, keep the previous value by not calling setFilters
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>
            )}
          </div>

          {/* Issues List */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {filteredIssues.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-gray-500">No issues found</p>
                {hasActiveFilters && (
                  <Button variant="ghost" size="sm" onClick={clearFilters} className="mt-2">
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              <>
                {filteredIssues.map((issue) => (
                  <IssueCard
                    key={issue.id}
                    issue={issue}
                    jobId={jobId}
                    onPageClick={handlePageClick}
                    showMatterhorn={true}
                    pageLabels={auditResult.metadata?.pageLabels}
                    aiSuggestion={getSuggestionForIssue(issue)}
                    canReview={getCanReviewForIssue(issue, getSuggestionForIssue(issue))}
                    issueNumber={issueNumberMap.get(issue.id)}
                    onClick={() => handleIssueSelect(issue)}
                    recordApplied={recordApplied}
                    recordSuggestionDecision={recordSuggestionDecision}
                    remediationCycleInProgress={remediationCycleActive}
                    remediationCycleSource={remediationCycleActiveSource}
                    onApplyError={() => { void refreshRemediationCycleLock(); }}
                    disableManualActions={disableManualActions}
                    onAiSuggestionChange={(updated) => {
                      setAiSuggestions((prev) => {
                        const next = new Map(prev);
                        next.set(updated.issueId, updated);
                        return next;
                      });
                      // Single-apply doesn't touch remediationCycleLock at
                      // all (see IssueCard), so the history card's
                      // lock-transition detection would never catch this —
                      // approve/reject also land here but don't produce a
                      // history event, so only bump on a real apply.
                      if (updated.status === 'applied') bumpHistoryRefreshTrigger();
                    }}
                  />
                ))}
              </>
            )}
          </div>
        </div>
        </div> {/* inner flex row */}
      </div>

      <Dialog open={showApplyAllPanel} onOpenChange={setShowApplyAllPanel}>
        <DialogContent className="max-w-lg">
          <ApplyAllSuggestionsPanel
            jobId={jobId!}
            eligibleCount={eligibleForApplyAll}
            pendingEligibleCount={pendingEligible}
            onApplied={handleApplyAllSuccess}
            onClose={() => setShowApplyAllPanel(false)}
            remediationCycleInProgress={remediationCycleActive}
            remediationCycleSource={remediationCycleActiveSource}
            onApplyError={() => { void refreshRemediationCycleLock(); }}
            onPendingChange={setIsApplyAllPending}
            applyProgress={applyProgress}
          />
        </DialogContent>
      </Dialog>

      <PacReportModal
        isOpen={showPacReport}
        onClose={() => setShowPacReport(false)}
        jobId={jobId!}
        onGenerated={() => setJobFlags(prev => ({ acrGenerated: prev?.acrGenerated ?? false, pacReportGenerated: true, lastReauditAt: prev?.lastReauditAt }))}
        isOwner={auditResult?.isOwner ?? false}
      />

      <AcrobatReportModal
        isOpen={showAcrobatReport}
        onClose={() => setShowAcrobatReport(false)}
        jobId={jobId!}
      />

      <CertificationModal
        isOpen={showCertification}
        onClose={() => setShowCertification(false)}
        jobId={jobId!}
        onOpenAcrobatReport={() => { setShowCertification(false); setShowAcrobatReport(true); }}
        onOpenPacReport={() => { setShowCertification(false); setShowPacReport(true); }}
      />

      <AccessibleEpubModal
        isOpen={showAccessibleEpub}
        onClose={() => setShowAccessibleEpub(false)}
        jobId={jobId!}
      />

      <ApplyFailureReportModal
        isOpen={showApplyFailureReport}
        onClose={() => setShowApplyFailureReport(false)}
        jobId={jobId!}
      />

      <HandoffNoteModal
        isOpen={showHandoffNoteModal}
        onClose={() => setShowHandoffNoteModal(false)}
        jobId={jobId!}
      />

      <QcNotesModal
        isOpen={showQcNotes}
        onClose={() => setShowQcNotes(false)}
        jobId={jobId!}
      />

      <FiguresReviewModal
        isOpen={showFiguresReview}
        onClose={() => setShowFiguresReview(false)}
        jobId={jobId!}
        pdfUrl={pdfUrl}
        disabled={remediationCycleActive}
        disabledMessage={remediationCycleActive ? remediationCycleSourceMessage(remediationCycleActiveSource) : undefined}
      />

      <FeedbackModal
        isOpen={!!flaggedStructureTagElement}
        onClose={() => setFlaggedStructureTagElement(null)}
        prefillType="FULL_QC_REVIEW"
        prefillMessage={flaggedStructureTagElement ? `Flagging ${flaggedStructureTagElement.tag} element on page ${flaggedStructureTagElement.pageNumber} for review.` : undefined}
        structuredContext={flaggedStructureTagElement ? {
          pageNumber: flaggedStructureTagElement.pageNumber,
          elementPath: flaggedStructureTagElement.elementId,
        } : undefined}
      />
    </div>
  );
};
