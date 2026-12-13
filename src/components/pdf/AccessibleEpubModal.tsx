/**
 * Accessible EPUB Modal (EPUB-from-certified-PDF, F4)
 *
 * Two parts, for the EPUB made from this PDF job:
 *   - Generation: what stands in the way of building it (not requested, not
 *     certified, converter not available yet). It builds on its own once
 *     the PDF is certified; "Generate EPUB" is retry/regenerate.
 *   - Team Leader release: the sign-off before delivery, with its four-item
 *     checklist. Shows a release that no longer counts (PDF re-certified,
 *     ISBN changed) and why, lets the release be withdrawn with a reason,
 *     and lists every release and withdrawal.
 * The backend decides who may release (the owner's Team Leader or an admin,
 * never the PDF's certifier); this card shows its answer and its reasons.
 *
 * Phase 2 (PR H) adds, between the two: the build (status, issues in plain
 * words, counts, earlier versions), the publication settings (creators and
 * publisher, hazards, summary, each confirmed by the Team Leader or an
 * admin), the cover (upload, page 1, confirm, rebuild: PR I), and the
 * features the EPUB claims. Blockers
 * are shown in plain words; saves and confirmations are announced in a
 * status region.
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/Dialog';
import { Button } from '../ui/Button';
import { getErrorMessage } from '@/services/api';
import {
  epubBlockedReasons,
  epubFromPdfService,
  getReleasedEpubDownloadUrl,
  type EpubBlocker,
  type EpubBuildState,
  type EpubGenerationState,
  type EpubMetadataState,
  type EpubReleaseChecklist,
  type EpubReleaseState,
} from '@/services/epub-from-pdf.service';
import { blockerInPlainWords } from './epub/epubPlainWords';
import { HazardsSection, PublicationSection, SummarySection } from './epub/EpubMetadataSections';
import { CoverSection } from './epub/EpubCoverSection';
import { BuildStatusSection, FeaturesSection } from './epub/EpubBuildSections';

const MIN_REASON = 5;

const CHECKLIST: { key: keyof EpubReleaseChecklist; label: string }[] = [
  { key: 'aceReportReviewed', label: "The EPUB's Ace report was reviewed." },
  { key: 'epubSpotChecked', label: 'The EPUB was opened in a reading system and spot-checked.' },
  { key: 'accessibilityMetadataChecked', label: 'The accessibility summary and metadata were checked.' },
  { key: 'isbnIsEpubEdition', label: "The ISBN is the EPUB edition's own ISBN, not the print or PDF one." },
];

const NOTHING_CHECKED: EpubReleaseChecklist = {
  aceReportReviewed: false,
  epubSpotChecked: false,
  accessibilityMetadataChecked: false,
  isbnIsEpubEdition: false,
};

const formatDate = (iso: string) => new Date(iso).toLocaleString();

/** Still in progress server-side -- the backend hasn't reached SUCCEEDED/FAILED yet. */
const isBuildActive = (status: string | undefined) => status === 'QUEUED' || status === 'RUNNING';

function ReasonList({ title, reasons }: { title: string; reasons: EpubBlocker[] }) {
  if (reasons.length === 0) return null;
  return (
    <div className="mb-3">
      <p className="text-xs font-semibold text-gray-600 mb-1">{title}</p>
      <ul className="list-disc pl-5 text-sm text-gray-700 space-y-0.5">
        {reasons.map((r, i) => <li key={`${r.code}-${i}`}>{blockerInPlainWords(r)}</li>)}
      </ul>
    </div>
  );
}

