/**
 * PDF Remediation Types
 *
 * TypeScript interfaces and types for PDF remediation workflow
 */

/**
 * Remediation plan containing all tasks needed to fix accessibility issues
 */
export interface RemediationPlan {
  /** Job ID this plan belongs to */
  jobId: string;
  /** Name of the PDF file being remediated */
  fileName: string;
  /** Total number of accessibility issues found */
  totalIssues: number;
  /** Number of issues that can be automatically fixed */
  autoFixableCount: number;
  /** Number of auto-fixable issues that have been completed */
  completedAutoFixCount?: number;
  /** Number of issues requiring quick fixes (guided workflow) */
  quickFixCount: number;
  /** Number of quick-fix issues that have been completed */
  completedQuickFixCount?: number;
  /** Number of issues requiring manual intervention */
  manualFixCount: number;
  /** List of remediation tasks */
  tasks: RemediationTask[];
  /** URL to the remediated PDF file (if auto-fix has been run) */
  remediatedFileUrl?: string;
  /** When the plan was created */
  createdAt: string;
}

/**
 * Individual remediation task for a specific issue
 */
export interface RemediationTask {
  /** Unique task identifier */
  id: string;
  /** Reference to the accessibility issue ID */
  issueId: string;
  /** Issue code (e.g., "PDF-IMAGE-NO-ALT") */
  issueCode: string;
  /** Human-readable description of the issue */
  description: string;
  /** Severity level (critical, serious, moderate, minor) */
  severity: string;
  /** Type of fix required */
  type: FixType;
  /** Current status of the task */
  status: TaskStatus;
  /** File path where the issue was found */
  filePath?: string;
  /** Specific location within the file */
  location?: string;
}

/**
 * Task completion status
 */
export type TaskStatus =
  | 'PENDING'       // Not started
  | 'IN_PROGRESS'   // Currently being worked on
  | 'COMPLETED'     // Successfully fixed
  | 'FAILED'        // Fix attempt failed
  | 'SKIPPED';      // User chose to skip

/**
 * Type of fix required for an issue
 */
export type FixType =
  | 'AUTO_FIXABLE'  // Can be automatically fixed by the system
  | 'QUICK_FIX'     // Requires user input through guided workflow
  | 'MANUAL';       // Requires manual intervention in PDF editor

/**
 * Summary statistics for a remediation plan
 */
export interface RemediationSummary {
  /** Total number of tasks */
  total: number;
  /** Tasks by status */
  byStatus: {
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
    skipped: number;
  };
  /** Tasks by type */
  byType: {
    autoFixable: number;
    quickFix: number;
    manual: number;
  };
  /** Overall completion percentage (0-100) */
  completionPercentage: number;
}

/**
 * Request to update task status
 */
export interface UpdateTaskStatusRequest {
  /** New status for the task */
  status: TaskStatus;
  /** Optional error message if status is FAILED */
  errorMessage?: string;
  /** Optional notes about the status change */
  notes?: string;
}

/**
 * Response after updating task status
 */
export interface UpdateTaskStatusResponse {
  /** Updated task */
  task: RemediationTask;
  /** Updated plan summary */
  summary: RemediationSummary;
}

/**
 * Result of an auto-remediation operation
 */
export interface AutoRemediationResult {
  /** Whether remediation was successful */
  success: boolean;
  /** Job ID */
  jobId: string;
  /** File name */
  fileName: string;
  /** Total number of tasks attempted */
  totalTasks: number;
  /** Number of successfully completed tasks */
  completedTasks: number;
  /** Number of failed tasks */
  failedTasks: number;
  /** Number of skipped tasks */
  skippedTasks: number;
  /** Details of each modification */
  modifications: Array<{
    taskId: string;
    issueCode: string;
    action: string;
    success: boolean;
    error?: string;
  }>;
  /** URL of the remediated PDF file (for download) */
  remediatedFileUrl?: string;
  /** Path to backup of original file */
  backupPath?: string;
  /** Error message if remediation failed */
  error?: string;
}

/**
 * Preview of what will change before applying a quick fix
 */
export interface QuickFixPreview {
  /** Current value of the field (null if empty) */
  before: string;
  /** Proposed new value */
  after: string;
  /** Field being modified */
  field: string;
}

/**
 * Request to apply a quick fix
 */
export interface QuickFixRequest {
  /** Field to modify (language, title, metadata, creator) */
  field: string;
  /** New value for the field */
  value: string;
}

