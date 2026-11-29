/**
 * Acrobat Report Modal (EPUB-from-certified-PDF, F2)
 *
 * Upload card for the Acrobat Pro accessibility report (the HTML file saved
 * by the Accessibility Checker's "Create accessibility report"), shown next
 * to the PAC report on PdfAuditResultsPage. Shows the parsed counts and the
 * failed rules; certification (F3) uses this report as evidence.
 *
 * When the backend can't read the counts unambiguously it answers 422
 * ACROBAT_REPORT_COUNTS_REQUIRED with its best-effort parse: the modal then
 * asks the operator for the summary counts (pre-filled where it could) and
 * confirms the same staged upload again.
 */

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/Dialog';
import { Button } from '../ui/Button';
import { getErrorMessage } from '@/services/api';
import { certificationService } from '@/services/certification.service';
import {
  acrobatReportService,
  countsRequiredParse,
  type AcrobatReportParseResult,
  type JobExternalAcrobatReport,
  type OperatorAcrobatCounts,
} from '@/services/acrobat-report.service';

type CountKey = keyof OperatorAcrobatCounts;

/** Rules in Acrobat Pro's Accessibility Checker with every check selected. */
const ACROBAT_FULL_CHECK_COUNT = 32;

const COUNT_FIELDS: { key: CountKey; label: string; required: boolean }[] = [
  { key: 'passed', label: 'Passed', required: true },
  { key: 'failed', label: 'Failed', required: true },
  { key: 'needsManualCheck', label: 'Needs manual check', required: true },
  { key: 'skipped', label: 'Skipped', required: true },
  { key: 'passedManually', label: 'Passed manually', required: false },
  { key: 'failedManually', label: 'Failed manually', required: false },
];

/** Shown above every upload form: the two things operators get wrong. */
function AcrobatGuidance() {
  return (
    <div className="rounded border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900 space-y-1 mb-4">
      <p>
        In Acrobat Pro, run the Accessibility Checker with <strong>all checks selected</strong> and tick{' '}
        <strong>Create accessibility report</strong>. Upload the saved <code>.html</code> file here.
      </p>
      <p>
        Do <strong>not</strong> tick <strong>Attach report to document</strong>: attaching it changes the
        PDF, which revokes its certification.
      </p>
    </div>
  );
}

function CountsGrid({ report }: { report: JobExternalAcrobatReport }) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 mb-3">
      {COUNT_FIELDS.map(({ key, label }) => {
        const value = report[key];
        const bad = (key === 'failed' || key === 'failedManually' || key === 'skipped') && (value ?? 0) > 0;
        return (
          <div key={key} className="text-center">
            <p className={`text-lg font-bold tabular-nums ${bad ? 'text-red-600' : 'text-gray-800'}`}>{value ?? '--'}</p>
            <p className="text-xs text-gray-500 mt-1">{label}</p>
          </div>
        );
      })}
    </div>
  );
}

