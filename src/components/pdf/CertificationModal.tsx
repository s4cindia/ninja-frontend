/**
 * Certification Modal (EPUB-from-certified-PDF, F3)
 *
 * The operator's sign-off that this exact remediated PDF passed Acrobat Pro
 * and PAC. Shows the evidence (the uploaded Acrobat and PAC reports, and
 * whether each matches the current PDF), then the certify form:
 *   - the four Acrobat Pro attestations;
 *   - a waiver with a reason for every Failed Acrobat rule;
 *   - PAC: the PDF/UA error count (must be 0) and, when PAC shows failures,
 *     one waiver per failed WCAG-side check, with its count as PAC shows it;
 *   - optional notes.
 * The backend checks every rule and returns all unmet ones together
 * (422 CERTIFICATION_BLOCKED); they are listed here.
 *
 * An active certification is shown with its waivers and can be revoked with
 * a reason. History lists earlier ones and why each ended.
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';
import { Button } from '../ui/Button';
import { getErrorMessage } from '@/services/api';
import {
  acrobatRuleKey,
  certificationBlockedProblems,
  certificationService,
  describeRevokeReason,
  type CertificationAttestations,
  type CertificationProblem,
  type CertificationState,
  type JobCertification,
} from '@/services/certification.service';
import { acrobatReportService, type JobExternalAcrobatReport } from '@/services/acrobat-report.service';
import { getJobExternalPacReport, pacCountsState, type JobExternalPacReport } from '@/services/pac-report.service';

const MIN_REASON = 5;

const ATTESTATIONS: { key: keyof CertificationAttestations; label: string }[] = [
  { key: 'allAcrobatChecksRun', label: 'The Acrobat Accessibility Checker was run with all checks selected (none unticked).' },
  { key: 'altTextReviewedEveryFigure', label: 'Alt text was reviewed for every figure, not just checked for presence.' },
  { key: 'readingOrderSpotChecked', label: 'Reading order was spot-checked in the Tags panel.' },
  { key: 'bookmarksAndTitleChecked', label: 'Bookmarks and the document title were checked.' },
];

const NO_ATTESTATIONS: CertificationAttestations = {
  allAcrobatChecksRun: false,
  altTextReviewedEveryFigure: false,
  readingOrderSpotChecked: false,
  bookmarksAndTitleChecked: false,
};

const formatDate = (iso: string) => new Date(iso).toLocaleString();

type EvidenceStatus = 'missing' | 'not-bound' | 'stale' | 'counts-unread' | 'ok';

/** Whether a report can serve as evidence for the PDF as it is now. */
function evidenceStatus(
  report: { remediatedSha256?: string | null } | null,
  currentSha256: string | null,
): EvidenceStatus {
  if (!report) return 'missing';
  if (!report.remediatedSha256) return 'not-bound';
  if (currentSha256 && report.remediatedSha256 !== currentSha256) return 'stale';
  return 'ok';
}

/**
 * The PAC report is evidence only when its counts were read from the file:
 * missing counts are never shown as, or certified on, zeros.
 */
function pacEvidenceStatus(pac: JobExternalPacReport | null, currentSha256: string | null): EvidenceStatus {
  const status = evidenceStatus(pac, currentSha256);
  if (status === 'ok' && pac && !pacCountsState(pac).readable) return 'counts-unread';
  return status;
}

const STATUS_TEXT: Record<EvidenceStatus, string> = {
  missing: 'Not uploaded.',
  'not-bound': 'Uploaded before this job had a remediated PDF; upload it again.',
  stale: 'Made against an earlier version of the remediated PDF; re-run the check and upload a fresh report.',
  'counts-unread': "Couldn't read counts from this report. Upload PAC's PDF/UA report (the PDF PAC exports) again.",
  ok: 'Matches the current remediated PDF.',
};

function EvidenceRow({
  title,
  status,
  detail,
  onOpen,
}: {
  title: string;
  status: EvidenceStatus;
  detail?: React.ReactNode;
  onOpen?: () => void;
}) {
  const ok = status === 'ok';
  return (
    <li className="flex items-start gap-2 px-3 py-2 text-sm">
      {ok
        ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
        : <XCircle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />}
      <div className="flex-1">
        <p className="font-medium text-gray-800">{title}</p>
        <p className={`text-xs ${ok ? 'text-gray-500' : 'text-amber-700'}`}>{STATUS_TEXT[status]}</p>
        {detail && <p className="text-xs text-gray-500 mt-0.5">{detail}</p>}
      </div>
      {onOpen && (
        <button type="button" onClick={onOpen} className="text-xs font-medium text-blue-600 hover:text-blue-700">
          Open
        </button>
      )}
    </li>
  );
}

