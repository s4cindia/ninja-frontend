/**
 * JobSettingsMenu
 *
 * Per-job overflow menu on PdfAuditResultsPage's toolbar. Started as the
 * new home for "Generate ACR" (moved out of the main button row per an
 * explicit request to declutter it) -- a gear-icon trigger opening a
 * hand-rolled popover, same open/close/click-outside-free style as
 * AutoModeStartControl's own inline popover (no portal/overlay library in
 * this codebase yet, so this follows the existing pattern rather than
 * introducing one).
 *
 * Also the visible, editable-any-time home for this job's own fullAutoMode
 * / autoEscalateOnStall overrides (ninja-backend#826) -- previously
 * fullAutoMode was set-and-forget at upload time with no way to see or
 * change it afterward. Each is a three-state control (On / Off / use the
 * tenant default), since `null` ("inherit") is a real, distinct state here,
 * not just a fallback for a missing boolean.
 *
 * EPUB-from-certified-PDF: "Also produce accessible EPUB" (same three-state
 * control) and the EPUB ISBN, saved through PATCH /settings/epub. Phase 2
 * adds the print ISBN (the source of the EPUB's page numbers): its current
 * value and where it comes from are read from GET /epub-metadata (GET
 * /settings doesn't carry it), and checksum or server errors show inline.
 */

import { useState } from 'react';
import toast from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Settings } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useJobSettings, useUpdateJobEpubSettings, useUpdateJobSettings } from '@/hooks/useAutoMode';
import { getErrorMessage } from '@/services/api';
import { apiErrorOf, type EpubMetadataState } from '@/services/epub-from-pdf.service';
import { EPUB_METADATA_KEY, useEpubMetadata } from '@/hooks/useEpubMetadata';
import { normalizeIsbn13 } from '@/utils/isbn';
import type {
  AltTextAutoApplyThreshold,
  AltTextReconcileSummary,
  AltTextThresholdOverride,
  JobSettingOverride,
  UpdateJobEpubSettingsBody,
} from '@/types/pdfAutoMode.types';

interface JobSettingsMenuProps {
  jobId?: string;
  onGenerateAcr: () => void;
  generateAcrPending: boolean;
  generateAcrDisabled?: boolean;
  generateAcrDisabledTitle?: string;
  /**
   * Called after any of this menu's settings saves successfully (an
   * override, the EPUB toggle, or either ISBN). The menu only updates its
   * own jobSettingsQuery cache on success -- jobOptions on the audit page
   * (JobOptionsCard) is a separate fetch (PdfAuditResultsPage's own
   * auditResult state, not React Query), so without this it stayed on the
   * values from page load until the next unrelated refetch or a manual
   * reload. The caller re-fetches whatever view needs the fresh values.
   */
  onSettingsSaved?: () => void;
  /**
   * Called after a threshold save whose altTextReconcile actually held or
   * released a draft, and wasn't deferred to a running Auto Mode's next
   * round. The issue cards and AI-action counts on the audit page come from
   * a separate /ai-analysis fetch (fetchAiSuggestions), not this menu's own
   * jobSettingsQuery cache -- without this, a draft that just got
   * auto-applied (or just got held back) wouldn't show up there until some
   * unrelated refetch. Omitted when held and released are both 0: nothing
   * actually changed for any draft, so there's nothing to re-fetch.
   */
  onAltTextReconciled?: () => void;
}

type OverrideSelectValue = 'inherit' | 'on' | 'off';

function toSelectValue(override: boolean | null): OverrideSelectValue {
  if (override === null) return 'inherit';
  return override ? 'on' : 'off';
}

function fromSelectValue(value: OverrideSelectValue): boolean | null {
  if (value === 'inherit') return null;
  return value === 'on';
}

function OverrideRow({
  id,
  label,
  setting,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  setting: JobSettingOverride;
  disabled: boolean;
  onChange: (value: boolean | null) => void;
}) {
  return (
    <div className="px-3 py-2">
      <label htmlFor={id} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <select
        id={id}
        value={toSelectValue(setting.override)}
        disabled={disabled}
        onChange={(e) => onChange(fromSelectValue(e.target.value as OverrideSelectValue))}
        className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <option value="inherit">Use tenant default ({setting.tenantDefault ? 'On' : 'Off'})</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </div>
  );
}

/** Same four option labels as TenantWorkflowSettings.tsx's own threshold select,
 * so the tenant-wide and per-job controls read identically. */