function ReportView({
  report,
  canManage,
  isDeleting,
  onReplace,
  onDelete,
  onRefreshDownload,
}: {
  report: JobExternalAcrobatReport;
  canManage: boolean;
  isDeleting: boolean;
  onReplace: () => void;
  onDelete: () => void;
  onRefreshDownload: () => Promise<string | null>;
}) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const failedRules = report.failedRules ?? [];
  const warnings = report.parseWarnings ?? [];
  // Known only once the backend reports the job's current remediated-PDF
  // hash (F3); until then `undefined` and no staleness check is made.
  const current = report.currentRemediatedSha256;
  const isStale = report.remediatedSha256 !== null && typeof current === 'string' && current !== report.remediatedSha256;

  const handleDownload = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (isRefreshing) return;
    setIsRefreshing(true);
    setDownloadError(null);
    try {
      const url = await onRefreshDownload();
      if (url) window.location.href = url;
      else setDownloadError('The Acrobat report is no longer attached to this job.');
    } catch (err) {
      setDownloadError(getErrorMessage(err) || 'Failed to prepare the download. Please retry.');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div>
      <p className="text-xs text-gray-500 mb-3">
        {report.originalFileName} · counts{' '}
        {report.countsSource === 'parsed' ? 'read from the report' : 'entered by the operator'}
      </p>

      <CountsGrid report={report} />

      {report.remediatedSha256 === null && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-amber-700 mb-3">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Uploaded before this job had a remediated PDF, so it can't be used for certification. Upload it again
          after remediation.
        </p>
      )}
      {isStale && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-amber-700 mb-3">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Uploaded against an earlier version of the remediated PDF; upload a fresh report.
        </p>
      )}

      {failedRules.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-semibold text-gray-600 mb-1">Failed rules ({failedRules.length})</p>
          <ul className="divide-y divide-gray-100 rounded border border-gray-200">
            {failedRules.map((r, i) => (
              <li key={`${r.category}-${r.rule}-${i}`} className="px-3 py-2 text-sm">
                <span className="font-medium text-gray-800">{r.rule}</span>
                <span className="text-gray-500"> · {r.category}</span>
                <span className="ml-2 text-xs text-red-600">{r.status}</span>
                {r.description && <p className="text-xs text-gray-500 mt-0.5">{r.description}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {warnings.length > 0 && (
        <details className="mb-3 text-xs text-gray-500">
          <summary className="cursor-pointer">Parser notes ({warnings.length})</summary>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            {warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </details>
      )}

      <div className="flex items-center gap-4">
        <a
          href={report.downloadUrl}
          onClick={handleDownload}
          aria-disabled={isRefreshing}
          className={`text-xs font-medium text-blue-600 hover:text-blue-700 ${isRefreshing ? 'opacity-50 pointer-events-none' : ''}`}
        >
          {isRefreshing ? 'Preparing…' : 'Download'}
        </a>
        {canManage && !confirmingRemove && (
          <>
            <button
              type="button"
              onClick={onReplace}
              disabled={isDeleting}
              className="text-xs text-gray-700 hover:text-gray-900 disabled:opacity-50"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => setConfirmingRemove(true)}
              disabled={isDeleting}
              className="text-xs text-red-600 hover:text-red-700 disabled:opacity-50"
            >
              {isDeleting ? 'Removing…' : 'Remove'}
            </button>
          </>
        )}
      </div>
      {downloadError && <p role="alert" className="mt-2 text-sm text-red-600">{downloadError}</p>}
      {canManage && confirmingRemove && (
        <div role="group" aria-label="Confirm removal" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2">
          <p className="text-sm text-red-800 mb-2">Remove this report? This revokes the certification.</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={isDeleting}
              onClick={() => { setConfirmingRemove(false); onDelete(); }}
            >
              Remove
            </Button>
            <Button size="sm" variant="ghost" disabled={isDeleting} onClick={() => setConfirmingRemove(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {canManage && (
        <p className="mt-2 text-xs text-gray-400">Replacing or removing this report revokes an active certification.</p>
      )}
    </div>
  );
}

type Draft = Record<CountKey, string>;

function draftFrom(parse: AcrobatReportParseResult): Draft {
  const c = parse.counts;
  const s = (n: number | undefined) => (n === undefined ? '' : String(n));
  return {
    passed: s(c?.passed), failed: s(c?.failed), needsManualCheck: s(c?.needsManualCheck),
    skipped: s(c?.skipped), passedManually: s(c?.passedManually), failedManually: s(c?.failedManually),
  };
}

/** Counts form for a report the backend couldn't read on its own. */
function OperatorCountsForm({
  fileName,
  parse,
  isSubmitting,
  error,
  onSubmit,
  onCancel,
}: {
  fileName: string;
  parse: AcrobatReportParseResult;
  isSubmitting: boolean;
  error: string | null;
  onSubmit: (counts: OperatorAcrobatCounts) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(parse));
  const [formError, setFormError] = useState<string | null>(null);

  // Non-blocking: a total other than Acrobat's full check set usually means
  // the checker ran with only some checks selected.
  const requiredFilled = COUNT_FIELDS.every(({ key, required }) => !required || draft[key].trim() !== '');
  const total = COUNT_FIELDS.reduce((sum, { key }) => {
    const n = Number(draft[key].trim() || '0');
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);
  const showTotalWarning = requiredFilled && total !== ACROBAT_FULL_CHECK_COUNT;

  const submit = () => {
    setFormError(null);
    const counts: Partial<Record<CountKey, number>> = {};
    for (const { key, label, required } of COUNT_FIELDS) {
      const raw = draft[key].trim();
      if (!raw) {
        if (required) { setFormError(`Enter ${label} from the report's summary.`); return; }
        continue;
      }
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) { setFormError(`${label} must be a whole number of 0 or more.`); return; }
      counts[key] = n;
    }
    onSubmit(counts as OperatorAcrobatCounts);
  };

  return (
    <div>
      <p className="text-sm text-gray-700 mb-2">
        <strong>{fileName}</strong> couldn't be read unambiguously. Enter the counts from the report's summary
        {parse.counts ? ' (pre-filled with what could be read; check them)' : ''}.
      </p>
      {parse.warnings.length > 0 && (
        <ul className="list-disc pl-5 mb-3 text-xs text-amber-700 space-y-0.5">
          {parse.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
        {COUNT_FIELDS.map(({ key, label, required }) => (
          <div key={key}>
            <label htmlFor={`acrobat-count-${key}`} className="block text-xs font-medium text-gray-600 mb-1">
              {label}{required ? '' : ' (if shown)'}
            </label>
            <input
              id={`acrobat-count-${key}`}
              aria-required={required}
              type="number"
              min={0}
              step={1}
              value={draft[key]}
              onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        ))}
      </div>
      {showTotalWarning && (
        <p role="status" className="flex items-start gap-1.5 text-xs text-amber-700 mb-3">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Totals {total}; Acrobat&apos;s full check set is {ACROBAT_FULL_CHECK_COUNT}. Was &apos;Select all&apos; ticked?
        </p>
      )}
      {(formError || error) && <p role="alert" className="text-sm text-red-600 mb-3">{formError || error}</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={submit} disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
          Save counts
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={isSubmitting}>Cancel</Button>
      </div>
    </div>
  );
}

function UploadForm({
  isUploading,
  error,
  onUpload,
  onCancel,
}: {
  isUploading: boolean;
  error: string | null;
  onUpload: (file: File) => void;
  onCancel?: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = () => {
    setFormError(null);
    if (!file) { setFormError('Choose the Acrobat report (.html) first.'); return; }
    if (!/\.html?$/i.test(file.name)) { setFormError('Acrobat accessibility reports are .html files.'); return; }
    onUpload(file);
  };

  return (
    <div>
      <AcrobatGuidance />
      <label htmlFor="acrobat-report-file" className="block text-xs font-medium text-gray-600 mb-1">
        Acrobat report file (.html)
      </label>
      <input
        id="acrobat-report-file"
        type="file"
        accept=".html,.htm,text/html"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="block w-full text-sm text-gray-600 mb-3 file:mr-3 file:py-1 file:px-2 file:rounded file:border file:border-gray-300 file:text-xs file:bg-white hover:file:bg-gray-50"
      />
      {(formError || error) && <p role="alert" className="text-sm text-red-600 mb-3">{formError || error}</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={submit} disabled={isUploading}>
          {isUploading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
          Upload Acrobat report
        </Button>
        {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} disabled={isUploading}>Cancel</Button>}
      </div>
    </div>
  );
}

interface AcrobatReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId: string;
}

/** A staged upload waiting for operator-entered counts. */
interface PendingCounts {
  uploadId: string;
  fileName: string;
  parse: AcrobatReportParseResult;
}

export function AcrobatReportModal({ isOpen, onClose, jobId }: AcrobatReportModalProps) {
  const [report, setReport] = useState<JobExternalAcrobatReport | null>(null);
  // Upload/replace/remove show only when the backend says this viewer may act
  // (the job owner, an ADMIN, or the owner's own Team Leader: the certification
  // GET's viewerCanAct). Viewing stays open to anyone who can open the modal.
  const [canManage, setCanManage] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCounts | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      // Reopening starts clean: no half-finished counts form, replace form or stale error.
      setPending(null);
      setReplacing(false);
      setUploadError(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    certificationService.getCertification(jobId)
      .then((c) => { if (!cancelled) setCanManage(c.viewerCanAct); })
      .catch(() => { if (!cancelled) setCanManage(false); });
    acrobatReportService.getAcrobatReport(jobId)
      .then((r) => { if (!cancelled) setReport(r); })
      .catch((err) => { if (!cancelled) setLoadError(getErrorMessage(err) || 'Failed to load the Acrobat report'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId]);

  const confirm = async (uploadId: string, fileName: string, operatorCounts?: OperatorAcrobatCounts) => {
    try {
      const { report: saved } = await acrobatReportService.confirmAcrobatReportUpload(jobId, {
        uploadId, originalFileName: fileName, ...(operatorCounts ? { operatorCounts } : {}),
      });
      setReport(saved);
      setPending(null);
      setReplacing(false);
    } catch (err) {
      const parse = countsRequiredParse(err);
      if (parse) {
        setPending({ uploadId, fileName, parse });
        return;
      }
      setUploadError(getErrorMessage(err) || 'Failed to save the Acrobat report. Please retry.');
    }
  };

  const handleUpload = async (file: File) => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const { uploadId } = await acrobatReportService.uploadAcrobatReportFile(jobId, file);
      await confirm(uploadId, file.name);
    } catch (err) {
      setUploadError(getErrorMessage(err) || 'Failed to upload the Acrobat report. Please retry.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleOperatorCounts = async (counts: OperatorAcrobatCounts) => {
    if (!pending) return;
    setIsUploading(true);
    setUploadError(null);
    try {
      await confirm(pending.uploadId, pending.fileName, counts);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    setUploadError(null);
    try {
      await acrobatReportService.deleteAcrobatReport(jobId);
      setReport(null);
    } catch (err) {
      setUploadError(getErrorMessage(err) || 'Failed to remove the Acrobat report.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRefreshDownload = async (): Promise<string | null> => {
    const fresh = await acrobatReportService.getAcrobatReport(jobId);
    setReport(fresh);
    return fresh?.downloadUrl ?? null;
  };

  let body: React.ReactNode;
  if (isLoading) {
    body = <p className="text-sm text-gray-400 py-8 text-center">Loading…</p>;
  } else if (loadError) {
    body = <p role="alert" className="py-8 text-center text-red-600 text-sm">{loadError}</p>;
  } else if (pending) {
    body = (
      <OperatorCountsForm
        fileName={pending.fileName}
        parse={pending.parse}
        isSubmitting={isUploading}
        error={uploadError}
        onSubmit={handleOperatorCounts}
        onCancel={() => { setPending(null); setUploadError(null); }}
      />
    );
  } else if (report && !replacing) {
    body = (
      <>
        <ReportView
          report={report}
          canManage={canManage}
          isDeleting={isDeleting}
          onReplace={() => { setReplacing(true); setUploadError(null); }}
          onDelete={handleDelete}
          onRefreshDownload={handleRefreshDownload}
        />
        {uploadError && <p role="alert" className="text-sm text-red-600 mt-3">{uploadError}</p>}
      </>
    );
  } else if (canManage) {
    body = (
      <UploadForm
        isUploading={isUploading}
        error={uploadError}
        onUpload={handleUpload}
        onCancel={report ? () => { setReplacing(false); setUploadError(null); } : undefined}
      />
    );
  } else {
    body = <p className="text-sm text-gray-400 py-8 text-center">No Acrobat report has been uploaded for this job.</p>;
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Acrobat Accessibility Report</DialogTitle>
          <DialogDescription>Adobe Acrobat Pro Accessibility Checker results for the remediated PDF</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto pr-1">{body}</div>
        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
