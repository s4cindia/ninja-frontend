/**
 * Accessible EPUB modal, Phase 2 (PR H): the build -- status, stage, issues
 * in plain words, the main counts, every earlier version with links to its
 * EPUB checks and file -- and what the EPUB claims (schema.org access
 * modes and accessibility features), read-only.
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Info, Loader2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { getErrorMessage } from '@/services/api';
import {
  getReleasedEpubDownloadUrl,
  type EpubBuildIssue,
  type EpubBuildState,
  type EpubBuildSummary,
} from '@/services/epub-from-pdf.service';
import {
  ACCESS_MODE_WORDS, BUILD_STAGE_WORDS, BUILD_STATUS_WORDS, FEATURE_WORDS, issueInPlainWords,
} from './epubPlainWords';

const formatDate = (iso: string) => new Date(iso).toLocaleString();
const statusWords = (s: string) => BUILD_STATUS_WORDS[s] ?? s;
const stageWords = (s: string) => BUILD_STAGE_WORDS[s] ?? s;

const SEVERITY: Record<EpubBuildIssue['severity'], { label: string; icon: typeof Info; className: string }> = {
  error: { label: 'Error', icon: XCircle, className: 'text-red-700' },
  warning: { label: 'Warning', icon: AlertTriangle, className: 'text-amber-700' },
  info: { label: 'Note', icon: Info, className: 'text-gray-600' },
};

function IssueList({ issues }: { issues: EpubBuildIssue[] }) {
  if (issues.length === 0) return <p className="text-xs text-gray-500">No issues reported.</p>;
  return (
    <ul className="space-y-1" aria-label="Build issues">
      {issues.map((issue) => {
        const s = SEVERITY[issue.severity] ?? SEVERITY.info;
        const Icon = s.icon;
        return (
          <li key={issue.code} className={`flex items-start gap-1.5 text-sm ${s.className}`}>
            <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <span className="font-medium">{s.label}:</span> {issueInPlainWords(issue)}
              {issue.count > 1 && <span className="text-gray-500"> ({issue.count} times)</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Opens a short-lived download link for an EPUB file. */
function DownloadEpub({ fileId, label }: { fileId: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      window.open(await getReleasedEpubDownloadUrl(fileId), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(getErrorMessage(err) || 'The download link could not be made.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={download} disabled={busy}>
        {busy && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" aria-hidden="true" />}
        {label}
      </Button>
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
    </>
  );
}

function BuildLinks({ build }: { build: EpubBuildSummary }) {
  if (!build.epubJobId && !build.epubFileId) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {build.epubJobId && (
        <Link to={`/jobs/${encodeURIComponent(build.epubJobId)}`} className="text-sm text-primary-600 underline">
          EPUB checks for version {build.version}
        </Link>
      )}
      {build.epubFileId && <DownloadEpub fileId={build.epubFileId} label={`Download version ${build.version}`} />}
    </span>
  );
}

const num = (v: unknown) => (typeof v === 'number' ? v : null);

/** The counts worth seeing at a glance, from the build's stats and features. */
function BuildStats({ latest }: { latest: NonNullable<EpubBuildState['latest']> }) {
  const stats = (latest.stats ?? {}) as { pageCount?: unknown; epub?: { bytes?: unknown }; stages?: { durationMs?: unknown }[] };
  const f = latest.features;
  const bytes = num(stats.epub?.bytes);
  const durationMs = Array.isArray(stats.stages) ? stats.stages.reduce((n, s) => n + (num(s.durationMs) ?? 0), 0) : null;
  const rows: [string, string][] = [];
  if (num(stats.pageCount) !== null) rows.push(['PDF pages', String(stats.pageCount)]);
  if (f) {
    rows.push(['Sections', `${f.divisions} (${f.sectionsWithRole} with a role such as chapter or index)`]);
    rows.push(['Figures', String(f.figures)], ['Tables', String(f.tables)]);
    rows.push(['Page-break markers', String(f.pageList.markers)]);
    if (f.index.locators > 0) rows.push(['Index page references linked', `${f.index.linked} of ${f.index.locators}`]);
    if (f.notes.references > 0) rows.push(['Note references linked', `${f.notes.linked} of ${f.notes.references}`]);
  }
  if (bytes !== null) rows.push(['EPUB size', `${(bytes / 1024 / 1024).toFixed(1)} MB`]);
  if (durationMs) rows.push(['Build time', `${Math.round(durationMs / 1000)} s`]);
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm mt-2">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-gray-500">{k}</dt>
          <dd className="text-gray-800">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BuildStatusSection({ build }: { build: EpubBuildState }) {
  const { latest, history } = build;
  return (
    <section aria-labelledby="epub-build-heading" className="mb-5">
      <h3 id="epub-build-heading" className="text-sm font-semibold text-gray-800 mb-1">Build status</h3>
      {!latest ? (
        <p className="text-sm text-gray-500">No EPUB has been built yet.</p>
      ) : (
        <>
          <p className="text-sm text-gray-800">
            <span className="font-medium">Version {latest.version}: {statusWords(latest.status)}</span>
            {latest.stage && latest.status !== 'SUCCEEDED' && <> at “{stageWords(latest.stage)}”</>}
            {latest.finishedAt ? ` · finished ${formatDate(latest.finishedAt)}` : ` · started ${formatDate(latest.startedAt ?? latest.createdAt)}`}
          </p>
          {latest.status === 'FAILED' && latest.errorMessage && (
            <p className="text-sm text-red-700 mt-1">{latest.errorMessage}</p>
          )}
          <div className="mt-2"><IssueList issues={latest.issues ?? []} /></div>
          <BuildStats latest={latest} />
          <div className="mt-2"><BuildLinks build={latest} /></div>
        </>
      )}
      {history.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs font-semibold text-gray-600">Earlier versions ({history.length})</summary>
          <ul className="mt-1 divide-y divide-gray-100 rounded border border-gray-200">
            {history.map((b) => (
              <li key={b.id} className="px-3 py-2 space-y-1">
                <p className="text-gray-700">
                  Version {b.version}: {statusWords(b.status)} · {formatDate(b.finishedAt ?? b.createdAt)}
                </p>
                <BuildLinks build={b} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function FeaturesSection({ build }: { build: EpubBuildState }) {
  const claims = build.latest?.claims ?? null;
  return (
    <section aria-labelledby="epub-features-heading" className="mb-5">
      <h3 id="epub-features-heading" className="text-sm font-semibold text-gray-800 mb-1">Accessibility features</h3>
      {!build.latest ? (
        <p className="text-sm text-gray-500">No EPUB has been built yet.</p>
      ) : !claims ? (
        <p className="text-sm text-gray-500">Not recorded for this build. Rebuild the EPUB to see what it claims.</p>
      ) : (
        <>
          <p className="text-xs text-gray-500 mb-1">
            What version {build.latest.version} of the EPUB claims, from what it contains. Release checks the content again.
          </p>
          <ul className="list-disc pl-5 text-sm text-gray-800" aria-label="Accessibility features the EPUB claims">
            {claims.features.map((f) => <li key={f}>{FEATURE_WORDS[f] ?? f}</li>)}
          </ul>
          <p className="text-xs text-gray-600 mt-1">
            Content is in: {claims.accessModes.map((m) => ACCESS_MODE_WORDS[m] ?? m).join(' and ')}.
          </p>
        </>
      )}
    </section>
  );
}
