import React, { useState, useCallback, useRef, useEffect } from 'react';
import { Upload, FileText, CheckCircle, AlertCircle, Loader2, X, ArrowRight, Sparkles } from 'lucide-react';
import { Button } from '../ui/Button';
import { Progress } from '../ui/Progress';
import { Alert } from '../ui/Alert';
import { cn } from '@/utils/cn';
import { api, getErrorMessage } from '@/services/api';
import { uploadService } from '@/services/upload.service';
import { tenantConfigService } from '@/services/tenant-config.service';
import { useJobPolling, JobData } from '@/hooks/useJobPolling';
import { PdfJobProgressPanel } from '@/components/pdf/PdfJobProgressPanel';
import { detectFileType, getAcceptedMimeTypes, DocumentFileType } from '@/utils/fileUtils';
import { computeUploadProgressStats, formatBytes } from '@/utils/uploadProgress';
import { formatDuration } from '@/utils/duration';
import type { AuditSummary } from '@/types/audit.types';

type UploadState = 'idle' | 'uploading' | 'queued' | 'processing' | 'complete' | 'error';

interface DocumentUploaderProps {
  acceptedFileTypes?: Array<'epub' | 'pdf'>;
  endpoints?: {
    epub?: {
      directUpload?: string;
      auditFile?: string;
    };
    pdf?: {
      directUpload?: string;
      auditFile?: string;
    };
  };
  onUploadComplete?: (result: AuditSummary) => void;
  /**
   * Fires as soon as a job ID exists (right after upload, before the audit
   * or AI analysis have even started) -- opt-in, so only a caller that
   * passes this prop changes behavior. PdfAccessibilityPage uses it to
   * navigate to /pdf/audit/:jobId immediately, removing the window where
   * a browser refresh on this page (pure component state, no job ID in
   * the URL) loses the completed-audit view entirely. When this fires,
   * handleUpload returns before starting this component's own polling --
   * the destination page (/pdf/audit/:jobId) has its own.
   */
  onJobCreated?: (jobId: string) => void;
  onError?: (error: string) => void;
  /**
   * PDF-only: when a Team Leader has picked an Executive to assign this
   * upload to instead of uploading for themselves. Threaded into whichever
   * upload call site actually fires (direct multipart FormData, or the
   * JSON auditFile fallback after a presigned S3 upload) -- omitted
   * entirely for a normal self-upload, matching the backend's own "absent
   * or equal to the caller's own id" self-upload contract.
   */
  assigneeUserId?: string;
  /**
   * PDF-only: upload-time override for "Full Auto Mode" (ninja-backend#823)
   * -- when explicitly true, this job skips the manual "Start Auto
   * Remediation" click and auto-starts Auto Mode itself once its initial
   * audit + AI analysis complete. Omitted (not false) when the operator
   * leaves the checkbox unchecked, so the job inherits whatever the
   * tenant's own aiRemediation.fullAutoModeDefault setting is instead of
   * forcing it off -- same "absent means inherit" contract as
   * assigneeUserId above, just for a boolean instead of an id.
   */
  fullAutoMode?: boolean;
  /**
   * PDF-only: upload-time override for "Auto-escalate on stall"
   * (ninja-backend#826/#827) -- same "absent means inherit the tenant
   * default" contract as fullAutoMode above. Only matters in practice
   * alongside fullAutoMode: true, since that's the one path where Auto Mode
   * starts itself with nobody available to set this afterward via the
   * per-job Settings menu on the Audit Results page before the run's own
   * escalation check (resolved once, at loop start) already locked in the
   * tenant default.
   */
  autoEscalateOnStall?: boolean;
  /**
   * PDF-only: upload-time override for "Full QC" -- same "absent means
   * inherit the tenant's own aiRemediation.fullQCDefault setting" contract
   * as fullAutoMode/autoEscalateOnStall above. Gates visibility of the
   * page-by-page "Review structure tags" mode on the Audit Results page
   * for this file; set only here (no PATCH support after upload).
   */
  fullQC?: boolean;
  /**
   * PDF-only, EPUB-from-certified-PDF: "Also produce accessible EPUB" for
   * this file. Same "absent means inherit the tenant default
   * (aiRemediation.epubFromPdfDefault)" contract as fullQC above.
   */
  produceAccessibleEpub?: boolean;
  /** PDF-only: the publisher's EPUB ISBN-13; the backend validates it (400 INVALID_EPUB_ISBN). */
  epubIsbn?: string;
  /**
   * PDF-only: upload-time override for the alt-text auto-apply threshold
   * (ninja-backend M4 #1182) -- same "absent means inherit the
   * tenant default" contract as fullAutoMode/autoEscalateOnStall above, just
   * a four-option enum instead of a boolean. The backend rejects anything
   * else with 400 INVALID_ALT_TEXT_AUTO_APPLY_THRESHOLD.
   */
  altTextAutoApplyThreshold?: 'OFF' | 'HIGH' | 'HIGH_MEDIUM' | 'NEVER';
  /**
   * When set, the upload can't start (button disabled with this text, no
   * auto-upload): e.g. the page's EPUB ISBN field holds a typo, which would
   * otherwise only be refused after the whole file was sent.
   */
  uploadBlockedReason?: string;
}