const THRESHOLD_OPTION_LABELS: Record<AltTextAutoApplyThreshold, string> = {
  OFF: 'Off — apply all drafts not held for another reason',
  HIGH: 'High only — 90% confidence or more',
  HIGH_MEDIUM: 'High and medium — 70% confidence or more',
  NEVER: 'Never — hold every AI draft for review',
};

/** Short form of the same four labels, for the "Use tenant default (...)"
 * parenthetical -- same concise style as OverrideRow's "Use tenant default (On)". */
const THRESHOLD_SHORT_LABELS: Record<AltTextAutoApplyThreshold, string> = {
  OFF: 'Off',
  HIGH: 'High only',
  HIGH_MEDIUM: 'High and medium',
  NEVER: 'Never',
};

type ThresholdSelectValue = 'inherit' | AltTextAutoApplyThreshold;

/**
 * The per-job alt-text auto-apply threshold override -- same
 * override/tenantDefault/effective pattern as OverrideRow above, extended
 * from a boolean to the four-option enum plus "inherit". OFF is its own
 * explicit option here, never folded into "Use tenant default" (the
 * backend's contract: OFF is an explicit override, not the same as inherit).
 */
function ThresholdOverrideRow({
  id,
  setting,
  disabled,
  onChange,
}: {
  id: string;
  setting: AltTextThresholdOverride;
  disabled: boolean;
  onChange: (value: AltTextAutoApplyThreshold | null) => void;
}) {
  const value: ThresholdSelectValue = setting.override ?? 'inherit';
  return (
    <div className="px-3 py-2">
      <label htmlFor={id} className="block text-xs font-medium text-gray-600 mb-1">
        Alt-text auto-apply threshold
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value as ThresholdSelectValue;
          onChange(next === 'inherit' ? null : next);
        }}
        className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <option value="inherit">Use tenant default ({THRESHOLD_SHORT_LABELS[setting.tenantDefault]})</option>
        <option value="OFF">{THRESHOLD_OPTION_LABELS.OFF}</option>
        <option value="HIGH">{THRESHOLD_OPTION_LABELS.HIGH}</option>
        <option value="HIGH_MEDIUM">{THRESHOLD_OPTION_LABELS.HIGH_MEDIUM}</option>
        <option value="NEVER">{THRESHOLD_OPTION_LABELS.NEVER}</option>
      </select>
    </div>
  );
}

/** altTextReconcile after a threshold save -- held/released/appliedBefore
 * counts, or (while Auto Mode is running) a note that the reconciliation is
 * queued for the next round instead of already applied. */
function reconcileMessage(reconcile: AltTextReconcileSummary): string {
  if (reconcile.deferred) return 'Saved. Changes apply at the next Auto Mode round.';
  return `Saved. Held ${reconcile.held}, released ${reconcile.released}, already applied before the change: ${reconcile.appliedBefore}.`;
}

/**
 * EPUB ISBN editor. The draft starts from the saved value each time the
 * menu opens (the menu unmounts on close). Typos are flagged here; the
 * backend's own ISBN-13 check is the real one.
 */
function EpubIsbnRow({
  saved,
  disabled,
  onSave,
}: {
  saved: string | null;
  disabled: boolean;
  onSave: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState(saved ?? '');
  const trimmed = draft.trim();
  const normalized = trimmed ? normalizeIsbn13(trimmed) : null;
  const invalid = trimmed !== '' && normalized === null;
  const unchanged = (normalized ?? (trimmed === '' ? null : trimmed)) === saved;

  return (
    <div className="px-3 py-2">
      <label htmlFor="job-settings-epub-isbn" className="block text-xs font-medium text-gray-600 mb-1">
        EPUB ISBN
      </label>
      <div className="flex gap-2">
        <input
          id="job-settings-epub-isbn"
          type="text"
          inputMode="numeric"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="978…"
          aria-invalid={invalid}
          aria-describedby="job-settings-epub-isbn-help"
          className="min-w-0 flex-1 px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-50"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || invalid || unchanged}
          onClick={() => onSave(normalized)}
        >
          Save
        </Button>
      </div>
      <p
        id="job-settings-epub-isbn-help"
        className={`mt-1 text-xs ${invalid ? 'text-red-600' : 'text-gray-500'}`}
      >
        {invalid
          ? 'Not a valid ISBN-13 (978/979 prefix, correct check digit).'
          : 'The EPUB edition’s own ISBN from the publisher. Delivery is blocked until it is set.'}
      </p>
    </div>
  );
}

/**
 * Print ISBN editor (Phase 2). The draft starts from the job's own value;
 * when the job has none, the linked Product's ISBN (if any) is what the EPUB
 * uses, and is shown as such. Checksum and server errors show inline.
 */
