import type { IssueSeverity } from './accessibility.types';
import type { TeamReviewRecord } from './team.types';

/**
 * Timestamp type for ISO 8601 formatted date strings
 * @example "2024-01-15T10:30:00.000Z"
 */
export type ISODateString = string;

// PDF Audit Status Types
export type PdfAuditStatus = 'pending' | 'processing' | 'completed' | 'failed';

// Matterhorn Checkpoint Status Types
export type MatterhornCheckpointStatus = 'passed' | 'failed' | 'not-applicable';

// Constants for runtime use
export const PDF_AUDIT_STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;
export const MATTERHORN_CHECKPOINT_STATUSES = ['passed', 'failed', 'not-applicable'] as const;

/**
 * PDF document metadata extracted during audit
 */
export interface PdfMetadata {
  /** Document title from PDF metadata */
  title?: string;
  /** Author name from PDF metadata */
  author?: string;
  /** Application that created the original document */
  creator?: string;
  /** Application that produced the PDF */
  producer?: string;
  /** PDF specification version (e.g., "1.7", "2.0") */
  pdfVersion: string;
  /** Whether the PDF contains accessibility tags */
  isTagged: boolean;
  /** Whether the PDF has a valid structure tree for accessibility */
  hasStructureTree: boolean;
  /** Primary language of the document (ISO 639 code) */
  language?: string;
  /** Logical page labels from PDF PageLabels catalog (e.g. ['i', 'ii', 'iii', '1', '2']) */
  pageLabels?: string[];
}

/**
 * Individual Matterhorn Protocol checkpoint result
 * @see https://www.pdfa.org/resource/the-matterhorn-protocol/
 */
export interface MatterhornCheckpoint {
  /** Matterhorn checkpoint identifier (e.g., "01-001", "07-002") */
  id: string;
  /** Human-readable description of the checkpoint requirement */
  description: string;
  /** Validation status of this checkpoint */
  status: MatterhornCheckpointStatus;
  /** Number of issues found for this checkpoint (0 if passed) */
  issueCount: number;
  /** 0-100: how much of the document is actually clean of this checkpoint's issues (page-density-weighted). Complements `status`, which stays strict (any issue = failed). Undefined on jobs audited before this field existed. */
  completionRatio?: number;
}

/**
 * Matterhorn Protocol category grouping related checkpoints
 */
export interface MatterhornCategory {
  /** Category identifier (e.g., "01", "07") */
  id: string;
  /** Human-readable category name (e.g., "Document", "Fonts") */
  name: string;
  /** List of checkpoints within this category */
  checkpoints: MatterhornCheckpoint[];
}

/**
 * Summary of Matterhorn Protocol compliance checks
 * Provides high-level overview of PDF/UA validation results
 * @see https://www.pdfa.org/resource/the-matterhorn-protocol/
 */
export interface MatterhornSummary {
  /** Total number of Matterhorn checkpoints evaluated */
  totalCheckpoints: number;
  /** Number of checkpoints that passed validation */
  passed: number;
  /** Number of checkpoints that failed validation */
  failed: number;
  /** Number of checkpoints not applicable to this document */
  notApplicable: number;
  /** Grouped checkpoint results by category */
  categories: MatterhornCategory[];
  /** 0-100: page-density-weighted average compliance across all checkpoints — moves incrementally as issues are fixed, unlike passed/totalCheckpoints which only changes when a whole category hits zero issues. Undefined on jobs audited before this field existed. */
  weightedCompliance?: number;
}

/**
 * Individual accessibility issue found in PDF audit
 */
