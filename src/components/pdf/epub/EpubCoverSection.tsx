/**
 * Accessible EPUB modal, Phase 2 (PR I): the EPUB's cover.
 *
 * Shows the current cover (preview, source, confirmation) and, for the job
 * owner's Team Leader or an admin (viewerCanConfirm; the cover endpoints
 * use the same check), lets them:
 * - upload a JPEG or PNG (presigned PUT, then the API validates size,
 *   dimensions, colour space... and its refusal is shown as is; a refused
 *   upload keeps the previous cover),
 * - go back to page 1 of the PDF (DELETE /epub-cover),
 * - confirm the cover (PUT /epub-metadata {confirmCover}).
 * Any change clears the confirmation and needs a rebuild; the API says so,
 * and when the modal can rebuild, a Rebuild button sits next to the notice.
 * Progress and results are announced through the modal's status region.
 */

import { useId, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { getErrorMessage } from '@/services/api';
import {
  apiErrorOf,
  epubBlockedReasons,
  epubFromPdfService,
  EpubCoverTooLargeError,
  type EpubCoverUpdateResult,
  type EpubMetadataState,
} from '@/services/epub-from-pdf.service';
import { ConfirmationNote, ErrorAlert, type MetadataSectionProps } from './EpubMetadataSections';
import { useMetadataSave } from './useMetadataSave';
import { blockerInPlainWords } from './epubPlainWords';

const COVER_SOURCE: Record<EpubMetadataState['cover']['source'], string> = {
  upload: "The publisher's uploaded cover.",
  'pdf-page': 'Page 1 of the certified PDF, rendered when the EPUB is built.',
};

const COVER_FILE = /\.(jpe?g|png)$/i;

export interface CoverSectionProps extends MetadataSectionProps {
  /** Present when the modal can start a build: shown next to "Rebuild required". */
  rebuild?: { canRebuild: boolean; onRebuilt: () => void };
}

function RebuildButton({ jobId, rebuild, announce }: { jobId: string; rebuild: NonNullable<CoverSectionProps['rebuild']>; announce: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await epubFromPdfService.generateEpub(jobId);
      announce('The EPUB rebuild has started.');
      rebuild.onRebuilt();
    } catch (err) {
      const reasons = epubBlockedReasons(err);
      setError(reasons ? `The rebuild could not start: ${reasons.map(blockerInPlainWords).join(' ')}` : getErrorMessage(err) || 'The rebuild could not start.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={run} disabled={busy || !rebuild.canRebuild}>
        {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
        Rebuild EPUB
      </Button>
      <ErrorAlert error={error} />
    </>
  );
}

export function CoverSection(props: CoverSectionProps) {
  const { jobId, metadata, onUpdated, announce, rebuild } = props;
  const { cover } = metadata;
  const built = cover.latestBuild;
  const inputId = useId();
  const helpId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<null | 'uploading' | 'checking' | 'resetting'>(null);
  const [error, setError] = useState<string | null>(null);
  const confirmSave = useMetadataSave({ jobId, onUpdated, announce });

  const applied = (next: EpubCoverUpdateResult) => {
    const { coverChange, ...state } = next;
    onUpdated(state);
    announce(coverChange.message);
  };

  const upload = async () => {
    if (!file) return;
    if (!COVER_FILE.test(file.name)) {
      setError('The cover must be a .jpg, .jpeg or .png file.');
      return;
    }
    setError(null);
    setBusy('uploading');
    announce('Uploading the cover…');
    try {
      const next = await epubFromPdfService.uploadEpubCover(jobId, file, (step) => {
        setBusy(step);
        if (step === 'checking') announce('Checking the cover…');
      });
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      applied(next);
    } catch (err) {
      const message = err instanceof EpubCoverTooLargeError ? err.message : apiErrorOf(err)?.message || getErrorMessage(err) || 'The cover could not be uploaded.';
      setError(`${message} The previous cover is kept.`);
      announce('The cover was not accepted.');
    } finally {
      setBusy(null);
    }
  };

  const usePage1 = async () => {
    setError(null);
    setBusy('resetting');
    try {
      applied(await epubFromPdfService.resetEpubCover(jobId));
    } catch (err) {
      setError(apiErrorOf(err)?.message || getErrorMessage(err) || 'The cover could not be changed.');
    } finally {
      setBusy(null);
    }
  };

  const confirm = () => confirmSave.run({ confirmCover: true }, () => 'Cover confirmed.');
  const working = !!busy || confirmSave.saving;

  return (
    <section aria-labelledby="epub-cover-heading" className="mb-5">
      <h3 id="epub-cover-heading" className="text-sm font-semibold text-gray-800 mb-1">Cover</h3>
      <ConfirmationNote confirmed={cover.confirmed} />
      <p className="text-xs text-gray-600 mt-1">{COVER_SOURCE[cover.source]}</p>

      {cover.rebuildRequired && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="flex items-start gap-1.5 text-sm font-medium text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            Rebuild required: the latest EPUB doesn&apos;t have this cover yet.
          </p>
          {rebuild && <RebuildButton jobId={jobId} rebuild={rebuild} announce={announce} />}
        </div>
      )}

      {cover.previewUrl ? (
        <div className="mt-2 flex items-start gap-3">
          <img src={cover.previewUrl} alt="Preview of the current cover" className="h-40 w-auto border border-gray-200 rounded" />
          <div className="text-xs text-gray-500">
            {built && <p>{built.width}×{built.height} px, {built.mediaType === 'image/jpeg' ? 'JPEG' : 'PNG'} (latest build)</p>}
            <a href={cover.previewUrl} target="_blank" rel="noopener noreferrer" className="text-primary-600 underline">
              Open the cover image
            </a>
          </div>
        </div>
      ) : (
        <p className="mt-1 text-xs text-gray-500">
          {cover.source === 'pdf-page' ? 'No preview yet: the cover is made when the EPUB is built.' : 'No preview available.'}
        </p>
      )}

      {metadata.viewerCanConfirm ? (
        <div className="mt-3 space-y-2">
          <div>
            <label htmlFor={inputId} className="block text-xs font-semibold text-gray-600">Upload a cover (JPEG or PNG)</label>
            <p id={helpId} className="text-xs text-gray-500 mb-1">
              RGB, at least 1000 px on the long side and 400 px on the short side, up to 10 MB.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={inputId}
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                disabled={working}
                aria-describedby={helpId}
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); }}
                className="text-sm file:mr-2 file:rounded file:border file:border-gray-300 file:bg-white file:px-2 file:py-1 file:text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
              <Button size="sm" variant="outline" onClick={upload} disabled={!file || working}>
                {(busy === 'uploading' || busy === 'checking')
                  ? <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />
                  : <Upload className="h-4 w-4 mr-1" aria-hidden="true" />}
                {busy === 'checking' ? 'Checking…' : busy === 'uploading' ? 'Uploading…' : 'Upload cover'}
              </Button>
            </div>
          </div>
          <ErrorAlert error={error ?? confirmSave.error} />
          <div className="flex flex-wrap items-center gap-2">
            {cover.source === 'upload' && (
              <Button size="sm" variant="ghost" onClick={usePage1} disabled={working}>
                {busy === 'resetting' && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
                Use page 1 instead
              </Button>
            )}
            <Button size="sm" onClick={confirm} disabled={working || !!cover.confirmed}>
              {confirmSave.saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
              Confirm cover
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-gray-500">
          Only the job owner&apos;s Team Leader or an admin can change or confirm the cover.
        </p>
      )}
    </section>
  );
}