function ActiveCertification({
  cert,
  canAct,
  onRevoked,
  jobId,
}: {
  cert: JobCertification;
  canAct: boolean;
  onRevoked: () => void;
  jobId: string;
}) {
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submitRevoke = async () => {
    setError(null);
    if (reason.trim().length < MIN_REASON) {
      setError(`Give a reason (at least ${MIN_REASON} characters).`);
      return;
    }
    setIsSubmitting(true);
    try {
      await certificationService.revokeCertification(jobId, reason.trim());
      onRevoked();
    } catch (err) {
      setError(getErrorMessage(err) || 'Failed to revoke the certification.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div>
      <div className="rounded border border-green-200 bg-green-50 px-3 py-2 mb-3">
        <p className="flex items-center gap-1.5 text-sm font-medium text-green-800">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Certified on {formatDate(cert.certifiedAt)}
        </p>
        <p className="text-xs text-green-700 mt-0.5">
          Valid for the remediated PDF as it is now. Changing the PDF or replacing either report revokes it.
        </p>
      </div>

      {cert.acrobatWaivers.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-semibold text-gray-600 mb-1">Acrobat waivers ({cert.acrobatWaivers.length})</p>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-0.5">
            {cert.acrobatWaivers.map((w) => (
              <li key={w.ruleKey}><span className="font-medium">{w.rule}</span> · {w.category}: {w.reason}</li>
            ))}
          </ul>
        </div>
      )}
      {cert.pacWaivers.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-semibold text-gray-600 mb-1">
            PAC waivers, WCAG-side ({cert.pacWaivers.length}; PDF/UA errors: {cert.pacPdfUaErrorsAttested})
          </p>
          <ul className="list-disc pl-5 text-sm text-gray-700 space-y-0.5">
            {cert.pacWaivers.map((w) => (
              <li key={w.check}><span className="font-medium">{w.check}</span> ×{w.count}: {w.reason}</li>
            ))}
          </ul>
        </div>
      )}
      {cert.acrobatNotes && <p className="text-sm text-gray-700 mb-3">Notes: {cert.acrobatNotes}</p>}

      {canAct && !revoking && (
        <Button size="sm" variant="outline" onClick={() => setRevoking(true)}>Revoke certification</Button>
      )}
      {canAct && revoking && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2">
          <label htmlFor="certification-revoke-reason" className="block text-xs font-medium text-red-800 mb-1">
            Why are you revoking it?
          </label>
          <textarea
            id="certification-revoke-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={1000}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded mb-2"
          />
          {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={submitRevoke} disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Revoke
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={isSubmitting}
              onClick={() => { setRevoking(false); setReason(''); setError(null); }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

interface PacWaiverDraft { check: string; count: string; reason: string }

const EMPTY_PAC_WAIVER: PacWaiverDraft = { check: '', count: '', reason: '' };

/**
 * The certify form's own in-progress draft (attestations, the PAC/UA error
 * count, and notes) -- closing the modal mid-fill-in used to silently lose
 * all three. Kept in sessionStorage, not localStorage, so it never leaks
 * across users sharing a device and clears itself when the browser session
 * ends; explicitly cleared once certification actually succeeds, since the
 * next certify attempt (if any) starts from a clean slate, not a stale one.
 */
interface CertificationDraft {
  attestations: CertificationAttestations;
  pdfUaErrors: string;
  notes: string;
}

const certificationDraftKey = (jobId: string) => `pdf-certification-draft:${jobId}`;

function loadCertificationDraft(jobId: string): CertificationDraft | null {
  try {
    const raw = sessionStorage.getItem(certificationDraftKey(jobId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CertificationDraft>;
    return {
      attestations: { ...NO_ATTESTATIONS, ...parsed.attestations },
      pdfUaErrors: typeof parsed.pdfUaErrors === 'string' ? parsed.pdfUaErrors : '',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
    };
  } catch {
    return null;
  }
}

function saveCertificationDraft(jobId: string, draft: CertificationDraft): void {
  try {
    sessionStorage.setItem(certificationDraftKey(jobId), JSON.stringify(draft));
  } catch {
    // sessionStorage unavailable (private browsing, quota) -- the draft just won't survive a close.
  }
}

function clearCertificationDraft(jobId: string): void {
  try {
    sessionStorage.removeItem(certificationDraftKey(jobId));
  } catch {
    // ignore
  }
}

function CertifyForm({
  jobId,
  acrobat,
  pac,
  onCertified,
}: {
  jobId: string;
  acrobat: JobExternalAcrobatReport | null;
  pac: JobExternalPacReport | null;
  onCertified: () => void;
}) {
  const failedRules = acrobat?.failedRules ?? [];
  const pacFail = pac?.fail ?? 0;

  const [attestations, setAttestations] = useState<CertificationAttestations>(
    () => loadCertificationDraft(jobId)?.attestations ?? NO_ATTESTATIONS
  );
  const [acrobatReasons, setAcrobatReasons] = useState<Record<string, string>>({});
  const [pdfUaErrors, setPdfUaErrors] = useState(() => loadCertificationDraft(jobId)?.pdfUaErrors ?? '');
  const [pacWaivers, setPacWaivers] = useState<PacWaiverDraft[]>(() => (pacFail > 0 ? [{ ...EMPTY_PAC_WAIVER }] : []));
  const [notes, setNotes] = useState(() => loadCertificationDraft(jobId)?.notes ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [problems, setProblems] = useState<CertificationProblem[] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Persists the draft on every change so closing the modal mid-fill-in (or
  // reloading the page) doesn't lose it -- restored above via each field's
  // lazy initializer. Cleared on a successful certify (see submit() below).
  useEffect(() => {
    saveCertificationDraft(jobId, { attestations, pdfUaErrors, notes });
  }, [jobId, attestations, pdfUaErrors, notes]);

  const waivedOccurrences = pacWaivers.reduce((sum, w) => {
    const n = Number(w.count);
    return Number.isInteger(n) && n > 0 ? sum + n : sum;
  }, 0);

  // A PDF/UA error count above 0 can never certify: say so on the field and hold Certify back.
  const pdfUaValue = Number(pdfUaErrors.trim());
  const pdfUaBlocked = pdfUaErrors.trim() !== '' && Number.isFinite(pdfUaValue) && pdfUaValue > 0;

  const updatePacWaiver = (i: number, patch: Partial<PacWaiverDraft>) =>
    setPacWaivers((prev) => prev.map((w, j) => (j === i ? { ...w, ...patch } : w)));

  const submit = async () => {
    setFormError(null);
    setProblems(null);

    const missing = ATTESTATIONS.find(({ key }) => !attestations[key]);
    if (missing) { setFormError('Tick all four Acrobat Pro checks to certify.'); return; }

    for (const rule of failedRules) {
      if ((acrobatReasons[acrobatRuleKey(rule)] ?? '').trim().length < MIN_REASON) {
        setFormError(`Give a waiver reason (at least ${MIN_REASON} characters) for Acrobat rule "${rule.rule}", or fix it and upload a fresh report.`);
        return;
      }
    }

    const uaRaw = pdfUaErrors.trim();
    const ua = Number(uaRaw);
    if (!uaRaw || !Number.isInteger(ua) || ua < 0) { setFormError('Enter the PDF/UA error count from the PAC report.'); return; }
    if (ua > 0) { setFormError('PAC must show 0 PDF/UA errors to certify; fix them and upload a fresh PAC report.'); return; }

    for (const w of pacWaivers) {
      const count = Number(w.count);
      if (!w.check.trim() || !Number.isInteger(count) || count < 1 || w.reason.trim().length < MIN_REASON) {
        setFormError(`Complete each PAC waiver: the check's name as shown in PAC, its count, and a reason (at least ${MIN_REASON} characters).`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      await certificationService.certifyJob(jobId, {
        attestations: {
          allAcrobatChecksRun: true,
          altTextReviewedEveryFigure: true,
          readingOrderSpotChecked: true,
          bookmarksAndTitleChecked: true,
        },
        ...(notes.trim() ? { acrobatNotes: notes.trim() } : {}),
        acrobatWaivers: failedRules.map((r) => ({ ruleKey: acrobatRuleKey(r), reason: acrobatReasons[acrobatRuleKey(r)].trim() })),
        pacPdfUaErrors: ua,
        pacWaivers: pacWaivers.map((w) => ({ check: w.check.trim(), count: Number(w.count), reason: w.reason.trim() })),
      });
      clearCertificationDraft(jobId);
      onCertified();
    } catch (err) {
      const blocked = certificationBlockedProblems(err);
      if (blocked) setProblems(blocked);
      else setFormError(getErrorMessage(err) || 'Failed to certify. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-xs font-semibold text-gray-600 mb-1">Acrobat Pro checks</legend>
        <div className="space-y-1">
          {ATTESTATIONS.map(({ key, label }) => (
            <label key={key} className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={attestations[key]}
                onChange={(e) => setAttestations((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {failedRules.length > 0 && (
        <fieldset>
          <legend className="text-xs font-semibold text-gray-600 mb-1">
            Acrobat waivers: {failedRules.length} rule(s) failed
          </legend>
          <p className="text-xs text-gray-500 mb-2">
            Waive a rule only when the failure is a known Acrobat false positive; otherwise fix it and upload a fresh report.
          </p>
          <div className="space-y-2">
            {failedRules.map((r) => {
              const key = acrobatRuleKey(r);
              const id = `certification-acrobat-waiver-${key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
              return (
                <div key={key}>
                  <label htmlFor={id} className="block text-xs font-medium text-gray-700 mb-0.5">
                    Waiver reason: {r.rule} · {r.category}
                  </label>
                  <input
                    id={id}
                    type="text"
                    maxLength={1000}
                    value={acrobatReasons[key] ?? ''}
                    onChange={(e) => setAcrobatReasons((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded"
                  />
                </div>
              );
            })}
          </div>
        </fieldset>
      )}

      <fieldset>
        <legend className="text-xs font-semibold text-gray-600 mb-1">PAC</legend>
        <label htmlFor="certification-pdfua-errors" className="block text-xs font-medium text-gray-700 mb-0.5">
          PDF/UA errors shown by PAC (must be 0)
        </label>
        <input
          id="certification-pdfua-errors"
          type="number"
          min={0}
          step={1}
          value={pdfUaErrors}
          onChange={(e) => setPdfUaErrors(e.target.value)}
          aria-invalid={pdfUaBlocked || undefined}
          aria-describedby={pdfUaBlocked ? 'certification-pdfua-errors-blocked' : undefined}
          className={`w-32 px-3 py-1.5 text-sm border rounded ${pdfUaBlocked ? 'border-red-500' : 'border-gray-300'}`}
        />
        {pdfUaBlocked && (
          <p id="certification-pdfua-errors-blocked" className="mt-1 text-xs text-red-600">
            Must be 0 to certify. Fix the PDF/UA errors and upload a fresh PAC report.
          </p>
        )}
      </fieldset>

      {(pacFail > 0 || pacWaivers.length > 0) && (
        <fieldset>
          <legend className="text-xs font-semibold text-gray-600 mb-1">PAC waivers (WCAG-side failures only)</legend>
          <p className="text-xs text-gray-500 mb-2">
            PDF/UA errors must be 0, so these cover WCAG failures only. Waive each failed WCAG check once, with its
            count as PAC shows it. Waived: {waivedOccurrences} of {pacFail} failed occurrence(s).
          </p>
          <div className="space-y-2">
            {pacWaivers.map((w, i) => (
              <div key={i} role="group" aria-label={`PAC waiver ${i + 1}`} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-5">
                  <label htmlFor={`certification-pac-check-${i}`} className="block text-xs text-gray-600 mb-0.5">WCAG check (as named in PAC)</label>
                  <input
                    id={`certification-pac-check-${i}`}
                    type="text"
                    maxLength={500}
                    value={w.check}
                    onChange={(e) => updatePacWaiver(i, { check: e.target.value })}
                    className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded"
                  />
                </div>
                <div className="col-span-2">
                  <label htmlFor={`certification-pac-count-${i}`} className="block text-xs text-gray-600 mb-0.5">Count</label>
                  <input
                    id={`certification-pac-count-${i}`}
                    type="number"
                    min={1}
                    step={1}
                    value={w.count}
                    onChange={(e) => updatePacWaiver(i, { count: e.target.value })}
                    className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded"
                  />
                </div>
                <div className="col-span-4">
                  <label htmlFor={`certification-pac-reason-${i}`} className="block text-xs text-gray-600 mb-0.5">Reason</label>
                  <input
                    id={`certification-pac-reason-${i}`}
                    type="text"
                    maxLength={1000}
                    value={w.reason}
                    onChange={(e) => updatePacWaiver(i, { reason: e.target.value })}
                    className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded"
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Remove PAC waiver ${i + 1}`}
                  onClick={() => setPacWaivers((prev) => prev.filter((_, j) => j !== i))}
                  className="col-span-1 text-xs text-red-600 hover:text-red-700 pb-2"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setPacWaivers((prev) => [...prev, { ...EMPTY_PAC_WAIVER }])}
            className="mt-2 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            Add PAC waiver
          </button>
        </fieldset>
      )}

      <div>
        <label htmlFor="certification-notes" className="block text-xs font-semibold text-gray-600 mb-1">Notes (optional)</label>
        <textarea
          id="certification-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={2000}
          className="w-full px-3 py-2 text-sm border border-gray-300 rounded"
        />
      </div>

      {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
      {problems && (
        <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2">
          <p className="text-sm font-medium text-red-800 mb-1">Certification is blocked:</p>
          <ul className="list-disc pl-5 text-sm text-red-700 space-y-0.5">
            {problems.map((p, i) => <li key={`${p.code}-${i}`}>{p.message}</li>)}
          </ul>
        </div>
      )}

      <Button size="sm" onClick={submit} disabled={isSubmitting || pdfUaBlocked}>
        {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
        Certify PDF
      </Button>
    </div>
  );
}

function History({ history }: { history: JobCertification[] }) {
  const past = history.filter((c) => c.revokedAt !== null);
  if (past.length === 0) return null;
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-gray-600">Earlier certifications ({past.length})</summary>
      <ul className="mt-1 divide-y divide-gray-100 rounded border border-gray-200">
        {past.map((c) => (
          <li key={c.id} className="px-3 py-2">
            <p className="text-gray-700">Certified {formatDate(c.certifiedAt)}; ended {formatDate(c.revokedAt!)}</p>
            <p className="text-xs text-gray-500">{describeRevokeReason(c.revokedReason)}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

interface CertificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId: string;
  /** Opens the Acrobat report card (to upload or replace the report). */
  onOpenAcrobatReport?: () => void;
  /** Opens the PAC report card. */
  onOpenPacReport?: () => void;
}

export function CertificationModal({ isOpen, onClose, jobId, onOpenAcrobatReport, onOpenPacReport }: CertificationModalProps) {
  const [state, setState] = useState<CertificationState | null>(null);
  const [acrobat, setAcrobat] = useState<JobExternalAcrobatReport | null>(null);
  const [pac, setPac] = useState<JobExternalPacReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    Promise.all([
      certificationService.getCertification(jobId),
      acrobatReportService.getAcrobatReport(jobId),
      getJobExternalPacReport(jobId),
    ])
      .then(([s, a, p]) => {
        if (cancelled) return;
        setState(s);
        setAcrobat(a);
        setPac(p);
      })
      .catch((err) => { if (!cancelled) setLoadError(getErrorMessage(err) || 'Failed to load the certification.'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId, reloadKey]);

  let body: React.ReactNode;
  if (isLoading && !state) {
    body = <p className="text-sm text-gray-400 py-8 text-center">Loading…</p>;
  } else if (loadError) {
    body = <p role="alert" className="py-8 text-center text-red-600 text-sm">{loadError}</p>;
  } else if (state) {
    const current = state.currentRemediatedSha256;
    const acrobatStatus = evidenceStatus(acrobat, current);
    const pacStatus = pacEvidenceStatus(pac, current);
    const evidenceReady = current !== null && acrobatStatus === 'ok' && pacStatus === 'ok';

    body = (
      <>
        {state.active ? (
          <ActiveCertification cert={state.active} canAct={state.viewerCanAct} onRevoked={reload} jobId={jobId} />
        ) : (
          <>
            {current === null && (
              <p role="alert" className="flex items-start gap-1.5 text-sm text-amber-700 mb-3">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                This job has no remediated PDF yet, so there is nothing to certify.
              </p>
            )}
            <p className="text-xs font-semibold text-gray-600 mb-1">Evidence</p>
            <ul className="divide-y divide-gray-100 rounded border border-gray-200 mb-4">
              <EvidenceRow
                title="Acrobat accessibility report"
                status={acrobatStatus}
                detail={acrobat ? `Failed ${acrobat.failed ?? '--'} · Skipped ${acrobat.skipped ?? '--'} · Needs manual check ${acrobat.needsManualCheck ?? '--'}` : undefined}
                onOpen={onOpenAcrobatReport}
              />
              <EvidenceRow
                title="PAC PDF/UA report"
                status={pacStatus}
                detail={pac && pacCountsState(pac).readable ? `Failed ${pac.fail ?? '--'} (occurrences) · Passed ${pac.pass ?? '--'}` : undefined}
                onOpen={onOpenPacReport}
              />
            </ul>
            {!state.viewerCanAct ? (
              <p className="text-sm text-gray-500">Not certified. The job owner or their Team Leader certifies it.</p>
            ) : evidenceReady ? (
              <CertifyForm key={reloadKey} jobId={jobId} acrobat={acrobat} pac={pac} onCertified={reload} />
            ) : (
              <p className="text-sm text-gray-500">Upload both reports for the current remediated PDF to certify it.</p>
            )}
          </>
        )}
        <History history={state.history} />
      </>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>PDF Certification</DialogTitle>
          <DialogDescription>Sign off this remediated PDF in Acrobat Pro and PAC before an accessible EPUB is made from it</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto pr-1">{body}</div>
        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