export interface PdfAuditIssue {
  /** Unique identifier for this issue */
  id: string;
  /** Rule or check identifier that detected this issue */
  ruleId: string;
  /** Severity level of the accessibility issue */
  severity: IssueSeverity;
  /** Brief summary of the issue */
  message: string;
  /** Detailed explanation of the accessibility problem */
  description: string;
  /** PDF page number where issue was found (1-indexed) */
  pageNumber?: number;
  /** XPath or element path within PDF structure tree */
  elementPath?: string;
  /** Related WCAG 2.x success criteria (e.g., ["1.1.1", "4.1.2"]) */
  wcagCriteria?: string[];
  /** Associated Matterhorn Protocol checkpoint ID */
  matterhornCheckpoint?: string;
  /** Which check engine found this issue, e.g. 'pdf-structure' (Ninja's own checks), 'verapdf', or 'pdfa11y'. Not set on issues audited before the external validators shipped. */
  source?: string;
  /**
   * Stable identity for this finding across re-audits (unlike `id`, a
   * per-run sequential counter that can be reused by a different finding
   * on the next audit). Computed server-side by buildIssueFingerprint and
   * matched against AiAnalysis.issueFingerprint so a suggestion is only
   * shown for the issue it actually belongs to -- see QC brief Theme A
   * (internal 2026-11-23 QC brief).
   */
  fingerprint?: string;
  /** Recommended remediation action */
  suggestedFix?: string;
  /**
   * Spatial location of the issue on the page, in PDF points (top-left origin).
   * Optional — only present when the backend audit emits coordinates. The PDF
   * preview highlights the issue when this is set and skips it otherwise.
   * Mirrors the backend's optional boundingBox (base-audit.service.ts).
   */
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
    pageWidth?: number;
    pageHeight?: number;
  };
  /**
   * Set on checks that flag a best-practice gap rather than a scored
   * accessibility failure (e.g. a text-only cross-reference with no
   * underlying Link annotation) -- true out of Matterhorn/WCAG's own
   * conformance requirements, so it's excluded from severity counts and
   * shown under its own "Best practice (not scored)" label instead.
   * Absent/false on every other issue.
   */
  advisory?: boolean;
}

/**
 * Complete PDF accessibility audit result
 */
export interface PdfAuditResult {
  /** Unique identifier for this audit result */
  id: string;
  /** Associated job ID that generated this audit */
  jobId: string;
  /** Original PDF filename */
  fileName: string;
  /** File size in bytes */
  fileSize: number;
  /** Total number of pages in the PDF */
  pageCount: number;
  /** Overall accessibility score (0-100) */
  score: number;
  /** Current status of the audit process */
  status: PdfAuditStatus;
  /** Timestamp when audit was initiated */
  createdAt: ISODateString;
  /** Timestamp when audit completed (if finished) */
  completedAt?: ISODateString;
  /** List of accessibility issues found */
  issues: PdfAuditIssue[];
  /** Matterhorn Protocol compliance summary */
  matterhornSummary: MatterhornSummary;
  /** Extracted PDF document metadata */
  metadata: PdfMetadata;
  /** Which auto-tagger ran, if any (only set when autoTagStatus is 'complete') */
  taggerSource?: 'seam-c' | 'adobe' | null;
  /** Outcome of the auto-tagging step run before the audit */
  autoTagStatus?: 'complete' | 'failed' | 'skipped' | null;
  /** Error message if autoTagStatus is 'failed' */
  autoTagError?: string | null;
  /** Why tagging was skipped, when autoTagStatus is 'skipped' */
  autoTagSkipReason?: 'already-tagged' | 'no-tagger-configured' | null;
  /**
   * Whether the current viewer owns this job -- lets the frontend decide
   * whether to show the Team Review panel (never shown to the owner).
   * Always present on this route's COMPLETED response (see
   * pdf.controller.ts's getAuditResult); optional here only because other
   * code in this codebase (tests, mocks, older cached data) may omit it.
   */
  isOwner?: boolean;
  /**
   * Existing Team Review spot-check history for this job, newest first.
   * Always present (possibly empty) alongside isOwner.
   */
  teamReviews?: TeamReviewRecord[];
  /**
   * True when teamReviews[0].outcome === 'NEEDS_CORRECTION' -- the job is
   * blocked from shipment (its download/export endpoints return 403
   * BLOCKED_NEEDS_CORRECTION) until a later review records OK. Computed
   * server-side from the same most-recent-review rule as
   * review-gate.service.ts's getActiveReviewBlock; always present alongside
   * isOwner/teamReviews.
   */
  reviewBlocked?: boolean;
  /**
   * Job options recorded at upload, read-only -- always present alongside
   * isOwner/teamReviews (see pdf.controller.ts's getAuditResult). The
   * boolean options and altTextAutoApplyThreshold use the same
   * override/tenantDefault/effective shape as GET /pdf/:jobId/settings
   * (Theme F's contract) -- though the job-level threshold override isn't
   * wired into the analysis pass or that settings endpoint yet, so
   * "effective" here is this endpoint's own override-over-default read.
   * Contrast/link auto-apply have no per-job override field, so firstPass
   * is the upload-time analysis's own modes and lastPass is only set when
   * a later pass changed it (auto-escalate, a tenant-config change mid-job).
   */
  jobOptions?: {
    fullAutoMode: JobOptionOverride<boolean>;
    autoEscalateOnStall: JobOptionOverride<boolean>;
    produceAccessibleEpub: JobOptionOverride<boolean>;
    contrastAndLinkAutoApply: {
      firstPass: { colorContrastMode?: string; linkTextMode?: string } | null;
      lastPass: { colorContrastMode?: string; linkTextMode?: string } | null;
    };
    altTextAutoApplyThreshold: JobOptionOverride<'OFF' | 'HIGH' | 'HIGH_MEDIUM' | 'NEVER'>;
  };
}

