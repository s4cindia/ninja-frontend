import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Alert';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { Checkbox } from '@/components/ui/Checkbox';
import { DocumentUploader } from '@/components/epub/EPUBUploader';
import { validateJobId } from '@/utils/validation';
import { normalizeIsbn13 } from '@/utils/isbn';
import { useAuthStore } from '@/stores/auth.store';
import { useTeamExecutives } from '@/hooks/useTeamExecutives';
import type { TeamExecutive } from '@/services/team.service';
import type { AuditSummary } from '@/types/audit.types';
import type { AltTextAutoApplyThreshold } from '@/types/pdfAutoMode.types';

/** Same four option labels as TenantWorkflowSettings.tsx's / JobSettingsMenu.tsx's
 * own threshold selects, so every threshold control in the app reads identically. */
const ALT_TEXT_THRESHOLD_LABELS: Record<AltTextAutoApplyThreshold, string> = {
  OFF: 'Off — apply all drafts not held for another reason',
  HIGH: 'High only — 90% confidence or more',
  HIGH_MEDIUM: 'High and medium — 70% confidence or more',
  NEVER: 'Never — hold every AI draft for review',
};

export const PdfAccessibilityPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [assigneeUserId, setAssigneeUserId] = useState('');
  // Unchecked (false) is sent to DocumentUploader as `undefined`, not
  // `false` -- an omitted upload-time override inherits the tenant's own
  // aiRemediation.fullAutoModeDefault setting, while an explicit `false`
  // would force Full Auto Mode off for this file even if the tenant
  // default is on. Checking the box only ever opts a file IN.
  const [fullAutoMode, setFullAutoMode] = useState(false);
  // Same "checking only ever opts in" contract as fullAutoMode above. Shown
  // alongside it (not as its own separate control) because it only matters
  // in practice when Full Auto Mode is also on for this file -- that's the
  // one path where nobody will be on the Audit Results page in time to set
  // this via the per-job Settings menu before the auto-started run reads it.
  const [autoEscalateOnStall, setAutoEscalateOnStall] = useState(false);
  // Same "checking only ever opts in" contract as fullAutoMode above --
  // gates visibility of the page-by-page "Review structure tags" mode on
  // this file's Audit Results page.
  const [fullQC, setFullQC] = useState(false);
  // EPUB-from-certified-PDF: same "checking only ever opts in" contract.
  // Can also be switched on later from the job's Settings menu.
  const [produceAccessibleEpub, setProduceAccessibleEpub] = useState(false);
  // Alt-text auto-apply threshold (ninja-backend M4 #1182) -- '' is
  // "Inherit from tenant", same "absent means inherit" contract as the
  // checkboxes above, just a four-option enum instead of a boolean. OFF is
  // its own explicit choice here, never the same as leaving this at
  // "Inherit from tenant". Can also be changed later from the job's
  // Settings menu.
  const [altTextAutoApplyThreshold, setAltTextAutoApplyThreshold] = useState<AltTextAutoApplyThreshold | ''>('');
  // Optional here (it can be added later in Settings); a typo blocks the
  // upload rather than being refused after the whole file was sent.
  const [epubIsbn, setEpubIsbn] = useState('');
  const epubIsbnTrimmed = produceAccessibleEpub ? epubIsbn.trim() : '';
  const epubIsbnNormalized = epubIsbnTrimmed ? normalizeIsbn13(epubIsbnTrimmed) : null;
  const epubIsbnInvalid = epubIsbnTrimmed !== '' && epubIsbnNormalized === null;

  // A Team Leader can lead more than one team, so each entry carries its
  // own teamName -- group so the dropdown can label unambiguously which
  // team's Executive is being picked.
  const isTeamLeader = user?.teamMemberships?.some((m) => m.teamRole === 'TEAM_LEADER') ?? false;
  const { data: executivesData } = useTeamExecutives(isTeamLeader);
  const executivesByTeam = useMemo(() => {
    const groups: Record<string, TeamExecutive[]> = {};
    for (const exec of executivesData?.executives ?? []) {
      (groups[exec.teamName] ??= []).push(exec);
    }
    return groups;
  }, [executivesData]);

  const navigateToResults = (jobId: string) => {
    // Validate jobId format to prevent path traversal
    if (!validateJobId(jobId)) {
      setUploadError('Unable to process upload. Please try again or contact support.');
      return;
    }
    // Redirect to the PDF audit results page
    navigate(`/pdf/audit/${jobId}`);
  };

  const handleUploadComplete = (summary: AuditSummary) => navigateToResults(summary.jobId);

  // Fires as soon as the job exists (right after upload, before the audit
  // itself has even started) -- navigating here rather than waiting for
  // handleUploadComplete removes the window where a browser refresh on
  // this page (pure component state, no job ID in the URL) loses the
  // completed-audit view entirely. /pdf/audit/:jobId is fully
  // URL/API-driven and shows its own live progress for a still-running job.
  const handleJobCreated = (jobId: string) => navigateToResults(jobId);

  const handleUploadError = (error: string) => {
    setUploadError(error);
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <Breadcrumbs items={[{ label: 'PDF Accessibility' }]} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <FileText className="h-7 w-7 text-primary-600" />
            PDF Accessibility
          </h1>
          <p className="text-gray-600 mt-1">
            Upload and audit PDF files for accessibility compliance
          </p>
        </div>
      </div>

      {uploadError && (
        <Alert variant="error" onClose={() => setUploadError(null)}>
          {uploadError}
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Upload PDF</CardTitle>
          <CardDescription>
            Upload a PDF file to analyze its accessibility features and identify issues
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isTeamLeader && (
            <div>
              <label htmlFor="pdf-assign-to" className="block text-sm font-medium text-gray-700 mb-1">
                Assign to
              </label>
              <select
                id="pdf-assign-to"
                value={assigneeUserId}
                onChange={(e) => setAssigneeUserId(e.target.value)}
                className="w-full max-w-xs rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900"
              >
                <option value="">Myself</option>
                {Object.entries(executivesByTeam).map(([teamName, executives]) => (
                  <optgroup key={teamName} label={teamName}>
                    {executives.map((exec) => (
                      <option key={exec.userId} value={exec.userId}>
                        {exec.firstName} {exec.lastName}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
          {/* A <div>, not <label> -- <label> would auto-forward its click to
              the nested Checkbox <button> (buttons are labelable elements),
              which combined with this span's own onClick would
              double-toggle. Same reasoning as PdfAuditResultsPage's own
              Re-run AI Analysis checkboxes. */}
          <div className="flex items-center gap-1.5 text-sm text-gray-700 select-none">
            <Checkbox
              checked={fullAutoMode}
              onChange={setFullAutoMode}
              aria-label="Full Auto Mode"
            />
            <span
              className="cursor-pointer"
              onClick={() => setFullAutoMode((v) => !v)}
              title="Skips the manual &quot;Start Auto Remediation&quot; click for this file -- Auto Mode starts itself once the initial audit and AI analysis complete. Leave unchecked to use your tenant's own default instead."
            >
              Full Auto Mode (skip the manual "Start Auto Remediation" step for this file)
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-sm text-gray-700 select-none">
            <Checkbox
              checked={autoEscalateOnStall}
              onChange={setAutoEscalateOnStall}
              aria-label="Auto-escalate on stall"
            />
            <span
              className="cursor-pointer"
              onClick={() => setAutoEscalateOnStall((v) => !v)}
              title="If Auto Mode would otherwise stop with no further progress, automatically escalate guidance-only Color Contrast/Link Text/Bookmark fixes to auto-apply for one more pass before stopping. Matters most together with Full Auto Mode above, since nobody will be here to set it afterward before that run starts itself. Leave unchecked to use your tenant's own default instead."
            >
              Auto-escalate on stall (for this file)
            </span>
          </div>
          <div>
            <label htmlFor="pdf-alt-text-threshold" className="block text-sm font-medium text-gray-700 mb-1">
              Alt-text auto-apply threshold
            </label>
            <select
              id="pdf-alt-text-threshold"
              value={altTextAutoApplyThreshold}
              onChange={(e) => setAltTextAutoApplyThreshold(e.target.value as AltTextAutoApplyThreshold | '')}
              className="w-full max-w-xs rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900"
              title="Which AI-drafted alt text is applied without a person for this file. Leave at 'Inherit from tenant' to use your tenant's own default instead. Can also be changed later from the job's Settings menu."
            >
              <option value="">Inherit from tenant</option>
              <option value="OFF">{ALT_TEXT_THRESHOLD_LABELS.OFF}</option>
              <option value="HIGH">{ALT_TEXT_THRESHOLD_LABELS.HIGH}</option>
              <option value="HIGH_MEDIUM">{ALT_TEXT_THRESHOLD_LABELS.HIGH_MEDIUM}</option>
              <option value="NEVER">{ALT_TEXT_THRESHOLD_LABELS.NEVER}</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 text-sm text-gray-700 select-none">
            <Checkbox
              checked={fullQC}
              onChange={setFullQC}
              aria-label="Full QC"
            />
            <span
              className="cursor-pointer"
              onClick={() => setFullQC((v) => !v)}
              title="Makes the page-by-page &quot;Review structure tags&quot; mode available on this file's Audit Results page, so an operator can inspect and correct every structure tag before the file goes out. Leave unchecked to use your tenant's own default instead."
            >
              Full QC (page-by-page structure-tag review, for this file)
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-sm text-gray-700 select-none">
            <Checkbox
              checked={produceAccessibleEpub}
              onChange={setProduceAccessibleEpub}
              aria-label="Also produce accessible EPUB"
            />
            <span
              className="cursor-pointer"
              onClick={() => setProduceAccessibleEpub((v) => !v)}
              title="Once this PDF is remediated and certified, build an accessible EPUB from it as a linked EPUB job. Can also be switched on later from the job's Settings menu. Leave unchecked to use your tenant's own default instead."
            >
              Also produce accessible EPUB (built from the certified PDF)
            </span>
          </div>
          {produceAccessibleEpub && (
            <div className="pl-6">
              <label htmlFor="pdf-epub-isbn" className="block text-sm font-medium text-gray-700 mb-1">
                EPUB ISBN <span className="font-normal text-gray-500">(optional, can be added later)</span>
              </label>
              <input
                id="pdf-epub-isbn"
                type="text"
                inputMode="numeric"
                value={epubIsbn}
                onChange={(e) => setEpubIsbn(e.target.value)}
                placeholder="978…"
                aria-invalid={epubIsbnInvalid}
                aria-describedby="pdf-epub-isbn-help"
                className="w-full max-w-xs rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900"
              />
              <p id="pdf-epub-isbn-help" className={`mt-1 text-xs ${epubIsbnInvalid ? 'text-red-600' : 'text-gray-500'}`}>
                {epubIsbnInvalid
                  ? 'Not a valid ISBN-13 (978/979 prefix, correct check digit).'
                  : 'The EPUB edition’s own ISBN from the publisher, not the print or PDF ISBN.'}
              </p>
            </div>
          )}
          <DocumentUploader
            onUploadComplete={handleUploadComplete}
            onJobCreated={handleJobCreated}
            onError={handleUploadError}
            acceptedFileTypes={['pdf']}
            endpoints={{
              pdf: {
                directUpload: '/pdf/audit-upload',
                auditFile: '/pdf/audit-file',
              },
            }}
            assigneeUserId={assigneeUserId || undefined}
            fullAutoMode={fullAutoMode || undefined}
            autoEscalateOnStall={autoEscalateOnStall || undefined}
            fullQC={fullQC || undefined}
            produceAccessibleEpub={produceAccessibleEpub || undefined}
            epubIsbn={epubIsbnNormalized ?? undefined}
            altTextAutoApplyThreshold={altTextAutoApplyThreshold || undefined}
            uploadBlockedReason={epubIsbnInvalid ? 'Fix the EPUB ISBN (or clear it) to upload.' : undefined}
          />
        </CardContent>
      </Card>
    </div>
  );
};