/**
 * Result of applying a quick fix
 */
export interface QuickFixResult {
  /** Whether the fix was successful */
  success: boolean;
  /** Task ID that was updated */
  taskId: string;
  /** Details of the modification made */
  modification: {
    /** Description of what was changed */
    description: string;
    /** Previous value */
    before: string;
    /** New value */
    after: string;
  };
  /** URL of the remediated PDF file */
  remediatedFileUrl?: string;
}

/**
 * Result of re-auditing a remediated PDF
 */
export interface ReauditComparisonResult {
  /** Whether the re-audit was successful */
  success: boolean;
  /** Job ID */
  jobId: string;
  /** Original audit ID */
  originalAuditId: string;
  /** New audit ID from re-audit */
  reauditId: string;
  /** File name */
  fileName: string;
  /** Issue comparison between original and re-audit */
  comparison: IssueComparison;
  /** Success metrics */
  metrics: SuccessMetrics;
  /** URL of the remediated PDF file */
  remediatedFileUrl?: string;
}

/**
 * Comparison of issues between original and re-audit
 */
export interface IssueComparison {
  /** Issues that were successfully resolved */
  resolved: Issue[];
  /** Issues that still remain */
  remaining: Issue[];
  /** New issues introduced (regressions) */
  regressions: Issue[];
}

/**
 * Success metrics for remediation
 */
export interface SuccessMetrics {
  /** Total issues in original audit */
  totalOriginal: number;
  /** Total issues in new audit */
  totalNew: number;
  /** Number of resolved issues */
  resolvedCount: number;
  /** Number of remaining issues */
  remainingCount: number;
  /** Number of regressions */
  regressionCount: number;
  /** Resolution rate (0-100) */
  resolutionRate: number;
  /** Critical issues resolved */
  criticalResolved: number;
  /** Critical issues remaining */
  criticalRemaining: number;
  /** Breakdown by severity */
  severityBreakdown: {
    critical: { resolved: number; remaining: number };
    serious: { resolved: number; remaining: number };
    moderate: { resolved: number; remaining: number };
    minor: { resolved: number; remaining: number };
  };
}

/**
 * Accessibility issue
 */
export interface Issue {
  /** Issue code */
  code: string;
  /** Severity level */
  severity: string;
  /** Issue description */
  message: string;
  /** Page number */
  page?: number;
  /** Location details */
  location?: string;
}

/**
 * One regression's page-level detail (R02-F01) -- the item shape proposed
 * for RemediationCycleEvent.regressionDetailsJson below.
 */
export interface RegressionDetailItem {
  code: string;
  matterhornCheckpoint?: string | null;
  page?: number | null;
  message: string;
  /** Reappeared from an earlier round of this run vs. newly exposed once earlier fixes landed -- same split as trueRegressionsByCode/newlyRevealedByCode. */
  kind: 'true_regression' | 'newly_revealed';
  before?: { message: string; page?: number | null } | null;
}

/**
 * Page-level detail behind regressionsByCode/trueRegressionsByCode/
 * newlyRevealedByCode on RemediationHistoryEvent below (R02-F01) -- same
 * capped/truncated convention as apply_fixes's own applyErrorsJson. Only
 * ever populated on a 'reaudit' event, and only once the backend ships it;
 * undefined/null on every row recorded before then, so callers must fall
 * back to the byCode tallies.
 */
export interface RegressionDetails {
  regressions: RegressionDetailItem[];
  totalRegressions: number;
  truncated: boolean;
}

/** What kind of action a remediation-history event records. */
export type RemediationHistoryAction =
  | 'apply_fixes'
  | 'reaudit'
  | 'ai_analysis'
  | 'auto_loop_summary'
  | 'extra_round_new_figures'
  | 'figures_left_without_alt';

/**
 * Same source values as the remediation-cycle lock (RemediationCycleSource in
 * services/api.ts), plus 'auto_loop' — Comparison Study Auto Mode's own
 * unattended analyze/apply/re-audit loop acquires the same lock, but wasn't
 * reflected here yet.
 */
export type RemediationHistoryEventSource =
  | 'apply_all'
  | 'apply_single'
  | 'reaudit_pdf_upload'
  | 'reaudit_current_file'
  | 'auto_loop'
  | 'analyze_job';