function GenerationSection({
  jobId,
  state,
  building,
  onChanged,
}: {
  jobId: string;
  state: EpubGenerationState;
  /** A build is QUEUED or RUNNING right now (polled by the parent). */
  building: boolean;
  onChanged: () => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<EpubBlocker[] | null>(null);

  const generate = async () => {
    setError(null);
    setBlocked(null);
    setIsSubmitting(true);
    try {
      await epubFromPdfService.generateEpub(jobId);
      onChanged();
    } catch (err) {
      const reasons = epubBlockedReasons(err);
      if (reasons) setBlocked(reasons);
      else setError(getErrorMessage(err) || 'Failed to start the EPUB build.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section aria-labelledby="epub-generation-heading" className="mb-5">
      <h3 id="epub-generation-heading" className="text-sm font-semibold text-gray-800 mb-1">Generation</h3>
      <p className="text-xs text-gray-500 mb-2">
        The EPUB builds on its own once the PDF is certified. Use Generate EPUB to retry or regenerate it.
      </p>
      {building
        ? <p className="text-sm text-gray-700 mb-2" data-testid="epub-generation-status">Building…</p>
        : state.canGenerate
          ? <p className="text-sm text-gray-700 mb-2" data-testid="epub-generation-status">Ready to build.</p>
          : <ReasonList title="Not ready to build:" reasons={state.blockers} />}
      {blocked && (
        <div role="alert" className="mb-2">
          <ReasonList title="The build could not start:" reasons={blocked} />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
      <Button size="sm" variant="outline" onClick={generate} disabled={building || !state.canGenerate || isSubmitting}>
        {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
        Generate EPUB
      </Button>
    </section>
  );
}

function ReleaseForm({ jobId, onReleased }: { jobId: string; onReleased: () => void }) {
  const [checked, setChecked] = useState<EpubReleaseChecklist>(NOTHING_CHECKED);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<EpubBlocker[] | null>(null);

  const submit = async () => {
    setError(null);
    setProblems(null);
    if (CHECKLIST.some(({ key }) => !checked[key])) {
      setError('Tick all four checks to release the EPUB.');
      return;
    }
    setIsSubmitting(true);
    try {
      await epubFromPdfService.releaseEpub(jobId, {
        checklist: { aceReportReviewed: true, epubSpotChecked: true, accessibilityMetadataChecked: true, isbnIsEpubEdition: true },
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      onReleased();
    } catch (err) {
      const reasons = epubBlockedReasons(err);
      if (reasons) setProblems(reasons);
      else setError(getErrorMessage(err) || 'Failed to release the EPUB.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="text-xs font-semibold text-gray-600 mb-1">Release checklist</legend>
        <div className="space-y-1">
          {CHECKLIST.map(({ key, label }) => (
            <label key={key} className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={checked[key]}
                onChange={(e) => setChecked((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="epub-release-notes" className="block text-xs font-semibold text-gray-600 mb-1">Notes (optional)</label>
        <textarea
          id="epub-release-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={2000}
          className="w-full px-3 py-2 text-sm border border-gray-300 rounded"
        />
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {problems && (
        <div role="alert">
          <ReasonList title="Release is blocked:" reasons={problems} />
        </div>
      )}
      <Button size="sm" onClick={submit} disabled={isSubmitting}>
        {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
        Release EPUB
      </Button>
    </div>
  );
}

function WithdrawControl({ jobId, onWithdrawn }: { jobId: string; onWithdrawn: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submit = async () => {
    setError(null);
    if (reason.trim().length < MIN_REASON) {
      setError(`Give a reason (at least ${MIN_REASON} characters).`);
      return;
    }
    setIsSubmitting(true);
    try {
      await epubFromPdfService.withdrawEpubRelease(jobId, reason.trim());
      onWithdrawn();
    } catch (err) {
      setError(getErrorMessage(err) || 'Failed to withdraw the release.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!open) {
    return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Withdraw release</Button>;
  }
  return (
    <div className="rounded border border-red-200 bg-red-50 px-3 py-2">
      <label htmlFor="epub-withdraw-reason" className="block text-xs font-medium text-red-800 mb-1">
        Why are you withdrawing the release?
      </label>
      <textarea
        id="epub-withdraw-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        maxLength={1000}
        className="w-full px-3 py-2 text-sm border border-gray-300 rounded mb-2"
      />
      {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={submit} disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
          Withdraw
        </Button>
        <Button size="sm" variant="ghost" disabled={isSubmitting} onClick={() => { setOpen(false); setReason(''); setError(null); }}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ReleaseHistory({ history }: { history: EpubReleaseState['history'] }) {
  if (history.length === 0) return null;
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-gray-600">Release history ({history.length})</summary>
      <ul className="mt-1 divide-y divide-gray-100 rounded border border-gray-200">
        {history.map((e, i) => (
          <li key={`${e.type}-${e.at}-${i}`} className="px-3 py-2">
            <p className="text-gray-700">
              {e.type === 'released' ? 'Released' : 'Withdrawn'} {formatDate(e.at)}
              {e.isbn ? ` · ISBN ${e.isbn}` : ''}
            </p>
            {e.reason && <p className="text-xs text-gray-500">Reason: {e.reason}</p>}
            {e.checklist?.notes && <p className="text-xs text-gray-500">Notes: {e.checklist.notes}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ReleaseSection({ jobId, state, onChanged }: { jobId: string; state: EpubReleaseState; onChanged: () => void }) {
  const canWithdraw = state.release !== null && state.viewerCanWithdraw;
  return (
    <section aria-labelledby="epub-release-heading">
      <h3 id="epub-release-heading" className="text-sm font-semibold text-gray-800 mb-1">Team Leader release</h3>
      <p className="text-xs text-gray-500 mb-2">
        {state.required
          ? 'Required before delivery. The job owner’s Team Leader or an admin releases it, never the person who certified the PDF.'
          : 'Optional for your organisation. The job owner’s Team Leader or an admin can still release it.'}
      </p>

      {state.released && state.release && (
        <div className="rounded border border-green-200 bg-green-50 px-3 py-2 mb-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-green-800">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Released on {formatDate(state.release.releasedAt)}
            {state.release.isbn ? ` (ISBN ${state.release.isbn})` : ''}
          </p>
          {state.release.checklist?.notes && <p className="text-xs text-green-700 mt-0.5">Notes: {state.release.checklist.notes}</p>}
          {state.release.fileId && <ReleasedFile fileId={state.release.fileId} sha256={state.release.sha256 ?? null} />}
        </div>
      )}

      {state.invalidReason && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-amber-700 mb-3">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          The earlier release no longer counts: {state.invalidReason}
        </p>
      )}

      {!state.released && (
        state.viewerCanRelease
          ? <ReleaseForm key={state.history.length} jobId={jobId} onReleased={onChanged} />
          : <ReasonList title="Not ready to release:" reasons={state.blockers} />
      )}

      {canWithdraw && (
        <div className="mt-3">
          <WithdrawControl key={state.history.length} jobId={jobId} onWithdrawn={onChanged} />
        </div>
      )}

      <ReleaseHistory history={state.history} />
    </section>
  );
}

interface AccessibleEpubModalProps {
  isOpen: boolean;
  onClose: () => void;
  jobId: string;
}

export function AccessibleEpubModal({ isOpen, onClose, jobId }: AccessibleEpubModalProps) {
  const [generation, setGeneration] = useState<EpubGenerationState | null>(null);
  const [release, setRelease] = useState<EpubReleaseState | null>(null);
  const [metadata, setMetadata] = useState<EpubMetadataState | null>(null);
  const [build, setBuild] = useState<EpubBuildState | null>(null);
  const [partError, setPartError] = useState<{ metadata: string | null; build: string | null }>({ metadata: null, build: null });
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const announce = useCallback((message: string) => setAnnouncement(message), []);
  // A saved or confirmed setting changes what stands in the way of release.
  const onMetadataUpdated = useCallback((next: EpubMetadataState) => {
    setMetadata(next);
    epubFromPdfService.getEpubRelease(jobId).then(setRelease).catch(() => {});
  }, [jobId]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);
    // The Phase 2 parts load on their own: one failing doesn't hide the rest.
    const failed = (err: unknown, what: string) => getErrorMessage(err) || `Failed to load ${what}.`;
    Promise.allSettled([epubFromPdfService.getEpubMetadata(jobId), epubFromPdfService.getEpubBuild(jobId)])
      .then(([m, b]) => {
        if (cancelled) return;
        setMetadata(m.status === 'fulfilled' ? m.value : null);
        setBuild(b.status === 'fulfilled' ? b.value : null);
        setPartError({
          metadata: m.status === 'rejected' ? failed(m.reason, 'the publication settings') : null,
          build: b.status === 'rejected' ? failed(b.reason, 'the build status') : null,
        });
      });
    Promise.all([epubFromPdfService.getEpubGeneration(jobId), epubFromPdfService.getEpubRelease(jobId)])
      .then(([g, r]) => {
        if (cancelled) return;
        setGeneration(g);
        setRelease(r);
      })
      .catch((err) => { if (!cancelled) setLoadError(getErrorMessage(err) || 'Failed to load the EPUB status.'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen, jobId, reloadKey]);

  const buildActive = isBuildActive(build?.latest?.status);

  // Without this, the single fetch above leaves Generation showing "Ready to
  // build." and Generate EPUB clickable for the build's entire duration --
  // real bug, since a build can be minutes long and nothing else here
  // re-fetches while it runs. Re-fetches both build and generation (the
  // generate button's own gate) every 3s while the latest build is still
  // QUEUED or RUNNING; stops on its own once the effect re-runs with
  // buildActive false (SUCCEEDED/FAILED), and on close/unmount via the
  // cleanup below.
  useEffect(() => {
    if (!isOpen || !buildActive) return;
    let cancelled = false;
    const interval = setInterval(() => {
      Promise.all([epubFromPdfService.getEpubBuild(jobId), epubFromPdfService.getEpubGeneration(jobId)])
        .then(([b, g]) => {
          if (cancelled) return;
          setBuild(b);
          setGeneration(g);
          if (!isBuildActive(b.latest?.status)) {
            announce(b.latest?.status === 'SUCCEEDED' ? 'The EPUB build finished successfully.' : 'The EPUB build failed.');
          }
        })
        .catch(() => {});
    }, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [isOpen, jobId, buildActive, announce]);

  let body: React.ReactNode;
  if (isLoading && !generation) {
    body = <p className="text-sm text-gray-400 py-8 text-center">Loading…</p>;
  } else if (loadError) {
    body = <p role="alert" className="py-8 text-center text-red-600 text-sm">{loadError}</p>;
  } else if (generation && release) {
    body = (
      <>
        <GenerationSection jobId={jobId} state={generation} building={buildActive} onChanged={reload} />
        {build && <BuildStatusSection build={build} />}
        {partError.build && <p role="alert" className="mb-5 text-sm text-red-600">{partError.build}</p>}
        {metadata && (
          <>
            <PublicationSection
              key={`pub-${JSON.stringify([metadata.creators.value, metadata.publisher.value, metadata.publicationConfirmed])}`}
              jobId={jobId} metadata={metadata} onUpdated={onMetadataUpdated} announce={announce}
            />
            <HazardsSection
              key={`haz-${JSON.stringify([metadata.hazards.value, metadata.hazards.confirmed])}`}
              jobId={jobId} metadata={metadata} onUpdated={onMetadataUpdated} announce={announce}
            />
            <SummarySection
              key={`sum-${JSON.stringify([metadata.summary.override, metadata.summary.generated])}`}
              jobId={jobId} metadata={metadata} onUpdated={onMetadataUpdated} announce={announce}
            />
            <CoverSection
              jobId={jobId} metadata={metadata} onUpdated={onMetadataUpdated} announce={announce}
              rebuild={{ canRebuild: generation.canGenerate, onRebuilt: reload }}
            />
          </>
        )}
        {partError.metadata && <p role="alert" className="mb-5 text-sm text-red-600">{partError.metadata}</p>}
        {build && <FeaturesSection build={build} />}
        <ReleaseSection jobId={jobId} state={release} onChanged={reload} />
      </>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Accessible EPUB</DialogTitle>
          <DialogDescription>Build the EPUB from the certified PDF, then release it for delivery</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto pr-1">{body}</div>
        <div role="status" aria-live="polite" className="sr-only">{announcement}</div>
        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The released EPUB (conformance claim stamped in): its sha256 and a download. */
function ReleasedFile({ fileId, sha256 }: { fileId: string; sha256: string | null }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      window.open(await getReleasedEpubDownloadUrl(fileId), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mt-1.5 text-xs text-green-800" data-testid="released-file">
      {sha256 && (
        <p>
          Released file SHA-256: <code className="break-all font-mono" title={sha256}>{sha256}</code>
        </p>
      )}
      <Button type="button" variant="outline" size="sm" className="mt-1" onClick={download} disabled={downloading}>
        {downloading ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" aria-hidden="true" /> : null}
        Download released EPUB
      </Button>
      {error && <p role="alert" className="text-red-700 mt-1">{error}</p>}
    </div>
  );
}
