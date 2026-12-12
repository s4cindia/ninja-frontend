/**
 * Accessible EPUB modal, Phase 2 (PR H): the EPUB's publication settings --
 * creators and publisher, accessibility hazards, accessibility summary --
 * and the cover as it stands (upload and confirmation come later).
 *
 * The backend decides who may confirm (the job owner's Team Leader or an
 * admin: viewerCanConfirm) and keeps the rules: saving a changed value
 * clears its confirmation, and confirming refuses an incomplete or
 * "unknown" statement with a 422 whose message is shown as is. Every save
 * and confirmation is announced through the modal's status region.
 */

import { useId, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { AccessibilityHazardsSelector } from '@/components/batch/AccessibilityHazardsSelector';
import { getErrorMessage } from '@/services/api';
import { useAuthStore } from '@/stores/auth.store';
import {
  apiErrorOf,
  epubFromPdfService,
  type EpubConfirmation,
  type EpubMetadataState,
  type EpubMetadataUpdate,
} from '@/services/epub-from-pdf.service';
import { hazardWords, selectorValueOf, storedValueOf, type SelectorHazardValue } from './epubPlainWords';

export interface MetadataSectionProps {
  jobId: string;
  metadata: EpubMetadataState;
  onUpdated: (next: EpubMetadataState) => void;
  /** Says a change out loud (the modal's role="status" region). */
  announce: (message: string) => void;
}

const formatDate = (iso: string) => new Date(iso).toLocaleString();
const sameList = (a: string[] | null, b: string[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Who confirmed and when, or that nothing is confirmed. */
export function ConfirmationNote({ confirmed }: { confirmed: EpubConfirmation | null }) {
  const me = useAuthStore((s) => s.user?.id);
  if (!confirmed) {
    return (
      <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Not confirmed
      </p>
    );
  }
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-green-700">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      Confirmed by {confirmed.byId === me ? 'you' : `user ${confirmed.byId}`} on {formatDate(confirmed.at)}
    </p>
  );
}

const NOT_LEADER_NOTE = "Only the job owner's Team Leader or an admin can confirm.";

/** Sends one update; reports the API's message (e.g. a 422) in an alert, announces success. */
function useMetadataSave({ jobId, onUpdated, announce }: Omit<MetadataSectionProps, 'metadata'>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (body: EpubMetadataUpdate, success: (next: EpubMetadataState) => string): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const next = await epubFromPdfService.updateEpubMetadata(jobId, body);
      onUpdated(next);
      announce(success(next));
      return true;
    } catch (err) {
      setError(apiErrorOf(err)?.message || getErrorMessage(err) || 'The change could not be saved.');
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, run };
}

function ErrorAlert({ error }: { error: string | null }) {
  return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null;
}

function ClearsConfirmationWarning({ id }: { id: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      You have unsaved changes. Saving them clears the confirmation; it must then be confirmed again.
    </p>
  );
}

// ─── Publication ─────────────────────────────────────────────────────────

const CREATOR_SOURCE: Record<EpubMetadataState['creators']['source'], string> = {
  job: 'Set on this job.',
  'pdf-xmp': "Prefilled from the PDF's metadata.",
  none: "The PDF's metadata names no creator; add them here.",
};
const PUBLISHER_SOURCE: Record<EpubMetadataState['publisher']['source'], string> = {
  job: 'Set on this job.',
  tenant: "Prefilled from your organisation's default publisher.",
  none: 'No default publisher is set; enter it here.',
};

export function PublicationSection(props: MetadataSectionProps) {
  const { metadata } = props;
  const [creators, setCreators] = useState<string[]>(metadata.creators.value.length ? metadata.creators.value : ['']);
  const [publisher, setPublisher] = useState(metadata.publisher.value ?? '');
  const { saving, error, run } = useMetadataSave(props);
  const warningId = useId();

  const draftCreators = creators.map(tidy).filter(Boolean);
  const draftPublisher = tidy(publisher);
  const creatorsChanged = !sameList(draftCreators, metadata.creators.value);
  const publisherChanged = draftPublisher !== (metadata.publisher.value ?? '');
  const dirty = creatorsChanged || publisherChanged;
  const changes: EpubMetadataUpdate = {
    ...(creatorsChanged && { creators: draftCreators }),
    ...(publisherChanged && { publisher: draftPublisher || null }),
  };
  const confirmed = metadata.publicationConfirmed;

  const save = () => run(changes, (next) => next.publicationConfirmed
    ? 'Creators and publisher saved.'
    : confirmed ? 'Creators and publisher saved. Their confirmation was cleared; they need confirming again.' : 'Creators and publisher saved.');
  const confirm = () => run({ ...changes, confirmPublication: true }, () => 'Creators and publisher confirmed.');

  return (
    <section aria-labelledby="epub-publication-heading" className="mb-5">
      <h3 id="epub-publication-heading" className="text-sm font-semibold text-gray-800 mb-1">Publication</h3>
      <ConfirmationNote confirmed={confirmed} />
      <fieldset className="mt-2">
        <legend className="text-xs font-semibold text-gray-600">Creators (dc:creator), in order</legend>
        <p className="text-xs text-gray-500 mb-1">{CREATOR_SOURCE[metadata.creators.source]}</p>
        <ul className="space-y-1">
          {creators.map((c, i) => (
            <li key={i} className="flex gap-2">
              <label htmlFor={`epub-creator-${i}`} className="sr-only">Creator {i + 1}</label>
              <input
                id={`epub-creator-${i}`}
                type="text"
                value={c}
                maxLength={200}
                disabled={saving}
                onChange={(e) => setCreators((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                aria-describedby={dirty && confirmed ? warningId : undefined}
                className="min-w-0 flex-1 px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Remove creator ${i + 1}`}
                disabled={saving || creators.length === 1}
                onClick={() => setCreators((prev) => prev.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="ghost" className="mt-1" disabled={saving} onClick={() => setCreators((prev) => [...prev, ''])}>
          <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
          Add creator
        </Button>
      </fieldset>
      <div className="mt-2">
        <label htmlFor="epub-publisher" className="block text-xs font-semibold text-gray-600">Publisher (dc:publisher)</label>
        <p id="epub-publisher-source" className="text-xs text-gray-500 mb-1">{PUBLISHER_SOURCE[metadata.publisher.source]}</p>
        <input
          id="epub-publisher"
          type="text"
          value={publisher}
          maxLength={200}
          disabled={saving}
          onChange={(e) => setPublisher(e.target.value)}
          aria-describedby={`epub-publisher-source${dirty && confirmed ? ` ${warningId}` : ''}`}
          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      </div>
      <div className="mt-2 space-y-2">
        {dirty && confirmed && <ClearsConfirmationWarning id={warningId} />}
        <ErrorAlert error={error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={save} disabled={saving || !dirty}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
            Save publication
          </Button>
          {metadata.viewerCanConfirm && (
            <Button size="sm" onClick={confirm} disabled={saving || draftCreators.length === 0 || !draftPublisher || (!dirty && !!confirmed)}>
              Confirm creators and publisher
            </Button>
          )}
        </div>
        {!metadata.viewerCanConfirm && <p className="text-xs text-gray-500">{NOT_LEADER_NOTE}</p>}
      </div>
    </section>
  );
}

// ─── Hazards ─────────────────────────────────────────────────────────────

export function HazardsSection(props: MetadataSectionProps) {
  const { metadata } = props;
  const stored = metadata.hazards.value;
  const representable = selectorValueOf(stored);
  const [choice, setChoice] = useState<SelectorHazardValue>(representable ?? '');
  const [touched, setTouched] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const { saving, error, run } = useMetadataSave(props);
  const warningId = useId();

  // A stored statement the selector can't show is kept as stored until someone chooses otherwise.
  const needsReview = representable === null && !touched;
  const draft = touched ? storedValueOf(choice) : stored;
  const dirty = touched && !sameList(draft, stored);
  const confirmed = metadata.hazards.confirmed;

  const save = () => run({ hazards: draft }, (next) => next.hazards.confirmed || !confirmed
    ? 'Hazards saved.'
    : 'Hazards saved. Their confirmation was cleared; they need confirming again.');
  const confirm = () => run({ ...(dirty && { hazards: draft }), confirmHazards: true }, () => 'Hazards confirmed.');

  return (
    <section aria-labelledby="epub-hazards-heading" className="mb-5">
      <h3 id="epub-hazards-heading" className="text-sm font-semibold text-gray-800 mb-1">Hazards</h3>
      <ConfirmationNote confirmed={confirmed} />
      <p className="text-xs text-gray-600 mt-1">
        Stored: {stored ? stored.map(hazardWords).join(', ') : 'not stated yet'}
      </p>
      {needsReview && (
        <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p>
            The stored statement (<code className="font-mono">{stored!.join(', ')}</code>) can&apos;t be shown in the options
            below. It is kept exactly as stored. Choose hazards below to replace it, or review it and keep it.
          </p>
          <label className="mt-1 flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            I have reviewed the stored statement and want to keep it as it is.
          </label>
        </div>
      )}
      <div className="mt-2">
        <AccessibilityHazardsSelector
          value={choice}
          onChange={(v) => { setChoice(v); setTouched(true); }}
        />
      </div>
      <div className="mt-2 space-y-2">
        {dirty && confirmed && <ClearsConfirmationWarning id={warningId} />}
        <ErrorAlert error={error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={save} disabled={saving || !dirty || !draft}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
            Save hazards
          </Button>
          {metadata.viewerCanConfirm && (
            <Button
              size="sm"
              onClick={confirm}
              disabled={saving || !draft || (needsReview && !reviewed) || (!dirty && !!confirmed)}
            >
              Confirm hazards
            </Button>
          )}
        </div>
        {needsReview && metadata.viewerCanConfirm && !reviewed && (
          <p className="text-xs text-gray-500">Review the stored statement before confirming it.</p>
        )}
        {!metadata.viewerCanConfirm && <p className="text-xs text-gray-500">{NOT_LEADER_NOTE}</p>}
      </div>
    </section>
  );
}

// ─── Summary ─────────────────────────────────────────────────────────────

export function SummarySection(props: MetadataSectionProps) {
  const { metadata } = props;
  const { override, generated } = metadata.summary;
  const [text, setText] = useState(override ?? generated ?? '');
  const { saving, error, run } = useMetadataSave(props);

  const typed = text.trim();
  // Blank, or the generated text itself: use the generated summary (null).
  const next = !typed || typed === generated ? null : typed;
  const dirty = next !== override;

  const save = () => run({ summary: next }, () => (next === null ? 'Summary set to the generated text.' : 'Summary saved.'));
  const reset = async () => {
    if (await run({ summary: null }, () => 'Summary reset to the generated text.')) setText(generated ?? '');
  };

  return (
    <section aria-labelledby="epub-summary-heading" className="mb-5">
      <h3 id="epub-summary-heading" className="text-sm font-semibold text-gray-800 mb-1">Accessibility summary</h3>
      <p id="epub-summary-state" className="text-xs text-gray-500 mb-1">
        {override === null
          ? generated === null
            ? 'The summary is generated from the EPUB; build it to see the text.'
            : 'Using the generated summary. Edit it to write your own.'
          : 'Using your own text, not the generated summary.'}
      </p>
      <label htmlFor="epub-summary" className="sr-only">Accessibility summary (schema:accessibilitySummary)</label>
      <textarea
        id="epub-summary"
        value={text}
        rows={5}
        maxLength={4000}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
        aria-describedby="epub-summary-state"
        className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
      />
      <div className="mt-2 space-y-2">
        <ErrorAlert error={error} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={save} disabled={saving || !dirty}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />}
            Save summary
          </Button>
          <Button size="sm" variant="ghost" onClick={reset} disabled={saving || (override === null && text === (generated ?? ''))}>
            Reset to generated
          </Button>
        </div>
      </div>
    </section>
  );
}

// ─── Cover (read-only until PR I) ────────────────────────────────────────

const COVER_SOURCE: Record<EpubMetadataState['cover']['source'], string> = {
  upload: "The publisher's uploaded cover.",
  'pdf-page': 'Page 1 of the certified PDF, rendered when the EPUB is built.',
};

export function CoverSection({ metadata }: { metadata: EpubMetadataState }) {
  const { cover } = metadata;
  const built = cover.latestBuild;
  return (
    <section aria-labelledby="epub-cover-heading" className="mb-5">
      <h3 id="epub-cover-heading" className="text-sm font-semibold text-gray-800 mb-1">Cover</h3>
      <ConfirmationNote confirmed={cover.confirmed} />
      <p className="text-xs text-gray-600 mt-1">{COVER_SOURCE[cover.source]}</p>
      {cover.rebuildRequired && (
        <p className="mt-1 flex items-start gap-1.5 text-sm font-medium text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          Rebuild required: the latest EPUB doesn&apos;t have this cover yet.
        </p>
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
      <p className="mt-2 text-xs text-gray-500 italic">Uploading a cover and confirming it will be added here in the next update.</p>
    </section>
  );
}