/**
 * One recorded step within a remediation cycle (e.g. an apply-all cycle
 * produces an apply_fixes event followed by a reaudit event, both sharing
 * one cycleNumber). Count/rate fields are only populated for the action
 * types they're relevant to — apply_fixes reports appliedCount/failedCount,
 * reaudit reports resolvedCount/remainingCount/regressionCount/resolutionRate.
 */
export interface RemediationHistoryEvent {
  action: RemediationHistoryAction;
  source: RemediationHistoryEventSource;
  status: 'completed' | 'failed';
  appliedCount?: number | null;
  failedCount?: number | null;
  resolvedCount?: number | null;
  remainingCount?: number | null;
  regressionCount?: number | null;
  resolutionRate?: number | null;
  errorMessage?: string | null;
  triggeredBy?: string | null;
  startedAt: string;
  completedAt?: string | null;
  /** Per-issue-code counts behind resolvedCount/regressionCount -- only
   * ever populated on a 'reaudit' event. See the backend Prisma field's
   * own doc comment (RemediationCycleEvent.resolvedByCode/regressionsByCode). */
  resolvedByCode?: Record<string, number> | null;
  regressionsByCode?: Record<string, number> | null;
  /**
   * Split of regressionCount/regressionsByCode above into issues that
   * reappeared from an earlier round of THIS run (trueRegressionCount/
   * trueRegressionsByCode) vs. new problems exposed once earlier fixes
   * landed (newlyRevealedCount/newlyRevealedByCode). Only ever populated
   * on a 'reaudit' event; null on rows recorded before this split existed
   * -- see the backend Prisma field's own doc comment
   * (RemediationCycleEvent.trueRegressionCount and friends).
   */
  trueRegressionCount?: number | null;
  newlyRevealedCount?: number | null;
  trueRegressionsByCode?: Record<string, number> | null;
  newlyRevealedByCode?: Record<string, number> | null;
  /** See RegressionDetails' own doc comment above. */
  regressionDetailsJson?: RegressionDetails | null;
}

/**
 * One remediation cycle's events, grouped by the lock's cycleNumber. Display
 * "Run N" using the run's POSITION in the sorted runs array, never the
 * literal cycleNumber — cycleNumber is an internal monotonic counter that
 * also increments on cycles producing no history event (e.g. an apply-all
 * with nothing to apply, or a rejected 409 attempt), so it can have gaps.
 */
export interface RemediationHistoryRun {
  cycleNumber: number;
  events: RemediationHistoryEvent[];
}

/** Mirrors backend ApplyFailureCategory (apply-failure-classification.ts). */
export type ApplyFailureCategory = 'correctly_skipped' | 'likely_resolved' | 'needs_investigation';

/**
 * One (suggestionType, reason) bucket of a job's permanently-failed AI
 * suggestions — the Apply Failure Report's unit of display. Pre-sorted by
 * the backend: needs_investigation groups first (most actionable), then
 * likely_resolved, then correctly_skipped, each by count descending.
 */
export interface ApplyFailureGroup {
  suggestionType: string;
  reason: string;
  category: ApplyFailureCategory;
  categoryLabel: string;
  explanation: string;
  count: number;
  issueIds: string[];
}

export interface ApplyFailureReport {
  totalFailed: number;
  groups: ApplyFailureGroup[];
}

export interface HandoffNoteRemainingIssue {
  code: string;
  disposition: string;
  count: number;
}

export interface HandoffNoteAutoRemediation {
  roundsCompleted: number;
  maxRounds: number;
  stopReason: string | null;
  costSpentUsd: number;
  stoppedAt: string | null;
}

export interface HandoffNoteTeamReview {
  outcome: string;
  reviewedAt: string;
  reviewedBy: string;
  notes: string | null;
}

/**
 * A factual cover note for handing a remediated file to an external QC
 * partner — every field read from the job's own real records on the
 * backend (pdf-remediation.controller.ts's getHandoffNote), nothing
 * templated. Does NOT carry a "manual Full QC pass completed" field: the
 * backend has no system-of-record for that, so HandoffNoteModal gates
 * generation on an explicit confirmation checkbox instead.
 */
export interface HandoffNote {
  fileName: string;
  generatedAt: string;
  score: number | null;
  totalRemaining: number;
  remainingIssues: HandoffNoteRemainingIssue[];
  autoRemediation: HandoffNoteAutoRemediation | null;
  teamReview: HandoffNoteTeamReview | null;
}
