/**
 * PAC Report Modal
 *
 * Displays a Matterhorn Protocol 1.1 compliance report as a 31-checkpoint
 * colour-coded grid. Each checkpoint shows its overall status and can be
 * expanded to reveal individual condition results.
 *
 * Matterhorn Coverage Plan — Step 5 (frontend)
 */

import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/Dialog';
import { Button } from '../ui/Button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/Tabs';
import { Loader2, CheckCircle2, XCircle, AlertTriangle, HelpCircle, ChevronDown, ChevronRight } from 'lucide-react';
import {
  getPacReport,
  runLivePacCheck,
  getAxes4QuotaStatus,
  getJobExternalPacReport,
  uploadJobExternalPacReportFile,
  confirmJobExternalPacReportUpload,
  deleteJobExternalPacReport,
  getJobPacWcagReport,
  uploadJobPacWcagReportFile,
  confirmJobPacWcagReportUpload,
  deleteJobPacWcagReport,
  pacCountsState,
} from '../../services/pac-report.service';
import type {
  PacReport,
  PacCheckpointResult,
  PacCheckpointStatus,
  PacConditionStatus,
  Axes4LiveResult,
  Axes4QuotaStatus,
  Axes4Failure,
  JobExternalPacReport,
  JobExternalPacWcagReport,
  PacWcagGuidelineCount,
  PacCountsStatus,
} from '../../services/pac-report.service';
import { SourceBadge } from '../audit';
import { PacCategoryBreakdown } from '../shared/PacCategoryForm';

// ─── Status helpers ───────────────────────────────────────────────────────────

const CHECKPOINT_COLORS: Record<PacCheckpointStatus, string> = {
  PASS: 'bg-green-50 border-green-200 text-green-800',
  FAIL: 'bg-red-50 border-red-200 text-red-800',
  UNTESTED: 'bg-amber-50 border-amber-200 text-amber-800',
  HUMAN_REQUIRED: 'bg-gray-50 border-gray-200 text-gray-600',
};

const CONDITION_COLORS: Record<PacConditionStatus, string> = {
  PASS: 'text-green-700',
  FAIL: 'text-red-700 font-medium',
  UNTESTED: 'text-amber-700',
  HUMAN_REQUIRED: 'text-gray-500',
  NOT_APPLICABLE: 'text-gray-400',
};

const CHECKPOINT_ICON: Record<PacCheckpointStatus, React.ReactNode> = {
  PASS: <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0" />,
  FAIL: <XCircle className="h-4 w-4 text-red-600 flex-shrink-0" />,
  UNTESTED: <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" />,
  HUMAN_REQUIRED: <HelpCircle className="h-4 w-4 text-gray-400 flex-shrink-0" />,
};

function statusLabel(status: PacCheckpointStatus | PacConditionStatus): string {
  switch (status) {
    case 'PASS': return 'PASS';
    case 'FAIL': return 'FAIL';
    case 'UNTESTED': return 'UNTESTED';
    case 'HUMAN_REQUIRED': return 'HUMAN';
    case 'NOT_APPLICABLE': return 'N/A';
    default: return status;
  }
}

// ─── Checkpoint row ───────────────────────────────────────────────────────────