/** override/tenantDefault/effective triple shared by every per-job option override. */
export interface JobOptionOverride<T> {
  override: T | null;
  tenantDefault: T;
  effective: T;
}

/**
 * API error structure
 */
export interface ApiError {
  /** Error code for programmatic handling */
  code: string;
  /** Human-readable error message */
  message: string;
  /** Additional error details or validation errors */
  details?: unknown[];
}

/**
 * API response wrapper for single PDF audit result (discriminated union)
 */
export type PdfAuditResponse =
  | {
      /** Request succeeded */
      success: true;
      /** The PDF audit result data */
      data: PdfAuditResult;
    }
  | {
      /** Request failed */
      success: false;
      /** Error information */
      error: ApiError;
    };

/**
 * API response wrapper for paginated list of PDF audit results (discriminated union)
 */
export type PdfAuditListResponse =
  | {
      /** Request succeeded */
      success: true;
      /** Array of PDF audit results */
      data: PdfAuditResult[];
      /** Pagination metadata */
      pagination: {
        /** Total number of results across all pages */
        total: number;
        /** Current page number (1-indexed) */
        page: number;
        /** Number of results per page */
        limit: number;
      };
    }
  | {
      /** Request failed */
      success: false;
      /** Error information */
      error: ApiError;
    };

/**
 * Filter options for querying PDF audit results and issues
 */
export interface PdfAuditFilters {
  /** Filter by audit status */
  status?: PdfAuditStatus;
  /** Filter by issue severity level */
  severity?: IssueSeverity;
  /** Filter by Matterhorn category ID (type-safe reference) */
  matterhornCategory?: MatterhornCategory['id'];
  /** Filter by specific page number */
  pageNumber?: number;
  /** Filter by page range (inclusive) */
  pageRange?: {
    /** Starting page number */
    from: number;
    /** Ending page number */
    to: number;
  };
}

// ============================================================================
// Runtime Type Guards
// ============================================================================

/**
 * Type guard to check if a value is a valid PdfAuditStatus
 */
export function isPdfAuditStatus(value: unknown): value is PdfAuditStatus {
  return typeof value === 'string' && PDF_AUDIT_STATUSES.includes(value as PdfAuditStatus);
}

/**
 * Type guard to check if a value is a valid MatterhornCheckpointStatus
 */
export function isMatterhornCheckpointStatus(value: unknown): value is MatterhornCheckpointStatus {
  return typeof value === 'string' && MATTERHORN_CHECKPOINT_STATUSES.includes(value as MatterhornCheckpointStatus);
}

/**
 * Type guard to check if a value is a valid IssueSeverity
 */
export function isIssueSeverity(value: unknown): value is IssueSeverity {
  return (
    typeof value === 'string' &&
    (value === 'critical' || value === 'serious' || value === 'moderate' || value === 'minor')
  );
}

/**
 * Type guard to validate PdfMetadata structure
 */
export function isPdfMetadata(value: unknown): value is PdfMetadata {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.pdfVersion === 'string' &&
    typeof obj.isTagged === 'boolean' &&
    typeof obj.hasStructureTree === 'boolean'
  );
}

/**
 * Type guard to validate MatterhornSummary structure
 */
export function isMatterhornSummary(value: unknown): value is MatterhornSummary {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.totalCheckpoints === 'number' &&
    typeof obj.passed === 'number' &&
    typeof obj.failed === 'number' &&
    typeof obj.notApplicable === 'number' &&
    Array.isArray(obj.categories)
  );
}

/**
 * Type guard to validate PdfAuditIssue structure
 */