function PrintIsbnRow({
  printIsbn,
  epubIsbn,
  disabled,
  onSave,
}: {
  printIsbn: EpubMetadataState['printIsbn'];
  epubIsbn: string | null;
  disabled: boolean;
  onSave: (value: string | null) => Promise<void>;
}) {
  const saved = printIsbn.source === 'job' ? printIsbn.isbn : null;
  const [draft, setDraft] = useState(saved ?? '');
  const [serverError, setServerError] = useState<string | null>(null);
  const trimmed = draft.trim();
  const normalized = trimmed ? normalizeIsbn13(trimmed) : null;
  const invalid = trimmed !== '' && normalized === null;
  const sameAsEpub = normalized !== null && normalized === epubIsbn;
  const unchanged = (normalized ?? (trimmed === '' ? null : trimmed)) === saved;
  const error = invalid
    ? 'Not a valid ISBN-13 (978/979 prefix, correct check digit).'
    : sameAsEpub ? "The print ISBN can't be the EPUB edition's own ISBN." : serverError;

  const source = printIsbn.source === 'job'
    ? 'Set on this job. The EPUB\u2019s page numbers come from this edition.'
    : printIsbn.source === 'product'
      ? `Not set on this job: the linked product\u2019s ISBN ${printIsbn.isbn} is used. Enter one to override it.`
      : 'Not set. The EPUB\u2019s page list then names the PDF\u2019s document ID instead.';

  return (
    <div className="px-3 py-2">
      <label htmlFor="job-settings-print-isbn" className="block text-xs font-medium text-gray-600 mb-1">
        Print ISBN
      </label>
      <div className="flex gap-2">
        <input
          id="job-settings-print-isbn"
          type="text"
          inputMode="numeric"
          value={draft}
          disabled={disabled}
          onChange={(e) => { setDraft(e.target.value); setServerError(null); }}
          placeholder="978…"
          aria-invalid={!!error}
          aria-describedby="job-settings-print-isbn-help"
          className="min-w-0 flex-1 px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-50"
        />
        <Button
          size="sm"
          variant="outline"
          aria-label="Save print ISBN"
          disabled={disabled || invalid || sameAsEpub || unchanged}
          onClick={async () => {
            setServerError(null);
            try {
              await onSave(normalized);
            } catch (err) {
              setServerError(apiErrorOf(err)?.message || getErrorMessage(err) || 'Failed to save the print ISBN');
            }
          }}
        >
          Save
        </Button>
      </div>
      <p
        id="job-settings-print-isbn-help"
        role={error ? 'alert' : undefined}
        className={`mt-1 text-xs ${error ? 'text-red-600' : 'text-gray-500'}`}
      >
        {error ?? source}
      </p>
    </div>
  );
}