function CheckpointRow({ cp }: { cp: PacCheckpointResult }) {
  const [expanded, setExpanded] = useState(cp.status === 'FAIL');

  return (
    <div className={`border rounded-md overflow-hidden ${CHECKPOINT_COLORS[cp.status]}`}>
      <button
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:opacity-80 transition-opacity"
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded
          ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" />
          : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />
        }
        {CHECKPOINT_ICON[cp.status]}
        <span className="text-xs font-semibold w-6 flex-shrink-0">CP{cp.id}</span>
        <span className="text-xs flex-1 truncate">{cp.title}</span>
        <span className="text-xs font-mono flex-shrink-0 opacity-70">{statusLabel(cp.status)}</span>
      </button>

      {expanded && (
        <div className="border-t border-current border-opacity-10 px-3 py-2 space-y-1 bg-white bg-opacity-60">
          {cp.conditions.map((cond) => (
            <div key={cond.id} className="flex items-start gap-2 text-xs">
              <span className={`font-mono flex-shrink-0 w-14 ${CONDITION_COLORS[cond.status]}`}>
                {cond.id}
              </span>
              <span className={`flex-1 ${CONDITION_COLORS[cond.status]}`}>
                {cond.description}
              </span>
              {cond.source && (
                <SourceBadge source={cond.source} className="flex-shrink-0" />
              )}
              <span className={`font-mono flex-shrink-0 ${CONDITION_COLORS[cond.status]}`}>
                {statusLabel(cond.status)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Summary bar ─────────────────────────────────────────────────────────────

function SummaryBar({ report }: { report: PacReport }) {
  const { summary } = report;
  return (
    <div className="grid grid-cols-5 gap-2 text-center text-xs mb-4">
      <div className="bg-green-50 border border-green-200 rounded p-2">
        <div className="text-lg font-bold text-green-700">{summary.pass}</div>
        <div className="text-green-600">PASS</div>
      </div>
      <div className="bg-red-50 border border-red-200 rounded p-2">
        <div className="text-lg font-bold text-red-700">{summary.fail}</div>
        <div className="text-red-600">FAIL</div>
      </div>
      <div className="bg-amber-50 border border-amber-200 rounded p-2">
        <div className="text-lg font-bold text-amber-700">{summary.untested}</div>
        <div className="text-amber-600">UNTESTED</div>
      </div>
      <div className="bg-gray-50 border border-gray-200 rounded p-2">
        <div className="text-lg font-bold text-gray-600">{summary.humanRequired}</div>
        <div className="text-gray-500">HUMAN</div>
      </div>
      <div className="bg-gray-50 border border-gray-200 rounded p-2">
        <div className="text-lg font-bold text-gray-400">{summary.notApplicable}</div>
        <div className="text-gray-400">N/A</div>
      </div>
    </div>
  );
}

// ─── axes4 Live Check tab ──────────────────────────────────────────────────────

function fmtResetDate(iso: string | null): string {
  if (!iso) return 'unknown';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Axes4FailureRow({ failure }: { failure: Axes4Failure }) {
  return (
    <div className="flex items-start gap-2 text-xs border-b border-gray-100 py-1.5 last:border-b-0">
      <span className="font-mono flex-shrink-0 w-40 truncate text-gray-700" title={failure.checkId}>
        {failure.checkId}
      </span>
      <span className="flex-1 text-gray-600">{failure.description}</span>
      <span className="flex-shrink-0 w-24 text-right text-gray-400">
        {failure.pageNumber != null ? `Page ${failure.pageNumber}` : 'Document-level'}
      </span>
      <span className="flex-shrink-0 w-8 text-right font-mono text-gray-500">
        {failure.count > 1 ? `×${failure.count}` : ''}
      </span>
    </div>
  );
}

/**
 * result/isRunning/error are owned by the parent PacReportModal, not this
 * panel — TabsContent unmounts inactive tabs (src/components/ui/Tabs.tsx),
 * so state living here would be discarded on every tab switch. That would
 * both lose a result the operator never got to see and, worse, reset
 * isRunning on remount while the original (paid) request was still in
 * flight server-side, letting a second billable run start before the first
 * one even finished.
 */
function Axes4LiveCheckPanel({
  quota,
  result,
  isRunning,
  error,
  onRun,
}: {
  quota: Axes4QuotaStatus | null;
  result: Axes4LiveResult | null;
  isRunning: boolean;
  error: string | null;
  onRun: () => void;
}) {
  const atQuotaLimit = !!quota && quota.pagesUsedThisPeriod >= quota.pagesLimitThisPeriod;

  return (
    <div>
      {quota && (
        <p className="text-xs text-gray-500 mb-2">
          {quota.pagesUsedThisPeriod} of {quota.pagesLimitThisPeriod} pages used this period
          {' · '}resets {fmtResetDate(quota.periodResetAt)}
        </p>
      )}
      <p className="text-xs text-gray-400 italic mb-3">
        Uses real axes4 page quota. Can take up to a few minutes.
      </p>

      <Button
        variant="outline"
        size="sm"
        onClick={onRun}
        disabled={!quota || isRunning || atQuotaLimit}
        title={atQuotaLimit ? `Monthly page quota exhausted — resets ${fmtResetDate(quota?.periodResetAt ?? null)}.` : undefined}
      >
        {isRunning
          ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Running live axes4 PAC Cloud check — this can take a minute or two…</>
          : 'Run Live Check'
        }
      </Button>

      {error && (
        <div className="mt-4 py-4 text-center text-red-600 text-sm">{error}</div>
      )}

      {result && !error && (
        result.ran ? (
          <div className="mt-4">
            <div className="flex items-center gap-3 mb-3">
              <div className="bg-blue-50 border border-blue-200 rounded px-3 py-2 text-center">
                <div className="text-lg font-bold text-blue-700">{result.uaIndex?.toFixed(1) ?? '--'}</div>
                <div className="text-xs text-blue-600">UA Index</div>
              </div>
              {result.source && (
                <span className="text-xs text-gray-400">
                  Checked the {result.source} file.
                </span>
              )}
            </div>
            {result.failures.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-4">No failures reported.</p>
            ) : (
              <div className="space-y-0">
                {result.failures.map((f, i) => (
                  <Axes4FailureRow key={`${f.checkId}-${i}`} failure={f} />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 py-4 text-center text-gray-500 text-sm">
            This check could not complete. The document may have exceeded axes4's limits,
            or the service may be temporarily unavailable.
          </div>
        )
      )}
    </div>
  );
}

// ─── External PAC report upload tab ───────────────────────────────────────────
//
// Job-native counterpart to ComparisonTrialReportPage.tsx's own
// ExternalPacReportCard — same upload-a-real-PAC-tool-export-by-hand
// capability, for a regular (non-trial) job. report/isLoading/error/
// isUploading/isDeleting are owned by the parent modal (not this panel) for
// the same reason axes4Result/isAxes4Running live there: TabsContent
// unmounts inactive tabs, and losing track of an in-flight upload/delete on
// a tab switch would be confusing even though (unlike axes4) it isn't a
// billed request. The unsubmitted file/count draft is fine to live locally
// here — losing an unsaved draft on tab switch is normal form behavior, not
// data loss of a completed action.

function ExternalPacReportPanel({
  report,
  isLoading,
  error,
  isOwner,
  isUploading,
  isDeleting,
  uploadError,
  onUpload,
  onDelete,
  onRefreshDownload,
  wcag,
}: {
  report: JobExternalPacReport | null;
  isLoading: boolean;
  error: string | null;
  isOwner: boolean;
  isUploading: boolean;
  isDeleting: boolean;
  uploadError: string | null;
  onUpload: (file: File) => void;
  onDelete: () => void;
  onRefreshDownload: () => Promise<string | null>;
  wcag: WcagSlotProps;
}) {
  return (
    <div className="space-y-6">
      <section aria-label="PAC PDF/UA report">
        <h3 className="text-sm font-semibold text-gray-700 mb-1">PDF/UA report (required for certification)</h3>
        <p className="text-xs text-gray-400 mb-3">
          Upload the PDF report PAC exports for PDF/UA. Its counts are read from the file.
        </p>
        <PacReportSlot
          idPrefix="job-external-pac-report"
          noun="PAC PDF/UA report"
          report={report}
          isLoading={isLoading}
          error={error}
          isOwner={isOwner}
          isUploading={isUploading}
          isDeleting={isDeleting}
          uploadError={uploadError}
          onUpload={onUpload}
          onDelete={onDelete}
          onRefreshDownload={onRefreshDownload}
          renderCounts={(r) => (r.categories && r.categories.length > 0 ? <PacCategoryBreakdown categories={r.categories} /> : null)}
        />
      </section>
      <section aria-label="PAC WCAG report">
        <h3 className="text-sm font-semibold text-gray-700 mb-1">WCAG report (optional)</h3>
        <p className="text-xs text-gray-400 mb-3">
          PAC's WCAG report, shown for reference with its failures. It is not certification evidence.
        </p>
        <PacReportSlot
          idPrefix="job-external-pac-wcag-report"
          noun="PAC WCAG report"
          isOwner={isOwner}
          {...wcag}
          renderCounts={(r) => (r.guidelines ? <PacWcagBreakdown guidelines={r.guidelines} /> : null)}
        />
      </section>
    </div>
  );
}

interface WcagSlotProps {
  report: JobExternalPacWcagReport | null;
  isLoading: boolean;
  error: string | null;
  isUploading: boolean;
  isDeleting: boolean;
  uploadError: string | null;
  onUpload: (file: File) => void;
  onDelete: () => void;
  onRefreshDownload: () => Promise<string | null>;
}

/** WCAG guideline rows; failed rows are highlighted. */
function PacWcagBreakdown({ guidelines }: { guidelines: PacWcagGuidelineCount[] }) {
  const failing = guidelines.filter((g) => g.failed > 0);
  return (
    <div className="mb-4">
      <p className={`text-sm mb-2 ${failing.length > 0 ? 'text-red-700 font-medium' : 'text-gray-600'}`}>
        {failing.length > 0
          ? `Failed in ${failing.length} guideline${failing.length === 1 ? '' : 's'}: ${failing.map((g) => `${g.id} (${g.failed})`).join(', ')}`
          : 'No failures.'}
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-gray-500 text-left">
            <th className="font-medium py-1">Guideline</th>
            <th className="font-medium py-1 text-right">Passed</th>
            <th className="font-medium py-1 text-right">Warned</th>
            <th className="font-medium py-1 text-right">Failed</th>
          </tr>
        </thead>
        <tbody>
          {guidelines.map((g) => (
            <tr key={g.id} className={g.failed > 0 ? 'bg-red-50 text-red-800' : 'text-gray-700'}>
              <td className="py-0.5">{g.id}</td>
              <td className="py-0.5 text-right tabular-nums">{g.passed}</td>
              <td className="py-0.5 text-right tabular-nums">{g.warned}</td>
              <td className="py-0.5 text-right tabular-nums">{g.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One upload slot: shows the report (counts read from the file, or why they couldn't be), or the upload form. */
function PacReportSlot<R extends { originalFileName: string; downloadUrl: string; countsStatus?: PacCountsStatus | null; countsError?: string | null }>({
  idPrefix,
  noun,
  report,
  isLoading,
  error,
  isOwner,
  isUploading,
  isDeleting,
  uploadError,
  onUpload,
  onDelete,
  onRefreshDownload,
  renderCounts,
}: {
  idPrefix: string;
  noun: string;
  report: R | null;
  isLoading: boolean;
  error: string | null;
  isOwner: boolean;
  isUploading: boolean;
  isDeleting: boolean;
  uploadError: string | null;
  onUpload: (file: File) => void;
  onDelete: () => void;
  onRefreshDownload: () => Promise<string | null>;
  renderCounts: (r: R) => React.ReactNode;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isRefreshingDownload, setIsRefreshingDownload] = useState(false);

  const handleDownloadClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (isRefreshingDownload) return;
    setIsRefreshingDownload(true);
    try {
      const freshUrl = await onRefreshDownload();
      if (freshUrl) window.location.href = freshUrl;
    } finally {
      setIsRefreshingDownload(false);
    }
  };

  const handleUpload = () => {
    setFormError(null);
    if (!file) {
      setFormError(`Choose the ${noun} file first.`);
      return;
    }
    onUpload(file);
  };

  if (isLoading) {
    return <p className="text-sm text-gray-400 py-4 text-center">Loading…</p>;
  }

  if (error) {
    return <div className="py-4 text-center text-red-600 text-sm">{error}</div>;
  }

  if (report) {
    const counts = pacCountsState(report);
    return (
      <div>
        <p className="text-xs text-gray-400 mb-3">{report.originalFileName}</p>
        {counts.readable ? (
          renderCounts(report)
        ) : (
          <div role="alert" className="mb-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {counts.message}
          </div>
        )}
        <div className="flex items-center gap-4">
          <a
            href={report.downloadUrl}
            onClick={handleDownloadClick}
            aria-disabled={isRefreshingDownload}
            className={`text-xs font-medium text-blue-600 hover:text-blue-700 ${isRefreshingDownload ? 'opacity-50 pointer-events-none' : ''}`}
          >
            {isRefreshingDownload ? 'Preparing…' : 'Download'}
          </a>
          {isOwner && (
            <button
              onClick={onDelete}
              disabled={isDeleting}
              className="text-xs text-red-600 hover:text-red-700 disabled:opacity-50"
            >
              {isDeleting ? 'Removing…' : 'Remove'}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!isOwner) {
    return <p className="text-sm text-gray-400 py-4 text-center">No {noun} has been uploaded for this job.</p>;
  }

  return (
    <div>
      <div className="mb-3">
        <label htmlFor={`${idPrefix}-file`} className="block text-xs font-medium text-gray-600 mb-1">{noun} (PDF)</label>
        <input
          id={`${idPrefix}-file`}
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-sm text-gray-600 file:mr-3 file:py-1 file:px-2 file:rounded file:border file:border-gray-300 file:text-xs file:bg-white hover:file:bg-gray-50"
        />
      </div>
      {(formError || uploadError) && <p className="text-sm text-red-600 mb-3">{formError || uploadError}</p>}
      <Button variant="outline" size="sm" onClick={handleUpload} disabled={isUploading}>
        {isUploading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
        Upload {noun}
      </Button>
    </div>
  );
}

/** The backend's own message (e.g. which PAC report belongs in a slot), else a fallback. */
function uploadErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const msg = (err.response?.data as { error?: { message?: string } } | undefined)?.error?.message;
    if (msg) return msg;
  }
  return err instanceof Error ? err.message : fallback;
}

// ─── Modal ────────────────────────────────────────────────────────────────────

interface PacReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId: string;
  /** Called once the report has successfully loaded/generated (fires each open, not just the first). */
  onGenerated?: () => void;
  /** Gates upload/delete on the External PAC Report tab — matches the backend's authorizeJob (owner/admin-only) semantics; viewing stays open to anyone who can open this modal. Defaults to false (view-only) so an omitted prop fails closed, not open. */
  isOwner?: boolean;
}

export function PacReportModal({ isOpen, onClose, jobId, onGenerated, isOwner = false }: PacReportModalProps) {
  const [report, setReport] = useState<PacReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quota is cheap/free to check (unlike actually running a live check), so
  // this fetches on open regardless of which tab is active — needed to
  // decide whether to show the axes4 tab trigger at all (hidden entirely
  // when not configured, never just a disabled dead control).
  const [axes4Quota, setAxes4Quota] = useState<Axes4QuotaStatus | null>(null);
  // Guards against two quota fetches resolving out of order (the open-effect
  // fetch and a post-run refetch could both be in flight at once) — only the
  // most recently STARTED request's response is ever applied, same pattern
  // as PdfAuditResultsPage's aiFetchRequestIdRef/aiFetchAppliedIdRef.
  const axes4QuotaRequestIdRef = useRef(0);
  const axes4QuotaAppliedIdRef = useRef(0);
  const fetchAxes4Quota = () => {
    const requestId = ++axes4QuotaRequestIdRef.current;
    getAxes4QuotaStatus()
      .then((q) => {
        if (requestId <= axes4QuotaAppliedIdRef.current) return;
        axes4QuotaAppliedIdRef.current = requestId;
        setAxes4Quota(q);
      })
      .catch(() => {
        if (requestId <= axes4QuotaAppliedIdRef.current) return;
        axes4QuotaAppliedIdRef.current = requestId;
        // Clear rather than leave a stale value showing — a formerly-
        // configured environment must not keep exposing the paid-run
        // control, and a stale exhausted quota must not keep blocking a
        // now-valid run, just because this particular refresh failed.
        setAxes4Quota(null);
      });
  };
  useEffect(() => {
    if (!isOpen) return;
    setAxes4Quota(null);
    fetchAxes4Quota();
  }, [isOpen]);

  // Lifted out of Axes4LiveCheckPanel — TabsContent unmounts inactive tabs,
  // so result/isRunning/error must live here or switching away mid-request
  // and back would both lose the result and (far worse) let a second,
  // separately-billed request start while the first was still in flight.
  const [axes4Result, setAxes4Result] = useState<Axes4LiveResult | null>(null);
  const [isAxes4Running, setIsAxes4Running] = useState(false);
  const [axes4Error, setAxes4Error] = useState<string | null>(null);
  const handleRunAxes4Live = async () => {
    if (isAxes4Running) return;
    setIsAxes4Running(true);
    setAxes4Error(null);
    try {
      const r = await runLivePacCheck(jobId);
      setAxes4Result(r);
      if (r.ran) fetchAxes4Quota();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 429) {
        setAxes4Error('axes4 live check rate limit reached — try again in about a minute.');
      } else {
        setAxes4Error(err instanceof Error ? err.message : 'Failed to run live axes4 check.');
      }
    } finally {
      setIsAxes4Running(false);
    }
  };

  // Read via a ref rather than a dependency, so a parent passing an inline
  // callback doesn't re-trigger the fetch below on every render. Updated in
  // a committed effect (not during render) so a discarded render can't leave
  // the fetch effect below holding a callback from work that never landed.
  const onGeneratedRef = useRef(onGenerated);
  useEffect(() => {
    onGeneratedRef.current = onGenerated;
  });

  useEffect(() => {
    if (!isOpen || !jobId) return;
    // Guard against a stale response (close/reopen or jobId change) overwriting
    // current state once an earlier request resolves late.
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    getPacReport(jobId)
      .then((r) => { if (!cancelled) { setReport(r); onGeneratedRef.current?.(); } })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load PAC report';
        setError(msg);
      })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId]);

  // External PAC Report tab state -- lifted to the modal for the same
  // reason as the axes4 state above (TabsContent unmounts inactive tabs).
  const [externalReport, setExternalReport] = useState<JobExternalPacReport | null>(null);
  const [isExternalLoading, setIsExternalLoading] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [isUploadingExternal, setIsUploadingExternal] = useState(false);
  const [externalUploadError, setExternalUploadError] = useState<string | null>(null);
  const [isDeletingExternal, setIsDeletingExternal] = useState(false);

  const refetchExternalReport = (): Promise<JobExternalPacReport | null> =>
    getJobExternalPacReport(jobId).then((r) => { setExternalReport(r); return r; });

  useEffect(() => {
    if (!isOpen || !jobId) return;
    let cancelled = false;
    setIsExternalLoading(true);
    setExternalError(null);
    getJobExternalPacReport(jobId)
      .then((r) => { if (!cancelled) setExternalReport(r); })
      .catch((err: unknown) => {
        if (cancelled) return;
        setExternalError(err instanceof Error ? err.message : 'Failed to load external PAC report');
      })
      .finally(() => { if (!cancelled) setIsExternalLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId]);

  const handleUploadExternal = async (file: File) => {
    setIsUploadingExternal(true);
    setExternalUploadError(null);
    try {
      const { uploadId } = await uploadJobExternalPacReportFile(jobId, file);
      // No counts are sent: the backend reads them from the file.
      const report = await confirmJobExternalPacReportUpload(jobId, {
        ...(uploadId ? { uploadId } : {}),
        originalFileName: file.name,
        mimeType: file.type || 'application/pdf',
      });
      setExternalReport(report);
    } catch (err) {
      setExternalUploadError(uploadErrorMessage(err, 'Failed to upload the PAC PDF/UA report — please retry.'));
    } finally {
      setIsUploadingExternal(false);
    }
  };

  // The optional WCAG report: same lifted-state reasoning as above.
  const [wcagReport, setWcagReport] = useState<JobExternalPacWcagReport | null>(null);
  const [isWcagLoading, setIsWcagLoading] = useState(false);
  const [wcagError, setWcagError] = useState<string | null>(null);
  const [isUploadingWcag, setIsUploadingWcag] = useState(false);
  const [wcagUploadError, setWcagUploadError] = useState<string | null>(null);
  const [isDeletingWcag, setIsDeletingWcag] = useState(false);

  useEffect(() => {
    if (!isOpen || !jobId) return;
    let cancelled = false;
    setIsWcagLoading(true);
    setWcagError(null);
    getJobPacWcagReport(jobId)
      .then((r) => { if (!cancelled) setWcagReport(r); })
      .catch((err: unknown) => {
        if (cancelled) return;
        setWcagError(err instanceof Error ? err.message : 'Failed to load the PAC WCAG report');
      })
      .finally(() => { if (!cancelled) setIsWcagLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId]);

  const handleUploadWcag = async (file: File) => {
    setIsUploadingWcag(true);
    setWcagUploadError(null);
    try {
      const { uploadId } = await uploadJobPacWcagReportFile(jobId, file);
      setWcagReport(await confirmJobPacWcagReportUpload(jobId, { uploadId, originalFileName: file.name, mimeType: file.type || 'application/pdf' }));
    } catch (err) {
      setWcagUploadError(uploadErrorMessage(err, 'Failed to upload the PAC WCAG report — please retry.'));
    } finally {
      setIsUploadingWcag(false);
    }
  };

  const handleDeleteWcag = async () => {
    setIsDeletingWcag(true);
    try {
      await deleteJobPacWcagReport(jobId);
      setWcagReport(null);
    } finally {
      setIsDeletingWcag(false);
    }
  };

  const handleRefreshWcagDownload = async (): Promise<string | null> => {
    const fresh = await getJobPacWcagReport(jobId);
    setWcagReport(fresh);
    return fresh?.downloadUrl ?? null;
  };

  const handleDeleteExternal = async () => {
    setIsDeletingExternal(true);
    try {
      await deleteJobExternalPacReport(jobId);
      setExternalReport(null);
    } finally {
      setIsDeletingExternal(false);
    }
  };

  // The presigned URL is generated fresh per fetch, so on a long-lived tab
  // the one baked into externalReport can go stale (S3 403s on click) --
  // refetch right before navigating rather than trusting a URL that may be old.
  const handleRefreshExternalDownload = async (): Promise<string | null> => {
    const fresh = await refetchExternalReport();
    return fresh?.downloadUrl ?? null;
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Matterhorn Protocol 1.1 Compliance Report</DialogTitle>
          <DialogDescription>
            {report
              ? `${report.fileName} · ${report.summary.total} conditions across 31 checkpoints`
              : 'PDF/UA-1 accessibility compliance assessment'
            }
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto pr-1">
          <Tabs defaultValue="ninja">
            <TabsList>
              <TabsTrigger value="ninja">Ninja Report</TabsTrigger>
              {axes4Quota?.configured && (
                <TabsTrigger value="axes4">axes4 Live Check</TabsTrigger>
              )}
              <TabsTrigger value="external">External PAC Report</TabsTrigger>
            </TabsList>

            <TabsContent value="ninja">
              {isLoading && (
                <div className="flex items-center justify-center py-16 text-gray-400">
                  <Loader2 className="h-6 w-6 animate-spin mr-2" />
                  Generating report…
                </div>
              )}

              {error && (
                <div className="py-8 text-center text-red-600 text-sm">{error}</div>
              )}

              {report && !isLoading && (
                <>
                  <SummaryBar report={report} />

                  <div className="space-y-1.5">
                    {report.checkpoints.map((cp) => (
                      <CheckpointRow key={cp.id} cp={cp} />
                    ))}
                  </div>

                  <p className="mt-4 text-xs text-gray-400 italic text-center">
                    UNTESTED conditions are not confirmed passing. This report does not constitute
                    full PDF/UA-1 certification.
                  </p>
                </>
              )}
            </TabsContent>

            {axes4Quota?.configured && (
              <TabsContent value="axes4">
                <Axes4LiveCheckPanel
                  quota={axes4Quota}
                  result={axes4Result}
                  isRunning={isAxes4Running}
                  error={axes4Error}
                  onRun={handleRunAxes4Live}
                />
              </TabsContent>
            )}

            <TabsContent value="external">
              <ExternalPacReportPanel
                report={externalReport}
                isLoading={isExternalLoading}
                error={externalError}
                isOwner={isOwner}
                isUploading={isUploadingExternal}
                isDeleting={isDeletingExternal}
                uploadError={externalUploadError}
                onUpload={handleUploadExternal}
                onDelete={handleDeleteExternal}
                onRefreshDownload={handleRefreshExternalDownload}
                wcag={{
                  report: wcagReport,
                  isLoading: isWcagLoading,
                  error: wcagError,
                  isUploading: isUploadingWcag,
                  isDeleting: isDeletingWcag,
                  uploadError: wcagUploadError,
                  onUpload: handleUploadWcag,
                  onDelete: handleDeleteWcag,
                  onRefreshDownload: handleRefreshWcagDownload,
                }}
              />
            </TabsContent>
          </Tabs>
        </div>

        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