export function isPdfAuditIssue(value: unknown): value is PdfAuditIssue {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;

  // Validate required fields
  if (
    typeof obj.id !== 'string' ||
    typeof obj.ruleId !== 'string' ||
    !isIssueSeverity(obj.severity) ||
    typeof obj.message !== 'string' ||
    typeof obj.description !== 'string'
  ) {
    return false;
  }

  // Validate optional fields when present
  if (obj.pageNumber !== undefined && typeof obj.pageNumber !== 'number') return false;
  if (obj.elementPath !== undefined && typeof obj.elementPath !== 'string') return false;
  if (obj.matterhornCheckpoint !== undefined && typeof obj.matterhornCheckpoint !== 'string') return false;
  if (obj.suggestedFix !== undefined && typeof obj.suggestedFix !== 'string') return false;

  // Validate boundingBox shape when present (coordinates feed overlay math)
  if (obj.boundingBox !== undefined) {
    if (typeof obj.boundingBox !== 'object' || obj.boundingBox === null) return false;
    const bb = obj.boundingBox as Record<string, unknown>;
    if (
      typeof bb.x !== 'number' ||
      typeof bb.y !== 'number' ||
      typeof bb.width !== 'number' ||
      typeof bb.height !== 'number'
    ) {
      return false;
    }
    if (bb.pageWidth !== undefined && typeof bb.pageWidth !== 'number') return false;
    if (bb.pageHeight !== undefined && typeof bb.pageHeight !== 'number') return false;
  }

  // Validate wcagCriteria is array of strings when present
  if (obj.wcagCriteria !== undefined) {
    if (!Array.isArray(obj.wcagCriteria)) return false;
    if (!obj.wcagCriteria.every((item) => typeof item === 'string')) return false;
  }

  return true;
}

/**
 * Type guard to validate PdfAuditResult structure
 */
export function isPdfAuditResult(value: unknown): value is PdfAuditResult {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;

  // Validate required fields
  if (
    typeof obj.id !== 'string' ||
    typeof obj.jobId !== 'string' ||
    typeof obj.fileName !== 'string' ||
    typeof obj.fileSize !== 'number' ||
    typeof obj.pageCount !== 'number' ||
    typeof obj.score !== 'number' ||
    !isPdfAuditStatus(obj.status) ||
    typeof obj.createdAt !== 'string' ||
    !isPdfMetadata(obj.metadata) ||
    !isMatterhornSummary(obj.matterhornSummary)
  ) {
    return false;
  }

  // Validate issues array and its elements
  if (!Array.isArray(obj.issues)) return false;
  if (!obj.issues.every((issue) => isPdfAuditIssue(issue))) return false;

  // Validate optional completedAt field
  if (obj.completedAt !== undefined && typeof obj.completedAt !== 'string') return false;

  return true;
}

/**
 * Type guard to validate successful PdfAuditResponse
 */
export function isPdfAuditResponse(value: unknown): value is PdfAuditResponse {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;

  if (obj.success === true) {
    return isPdfAuditResult(obj.data);
  }

  if (obj.success === false) {
    return (
      typeof obj.error === 'object' &&
      obj.error !== null &&
      typeof (obj.error as Record<string, unknown>).code === 'string' &&
      typeof (obj.error as Record<string, unknown>).message === 'string'
    );
  }

  return false;
}

/**
 * Type guard to validate successful PdfAuditListResponse
 */
export function isPdfAuditListResponse(value: unknown): value is PdfAuditListResponse {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;

  if (obj.success === true) {
    // Validate data array
    if (!Array.isArray(obj.data)) return false;
    if (!obj.data.every((item) => isPdfAuditResult(item))) return false;

    // Validate pagination object structure
    if (typeof obj.pagination !== 'object' || obj.pagination === null) return false;
    const pagination = obj.pagination as Record<string, unknown>;
    if (
      typeof pagination.total !== 'number' ||
      typeof pagination.page !== 'number' ||
      typeof pagination.limit !== 'number'
    ) {
      return false;
    }

    return true;
  }

  if (obj.success === false) {
    return (
      typeof obj.error === 'object' &&
      obj.error !== null &&
      typeof (obj.error as Record<string, unknown>).code === 'string' &&
      typeof (obj.error as Record<string, unknown>).message === 'string'
    );
  }

  return false;
}