interface EPUBUploaderProps {
  onUploadComplete?: (result: AuditSummary) => void;
  onError?: (error: string) => void;
}

const MAX_FILE_SIZE = 500 * 1024 * 1024;

function fmtTime(d: Date | null | undefined): string {
  if (!d) return '—';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function fmtDur(start: Date | null | undefined, end?: Date | null): string {
  if (!start) return '—';
  const ms = (end ?? new Date()).getTime() - start.getTime();
  if (ms < 0) return '—';
  if (ms < 1000) return '< 1s';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const DocumentUploader: React.FC<DocumentUploaderProps> = ({
  acceptedFileTypes = ['epub', 'pdf'],
  endpoints,
  onUploadComplete,
  onJobCreated,
  onError,
  assigneeUserId,
  fullAutoMode,
  autoEscalateOnStall,
  fullQC,
  produceAccessibleEpub,
  epubIsbn,
  altTextAutoApplyThreshold,
  uploadBlockedReason,
}) => {
  const [state, setState] = useState<UploadState>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [workflowEnabled, setWorkflowEnabled] = useState<boolean>(false);
  const [completedResult, setCompletedResult] = useState<AuditSummary | null>(null);
  const [completedJobData, setCompletedJobData] = useState<JobData | null>(null);
  const [aiStatus, setAiStatus] = useState<'running' | 'complete' | 'error' | null>(null);
  const [aiSuggestionCount, setAiSuggestionCount] = useState(0);
  const [aiTokenStats, setAiTokenStats] = useState<{
    gemini: { totalTokens: number; estimatedCostUsd: number };
    claude: { totalTokens: number; estimatedCostUsd: number };
    totalTokens: number;
    totalCostUsd: number;
  } | null>(null);
  const [uploadBytes, setUploadBytes] = useState<{ loaded: number; total: number } | null>(null);
  // Ticks once a second while uploading so elapsed/ETA stay live even if the
  // browser's progress events are sparse, rather than only updating on the
  // next XHR progress tick.
  const [uploadNow, setUploadNow] = useState(() => Date.now());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileNameRef = useRef<string>('');
  const fileTypeRef = useRef<DocumentFileType>('epub');
  const workflowIdRef = useRef<string | undefined>(undefined);
  const uploadStartRef = useRef<Date | null>(null);
  const uploadEndRef = useRef<Date | null>(null);
  const aiPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const handleJobComplete = useCallback((jobData: JobData) => {
    setState('complete');
    setProgress(100);

    const output = jobData.output || {};
    const fileType = fileTypeRef.current;

    const result: AuditSummary = {
      jobId: jobData.id,
      fileName: fileNameRef.current,
      fileType,
      epubVersion: fileType === 'epub' ? ((output.epubVersion as string) || '3.0') : undefined,
      pdfVersion: fileType === 'pdf' ? ((output.pdfVersion as string) || '1.7') : undefined,
      isValid: (output.isValid as boolean) ?? true,
      accessibilityScore: (output.accessibilityScore as number) || (output.score as number) || 0,
      issuesSummary: (output.issuesSummary as AuditSummary['issuesSummary']) || {
        total: 0,
        critical: 0,
        serious: 0,
        moderate: 0,
        minor: 0,
      },
      // Use workflowId from upload response (stored in ref), not from job output
      workflowId: workflowIdRef.current,
    };
    // Save completed data — user clicks "View Full Results" to navigate
    setCompletedResult(result);
    setCompletedJobData(jobData);
  }, []);

  const handleJobError = useCallback((errorMsg: string) => {
    setState('error');
    setError(errorMsg);
    onError?.(errorMsg);
  }, [onError]);

  const { status: jobStatus, data: jobData, startPolling } = useJobPolling({
    interval: 2000,
    onComplete: handleJobComplete,
    onError: handleJobError,
  });

  useEffect(() => {
    if (jobStatus === 'QUEUED') {
      setState('queued');
      // Keep progress low — audit hasn't started yet
    } else if (jobStatus === 'PROCESSING') {
      setState('processing');
      // Use the actual progress from the worker (10–95% range)
      const jobProgress = jobData?.progress;
      if (typeof jobProgress === 'number' && jobProgress > 0) {
        setProgress(jobProgress);
      }
    }
  }, [jobStatus, jobData?.progress]);

  useEffect(() => {
    if (state !== 'uploading') return;
    const intervalId = setInterval(() => setUploadNow(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [state]);

  // Fetch workflow configuration on mount
  useEffect(() => {
    const fetchWorkflowConfig = async () => {
      try {
        const config = await tenantConfigService.getWorkflowConfig();
        setWorkflowEnabled(config.enabled);
      } catch (error) {
        console.error('[DocumentUploader] Failed to fetch workflow config:', error);
        // Default to false on error (manual audit button shown)
        setWorkflowEnabled(false);
      }
    };

    fetchWorkflowConfig();
  }, []);

  // Poll AI analysis status after audit job completes (PDF only)
  useEffect(() => {
    if (state !== 'complete' || !completedResult?.jobId || fileTypeRef.current !== 'pdf') return;

    setAiStatus('running');

    const poll = async () => {
      try {
        const res = await api.get(`/pdf/${completedResult.jobId}/ai-analysis`);
        const d = res.data.data;
        // 'pending' = job done but AI not started yet; keep polling
        if (d.status === 'complete') {
          setAiStatus('complete');
          setAiSuggestionCount(d.analyzed ?? 0);
          if (d.stats) setAiTokenStats(d.stats);
          if (aiPollRef.current) { clearInterval(aiPollRef.current); aiPollRef.current = null; }
        } else if (d.status === 'error') {
          setAiStatus('error');
          if (aiPollRef.current) { clearInterval(aiPollRef.current); aiPollRef.current = null; }
        }
        // 'pending' and 'processing' → leave interval running
      } catch { /* ignore transient errors */ }
    };

    poll();
    aiPollRef.current = setInterval(poll, 3000);
    return () => { if (aiPollRef.current) { clearInterval(aiPollRef.current); aiPollRef.current = null; } };
  }, [state, completedResult?.jobId]);

  const validateFile = useCallback((file: File): string | null => {
    const fileType = detectFileType(file);

    if (!fileType) {
      return 'Invalid file type';
    }

    if (!acceptedFileTypes.includes(fileType)) {
      const accepted = acceptedFileTypes.join(', ').toUpperCase();
      return `Only ${accepted} files are accepted`;
    }

    if (file.size > MAX_FILE_SIZE) {
      return `File size exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB limit`;
    }

    return null;
  }, [acceptedFileTypes]);

  const handleFileSelect = useCallback((file: File) => {
    const validationError = validateFile(file);
    if (validationError) {
      setError(validationError);
      onError?.(validationError);
      return;
    }
    setSelectedFile(file);
    setError(null);
  }, [validateFile, onError]);

  // Auto-upload when workflow is enabled and file is selected
  useEffect(() => {
    if (selectedFile && workflowEnabled && state === 'idle' && !uploadBlockedReason) {
      // Small delay to show the selected file UI before upload starts
      const timer = setTimeout(() => {
        handleUpload();
      }, 500);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFile, workflowEnabled, state, uploadBlockedReason]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileSelect(file);
    }
  };

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    
    const file = e.dataTransfer.files[0];
    if (file) {
      handleFileSelect(file);
    }
  }, [handleFileSelect]);

  const handleUpload = async () => {
    if (!selectedFile || uploadBlockedReason) return;

    setState('uploading');
    uploadStartRef.current = new Date();
    setProgress(0);
    setUploadBytes(null);
    setUploadNow(Date.now());
    setError(null);
    fileNameRef.current = selectedFile.name;

    // Detect file type
    const fileType = detectFileType(selectedFile);
    if (!fileType) {
      setError('Unable to determine file type');
      setState('error');
      return;
    }

    // Store file type for callback
    fileTypeRef.current = fileType;

    // Determine endpoints based on file type
    const defaultEndpoints = {
      epub: {
        directUpload: '/epub/audit-upload',
        auditFile: '/epub/audit-file',
      },
      pdf: {
        directUpload: '/pdf/audit-upload',
        auditFile: '/pdf/audit-file',
      },
    };

    const endpoint = endpoints?.[fileType] || defaultEndpoints[fileType];

    try {
      const uploadResult = await uploadService.uploadFile(
        selectedFile,
        (uploadProgress) => {
          // Scale upload transfer to 0–15% so progress doesn't falsely imply near-completion
          setProgress(Math.round(uploadProgress.percentage * 0.15));
          setUploadBytes({ loaded: uploadProgress.loaded, total: uploadProgress.total });
          setUploadNow(Date.now());
        },
        endpoint.directUpload,
        (assigneeUserId || fullAutoMode !== undefined || autoEscalateOnStall !== undefined || fullQC !== undefined
          || produceAccessibleEpub !== undefined || epubIsbn || altTextAutoApplyThreshold !== undefined)
          ? {
              ...(assigneeUserId ? { assigneeUserId } : {}),
              ...(fullAutoMode !== undefined ? { fullAutoMode: String(fullAutoMode) } : {}),
              ...(autoEscalateOnStall !== undefined ? { autoEscalateOnStall: String(autoEscalateOnStall) } : {}),
              ...(fullQC !== undefined ? { fullQC: String(fullQC) } : {}),
              ...(produceAccessibleEpub !== undefined ? { produceAccessibleEpub: String(produceAccessibleEpub) } : {}),
              ...(epubIsbn ? { epubIsbn } : {}),
              ...(altTextAutoApplyThreshold !== undefined ? { altTextAutoApplyThreshold } : {}),
            }
          : undefined
      );

      setProgress(5);
      setState('queued');
      uploadEndRef.current = new Date();

      let jobId: string;
      let workflowId: string | undefined;

      if (uploadResult.uploadMethod === 'direct' && uploadResult.jobId) {
        jobId = uploadResult.jobId;
        // Extract workflowId from upload response
        workflowId = uploadResult.workflowId;
        console.log('[DocumentUploader] Upload response:', { jobId, workflowId });
      } else {
        if (!endpoint.auditFile) {
          throw new Error(`Missing auditFile endpoint for ${fileType}`);
        }
        const response = await api.post(endpoint.auditFile, {
          fileId: uploadResult.fileId,
          ...(assigneeUserId ? { assigneeUserId } : {}),
          ...(fullAutoMode !== undefined ? { fullAutoMode } : {}),
          ...(autoEscalateOnStall !== undefined ? { autoEscalateOnStall } : {}),
          ...(fullQC !== undefined ? { fullQC } : {}),
          ...(produceAccessibleEpub !== undefined ? { produceAccessibleEpub } : {}),
          ...(epubIsbn ? { epubIsbn } : {}),
          ...(altTextAutoApplyThreshold !== undefined ? { altTextAutoApplyThreshold } : {}),
        });
        const responseData = response.data.data || response.data;
        jobId = responseData.jobId || responseData.id;
        workflowId = responseData.workflowId;
        console.log('[DocumentUploader] Audit response:', { jobId, workflowId });
      }

      // Store workflowId in ref so it's available in handleJobComplete
      workflowIdRef.current = workflowId;

      if (!jobId) {
        throw new Error('No job ID returned from audit endpoint');
      }

      if (fileType === 'pdf' && onJobCreated) {
        // Caller takes over immediately (navigates to the job's own
        // results page) -- don't start this component's own polling, it's
        // about to unmount.
        onJobCreated(jobId);
        return;
      }

      startPolling(jobId);
    } catch (err) {
      const errorMessage = getErrorMessage(err);
      setError(errorMessage);
      setState('error');
      onError?.(errorMessage);
    }
  };

  const handleReset = () => {
    setState('idle');
    setProgress(0);
    setError(null);
    setSelectedFile(null);
    setCompletedResult(null);
    setCompletedJobData(null);
    setAiStatus(null);
    setAiSuggestionCount(0);
    setAiTokenStats(null);
    setUploadBytes(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const uploadStats = uploadBytes && uploadBytes.total > 0 && uploadStartRef.current
    ? computeUploadProgressStats(uploadBytes.loaded, uploadBytes.total, uploadNow - uploadStartRef.current.getTime())
    : null;

  const getUploadText = () => {
    if (acceptedFileTypes.length === 1) {
      const type = acceptedFileTypes[0].toUpperCase();
      return {
        title: `Upload ${type} for Accessibility Audit`,
        description: `Drag and drop your .${acceptedFileTypes[0]} file here, or click to browse`,
        acceptsText: `Accepts .${acceptedFileTypes[0]} files up to 100MB`
      };
    }

    const types = acceptedFileTypes.map(t => `.${t}`).join(' or ');
    const typesUpper = acceptedFileTypes.map(t => t.toUpperCase()).join(' or ');

    return {
      title: `Upload ${typesUpper} for Accessibility Audit`,
      description: `Drag and drop your ${types} file here, or click to browse`,
      acceptsText: `Accepts ${types} files up to 100MB`
    };
  };

  const uploadText = getUploadText();

  return (
    <div className="space-y-4">
      <div
        className={cn(
          'border-2 border-dashed rounded-lg p-8 text-center transition-colors',
          'hover:border-primary-400 hover:bg-primary-50',
          isDragging && 'border-primary-500 bg-primary-100',
          selectedFile && 'border-primary-300 bg-primary-50',
          state === 'error' && 'border-red-300 bg-red-50',
          (state === 'uploading' || state === 'queued' || state === 'processing') && 'pointer-events-none opacity-75'
        )}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
      >
        {state === 'idle' && !selectedFile && (
          <>
            <Upload className="h-12 w-12 mx-auto text-gray-400 mb-4" />
            <p className="text-lg font-medium text-gray-900 mb-2">
              {uploadText.title}
            </p>
            <p className="text-sm text-gray-500 mb-4">
              {uploadText.description}
            </p>
            <label className="cursor-pointer inline-flex items-center justify-center font-medium rounded-md transition-colors border border-gray-300 text-gray-700 hover:bg-gray-50 px-4 py-2 text-sm">
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept={getAcceptedMimeTypes(acceptedFileTypes)}
                onChange={handleInputChange}
              />
              Browse Files
            </label>
            <p className="text-xs text-gray-400 mt-3">
              {uploadText.acceptsText}
            </p>
          </>
        )}

        {selectedFile && state === 'idle' && (
          <div className="space-y-4">
            <div className="flex items-center justify-center gap-3">
              <FileText className="h-10 w-10 text-primary-600" />
              <div className="text-left">
                <p className="font-medium text-gray-900">{selectedFile.name}</p>
                <p className="text-sm text-gray-500">{formatBytes(selectedFile.size)}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="ml-2"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {!workflowEnabled && (
              <>
                <Button
                  onClick={handleUpload}
                  disabled={!!uploadBlockedReason}
                  title={uploadBlockedReason}
                  className="w-full max-w-xs"
                >
                  Start Accessibility Audit
                </Button>
              </>
            )}
            {/* Shown whatever workflowEnabled is: with the workflow on, the
                auto-upload is held too, and the spinner below would
                otherwise claim it is starting. */}
            {uploadBlockedReason && (
              <p className="text-xs text-red-600">{uploadBlockedReason}</p>
            )}
            {workflowEnabled && !uploadBlockedReason && (
              <div className="text-center space-y-2">
                <div className="flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary-600" />
                  <p className="text-sm text-gray-600 font-medium">
                    Starting agentic workflow...
                  </p>
                </div>
                <p className="text-xs text-gray-500">
                  File will be automatically processed through the accessibility workflow
                </p>
              </div>
            )}
          </div>
        )}

        {(state === 'uploading' || state === 'queued' || state === 'processing') && (
          <div className="space-y-4">
            {/* Carried over from the pre-upload confirmation step above --
                selectedFile stays populated throughout (only cleared on
                handleReset), but this branch used to render nothing from it,
                so the file name/size disappeared the moment upload started. */}
            {selectedFile && (
              <div className="flex items-center justify-center gap-3">
                <FileText className="h-8 w-8 text-primary-600 flex-shrink-0" />
                <div className="text-left">
                  <p className="font-medium text-gray-900">{selectedFile.name}</p>
                  <p className="text-sm text-gray-500">{formatBytes(selectedFile.size)}</p>
                </div>
              </div>
            )}
            <Loader2 className="h-12 w-12 mx-auto text-primary-600 animate-spin" />
            <p className="font-medium text-gray-900">
              {state === 'uploading' && 'Uploading and auditing...'}
              {state === 'queued' && 'Audit queued...'}
              {state === 'processing' && 'Running accessibility audit...'}
            </p>
            <div className="max-w-xs mx-auto">
              {/* Only show % label during processing — during uploading/queued it would be misleading */}
              <Progress value={progress} showLabel={state === 'processing'} />
            </div>
            {/* Rich upload stats (elapsed/bytes/ETA) — a bare percentage gives
                no sense of progress on a large file, which is exactly what's
                scaled down to 0-15% above to avoid implying near-completion. */}
            {state === 'uploading' && uploadStats && (
              <div className="max-w-xs mx-auto text-xs text-gray-500 space-y-0.5" data-testid="upload-progress-detail">
                <p>
                  {formatBytes(uploadStats.loaded)} of {formatBytes(uploadStats.total)} uploaded
                  {' · '}
                  {formatDuration(uploadStats.elapsedMs)} elapsed
                </p>
                <p>
                  {uploadStats.etaMs != null
                    ? `~${formatDuration(uploadStats.etaMs)} remaining (${formatBytes(uploadStats.remaining)} left)`
                    : 'Calculating time remaining…'}
                </p>
              </div>
            )}
            {/* Stale queue warning: shown if the job has been queued for > 30s without starting */}
            {state === 'queued' && uploadEndRef.current &&
              new Date().getTime() - uploadEndRef.current.getTime() > 30000 && (
              <p className="text-xs text-amber-600">
                Taking longer than expected — the worker may be busy. Your job will start when capacity is available.
              </p>
            )}
            <PdfJobProgressPanel
              jobData={jobData}
              progress={progress}
              showUploadRow
              uploadStart={uploadStartRef.current}
              uploadEnd={uploadEndRef.current}
            />
            <p className="text-sm text-gray-500">
              {state === 'uploading' && 'Please wait while your file is being uploaded and audited'}
              {state === 'queued' && 'Your audit is in the queue and will start shortly'}
              {state === 'processing' && 'Analyzing document structure and accessibility features'}
            </p>
          </div>
        )}

        {state === 'complete' && completedResult && completedJobData && (() => {
          const output = (completedJobData.output || {}) as Record<string, unknown>;
          const auditReport = output.auditReport as Record<string, unknown> | undefined;
          const issues = (auditReport?.issues as unknown[]) ?? [];
          const totalIssues = issues.length;
          const autoTagStatus = output.autoTagStatus as string | undefined;
          const elementCounts = output.autoTagElementCounts as Record<string, number> | null | undefined;
          const isPdf = fileTypeRef.current === 'pdf';
          // Button is gated: for PDFs, wait for AI analysis to finish (or error)
          const canProceed = !isPdf || aiStatus === 'complete' || aiStatus === 'error';

          // Build timing rows from completed job data
          type TR = { label: string; start: Date | null; end: Date | null; detail?: string };
          const vp = (completedJobData.input?.validatorProgress ?? []) as Array<{ label: string; issuesFound: number; startedAt: string; completedAt: string }>;
          const auditStart = completedJobData.startedAt ? new Date(completedJobData.startedAt) : null;
          const autoTagProg = completedJobData.input?.autoTagProgress as { startedAt?: string; completedAt?: string; status?: string; elementCounts?: Record<string, number> } | undefined;
          const hasAutoTag = !!autoTagProg;
          const autoTagEnd = autoTagProg?.completedAt ? new Date(autoTagProg.completedAt) : null;
          const extractionEnd = vp.length > 0 ? new Date(vp[0].startedAt) : (completedJobData.completedAt ? new Date(completedJobData.completedAt) : null);
          const extractionStart = hasAutoTag ? autoTagEnd : auditStart;
          const timingRows: TR[] = [
            { label: 'Upload', start: uploadStartRef.current, end: uploadEndRef.current },
            { label: 'Queue', start: uploadEndRef.current, end: auditStart },
            ...(hasAutoTag ? [{
              label: 'Adobe AutoTag',
              start: autoTagProg?.startedAt ? new Date(autoTagProg.startedAt) : auditStart,
              end: autoTagEnd,
              detail: autoTagProg?.elementCounts
                ? `${autoTagProg.elementCounts.figures ?? 0}F · ${autoTagProg.elementCounts.tables ?? 0}T · ${autoTagProg.elementCounts.headings ?? 0}H`
                : undefined,
            }] : []),
            { label: 'Extraction', start: extractionStart, end: extractionEnd },
            ...vp.map(v => ({
              label: v.label,
              start: new Date(v.startedAt),
              end: new Date(v.completedAt),
              detail: `${v.issuesFound} issue${v.issuesFound !== 1 ? 's' : ''}`,
            })),
          ];

          // Wall-clock from the first row's own start to the last row's own
          // end -- NOT a sum of each row's individual duration, since
          // several validator rows share the same start timestamp (recorded
          // the instant Extraction finishes) and summing would double-count
          // that overlap. Same convention PdfJobProgressPanel's own Total
          // row uses (#369); every row here already has both a start and
          // end by construction (this only renders once the audit itself
          // has completed), so there's no "still running" case to guard.
          const timingStarts = timingRows.map(r => r.start).filter((d): d is Date => d !== null);
          const timingEnds = timingRows.map(r => r.end).filter((d): d is Date => d !== null);
          const timingFirstStart = timingStarts.length > 0 ? new Date(Math.min(...timingStarts.map(d => d.getTime()))) : null;
          const timingLastEnd = timingEnds.length > 0 ? new Date(Math.max(...timingEnds.map(d => d.getTime()))) : null;

          return (
            <div className="space-y-4">
              <CheckCircle className="h-12 w-12 mx-auto text-green-600" />
              <p className="font-semibold text-lg text-gray-900">Audit Complete</p>
              {/* Carried over from the pre-upload/uploading steps -- this
                  branch never read selectedFile at all, so the file name/
                  size disappeared the moment the audit finished (#368 only
                  fixed the uploading/queued/processing branch above, not
                  this separately-rendered complete branch). */}
              {selectedFile && (
                <div className="flex items-center justify-center gap-3">
                  <FileText className="h-8 w-8 text-primary-600 flex-shrink-0" />
                  <div className="text-left">
                    <p className="font-medium text-gray-900">{selectedFile.name}</p>
                    <p className="text-sm text-gray-500">{formatBytes(selectedFile.size)}</p>
                  </div>
                </div>
              )}
              <div className="text-left border border-gray-200 rounded-lg overflow-hidden bg-white shadow-sm">
                {/* Summary header */}
                <div className="bg-gray-50 border-b border-gray-200 px-4 py-3 space-y-1.5">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span className="font-semibold text-gray-800">{totalIssues.toLocaleString()} issues found</span>
                    {autoTagStatus === 'complete' && (
                      <span className="text-green-700 flex items-center gap-1">
                        <CheckCircle className="h-3.5 w-3.5" />
                        Auto-tagged by Adobe
                        {elementCounts && (
                          <span className="font-normal text-green-600 text-xs">
                            ({elementCounts.figures ?? 0} figs · {elementCounts.tables ?? 0} tables · {elementCounts.headings ?? 0} headings)
                          </span>
                        )}
                      </span>
                    )}
                    {isPdf && aiStatus === 'running' && (
                      <span className="text-purple-600 flex items-center gap-1">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        AI analysis running…
                      </span>
                    )}
                    {isPdf && aiStatus === 'complete' && (
                      <span className="text-purple-700 flex items-center gap-1">
                        <Sparkles className="h-3.5 w-3.5" />
                        AI analysis complete — {aiSuggestionCount} suggestion{aiSuggestionCount !== 1 ? 's' : ''}
                      </span>
                    )}
                    {isPdf && aiStatus === 'error' && (
                      <span className="text-amber-600 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5" />
                        AI analysis unavailable
                      </span>
                    )}
                  </div>
                  {/* AI token stats strip */}
                  {isPdf && aiTokenStats && (
                    <div className="flex flex-wrap items-center gap-3 pt-1.5 text-xs text-slate-600 border-t border-gray-200 mt-1">
                      <span className="font-medium text-slate-700">AI Token Usage:</span>
                      {aiTokenStats.gemini.totalTokens > 0 && (
                        <span>Gemini: <span className="font-mono font-medium">{aiTokenStats.gemini.totalTokens.toLocaleString()}</span> tokens (${aiTokenStats.gemini.estimatedCostUsd.toFixed(4)})</span>
                      )}
                      {aiTokenStats.claude.totalTokens > 0 && (
                        <span>Claude: <span className="font-mono font-medium">{aiTokenStats.claude.totalTokens.toLocaleString()}</span> tokens (${aiTokenStats.claude.estimatedCostUsd.toFixed(4)})</span>
                      )}
                      <span className="ml-auto font-medium">
                        Total: <span className="font-mono">{aiTokenStats.totalTokens.toLocaleString()}</span> tokens · <span className="font-mono">${aiTokenStats.totalCostUsd.toFixed(4)}</span>
                      </span>
                    </div>
                  )}
                </div>
                {/* Timing table */}
                {uploadStartRef.current && timingRows.length > 0 && (
                  <div className="border-b border-gray-200">
                    <div className="bg-gray-100 px-4 py-2 font-semibold text-gray-500 uppercase tracking-wider text-xs border-b border-gray-200">
                      Timing
                    </div>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-50 text-gray-500">
                          <th className="px-4 py-2 text-left font-semibold">Phase</th>
                          <th className="px-4 py-2 text-left font-semibold">Started</th>
                          <th className="px-4 py-2 text-left font-semibold">Ended</th>
                          <th className="px-4 py-2 text-left font-semibold">Duration</th>
                        </tr>
                      </thead>
                      <tbody>
                        {timingRows.map(row => (
                          <tr key={row.label} className="border-b border-gray-100 last:border-0">
                            <td className="px-4 py-2 font-medium text-gray-800">
                              <div className="flex items-center gap-2">
                                <span className="inline-block w-2 h-2 rounded-full bg-green-500 shrink-0" />
                                <span className="text-gray-800">{row.label}</span>
                                {row.detail && <span className="font-normal text-gray-400 text-xs">· {row.detail}</span>}
                              </div>
                            </td>
                            <td className="px-4 py-2 font-mono text-gray-600 text-xs">{fmtTime(row.start)}</td>
                            <td className="px-4 py-2 font-mono text-gray-600 text-xs">{fmtTime(row.end)}</td>
                            <td className="px-4 py-2 font-mono text-xs">
                              <span className="text-gray-700 font-medium">{fmtDur(row.start, row.end)}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      {timingFirstStart && (
                        <tfoot>
                          <tr className="border-t-2 border-gray-200 bg-gray-50">
                            <td className="px-4 py-2 font-semibold text-gray-800" colSpan={3}>Total</td>
                            <td className="px-4 py-2 font-mono text-xs font-semibold text-gray-800">
                              {fmtDur(timingFirstStart, timingLastEnd)}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}
                {/* Actions */}
                <div className="px-4 py-3 flex justify-end">
                  <Button
                    onClick={() => onUploadComplete?.(completedResult)}
                    className="flex items-center gap-2"
                    disabled={!canProceed}
                  >
                    {!canProceed ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Waiting for AI Analysis…
                      </>
                    ) : (
                      <>
                        View Full Results
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          );
        })()}

        {state === 'error' && (
          <div className="space-y-4">
            <AlertCircle className="h-12 w-12 mx-auto text-red-600" />
            <p className="font-medium text-gray-900">Upload Failed</p>
            <Button variant="outline" onClick={handleReset}>
              Try Again
            </Button>
          </div>
        )}
      </div>

      {error && (
        <Alert variant="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
    </div>
  );
};

/**
 * Backward-compatible wrapper for EPUBUploader that restricts to EPUB files only.
 * This maintains existing behavior for components that only need EPUB support.
 */
export const EPUBUploader: React.FC<EPUBUploaderProps> = (props) => {
  return <DocumentUploader {...props} acceptedFileTypes={['epub']} />;
};

export { DocumentUploader };
// Re-export AuditSummary for backward compatibility
export type { AuditSummary } from '@/types/audit.types';