export function JobSettingsMenu({ jobId, onGenerateAcr, generateAcrPending, generateAcrDisabled, generateAcrDisabledTitle, onSettingsSaved, onAltTextReconciled }: JobSettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const jobSettingsQuery = useJobSettings(jobId, { enabled: open });
  const updateJobSettings = useUpdateJobSettings(jobId);
  const updateEpubSettings = useUpdateJobEpubSettings(jobId);
  const queryClient = useQueryClient();

  const settings = jobSettingsQuery.data;
  const epubMetadataQuery = useEpubMetadata(jobId, { enabled: open && !!settings?.produceAccessibleEpub });

  const savePrintIsbn = async (value: string | null) => {
    await updateEpubSettings.mutateAsync({ printIsbn: value });
    toast.success(value ? 'Print ISBN saved' : 'Print ISBN cleared');
    if (jobId) await queryClient.invalidateQueries({ queryKey: EPUB_METADATA_KEY(jobId) });
    onSettingsSaved?.();
  };
  const updating = updateJobSettings.isPending || updateEpubSettings.isPending;

  const handleOverrideChange = (field: 'fullAutoMode' | 'autoEscalateOnStall', value: boolean | null) => {
    updateJobSettings.mutate(
      { [field]: value },
      {
        onSuccess: () => onSettingsSaved?.(),
        onError: (err) => toast.error(getErrorMessage(err) || 'Failed to update job settings'),
      }
    );
  };

  const handleThresholdChange = (value: AltTextAutoApplyThreshold | null) => {
    updateJobSettings.mutate(
      { altTextAutoApplyThreshold: value },
      {
        onSuccess: (updated) => {
          // Codex/CodeRabbit finding: the threshold itself is part of
          // jobOptions (the audit page's Job options card and the
          // downloaded report), so every successful save -- deferred or
          // not, with or without reconcile data -- must refresh it, same
          // as handleOverrideChange/handleEpubChange/savePrintIsbn below.
          onSettingsSaved?.();
          const reconcile = updated.altTextReconcile;
          if (!reconcile) return;
          toast.success(reconcileMessage(reconcile));
          // Deferred: nothing actually changed yet (queued for Auto Mode's
          // next round), and held === released === 0 means no draft's
          // status changed either -- nothing for the issue cards to show.
          if (!reconcile.deferred && (reconcile.held > 0 || reconcile.released > 0)) {
            onAltTextReconciled?.();
          }
        },
        onError: (err) => {
          const apiError = apiErrorOf(err);
          toast.error(
            apiError?.code === 'INVALID_ALT_TEXT_AUTO_APPLY_THRESHOLD'
              ? (apiError.message || 'Not a valid alt-text auto-apply threshold.')
              : getErrorMessage(err) || 'Failed to update job settings'
          );
        },
      }
    );
  };

  const handleEpubChange = (updates: UpdateJobEpubSettingsBody, success?: string) => {
    updateEpubSettings.mutate(updates, {
      onSuccess: () => {
        if (success) toast.success(success);
        onSettingsSaved?.();
      },
      onError: (err) => toast.error(getErrorMessage(err) || 'Failed to update EPUB settings'),
    });
  };

  return (
    <div className="relative">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Settings className="h-4 w-4 mr-1" />
        Settings
      </Button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-10 z-50 w-72 bg-white rounded-lg shadow-xl border border-gray-200 py-1"
        >
          <div className="px-3 py-2 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Auto Mode overrides</p>
          </div>

          {jobSettingsQuery.isLoading && (
            <div className="px-3 py-3 flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading…
            </div>
          )}

          {jobSettingsQuery.isError && (
            <p className="px-3 py-2 text-xs text-red-600">Failed to load job settings.</p>
          )}

          {settings && (
            <>
              <OverrideRow
                id="job-settings-full-auto-mode"
                label="Full Auto Mode"
                setting={settings.fullAutoMode}
                disabled={updating}
                onChange={(value) => handleOverrideChange('fullAutoMode', value)}
              />
              <OverrideRow
                id="job-settings-auto-escalate-on-stall"
                label="Auto-escalate on stall"
                setting={settings.autoEscalateOnStall}
                disabled={updating}
                onChange={(value) => handleOverrideChange('autoEscalateOnStall', value)}
              />
              {settings.altTextAutoApplyThreshold && (
                <ThresholdOverrideRow
                  id="job-settings-alt-text-threshold"
                  setting={settings.altTextAutoApplyThreshold}
                  disabled={updating}
                  onChange={handleThresholdChange}
                />
              )}
              {settings.produceAccessibleEpub && (
                <>
                  <div className="px-3 py-2 border-t border-b border-gray-100 mt-1">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Accessible EPUB</p>
                  </div>
                  <OverrideRow
                    id="job-settings-produce-accessible-epub"
                    label="Also produce accessible EPUB"
                    setting={settings.produceAccessibleEpub}
                    disabled={updating}
                    onChange={(value) => handleEpubChange({ produceAccessibleEpub: value })}
                  />
                  <EpubIsbnRow
                    saved={settings.epubIsbn ?? null}
                    disabled={updating}
                    onSave={(value) => handleEpubChange({ epubIsbn: value }, value ? 'EPUB ISBN saved' : 'EPUB ISBN cleared')}
                  />
                  {epubMetadataQuery.data && (
                    <PrintIsbnRow
                      key={`${epubMetadataQuery.data.printIsbn.source}-${epubMetadataQuery.data.printIsbn.isbn}`}
                      printIsbn={epubMetadataQuery.data.printIsbn}
                      epubIsbn={settings.epubIsbn ?? null}
                      disabled={updating}
                      onSave={savePrintIsbn}
                    />
                  )}
                  {epubMetadataQuery.isError && (
                    <p className="px-3 py-2 text-xs text-red-600">Failed to load the print ISBN.</p>
                  )}
                </>
              )}
            </>
          )}

          <div className="border-t border-gray-100 my-1" />

          <button
            role="menuitem"
            type="button"
            onClick={() => { setOpen(false); onGenerateAcr(); }}
            disabled={generateAcrPending || generateAcrDisabled}
            title={generateAcrDisabled ? generateAcrDisabledTitle : undefined}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          >
            {generateAcrPending
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <FileText className="h-4 w-4" />
            }
            {generateAcrPending ? 'Validating…' : 'Generate ACR'}
          </button>
        </div>
      )}
    </div>
  );
}
