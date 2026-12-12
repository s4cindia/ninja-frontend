/**
 * Synthetic API states for the Accessible EPUB modal's tests (no real
 * titles, names or ISBNs; ISBNs are built at runtime in the tests).
 */
import type { EpubBuildState, EpubMetadataState } from '@/services/epub-from-pdf.service';

type DeepPartialMetadata = { [K in keyof EpubMetadataState]?: Partial<EpubMetadataState[K]> | EpubMetadataState[K] };

export function metadataState(over: DeepPartialMetadata = {}): EpubMetadataState {
  const base: EpubMetadataState = {
    creators: { value: ['Ada Example'], source: 'pdf-xmp', prefill: ['Ada Example'] },
    publisher: { value: 'Example Press', source: 'tenant', tenantDefault: 'Example Press' },
    publicationConfirmed: null,
    hazards: { value: null, confirmed: null, allowed: ['none', 'unknown', 'flashing', 'motionSimulation', 'sound'] },
    summary: { override: null, generated: 'This EPUB was converted from a PDF certified as accessible (PDF/UA). Hazards have not yet been assessed.' },
    cover: { source: 'pdf-page', fileId: null, confirmed: null, latestBuild: null, rebuildRequired: false, previewUrl: null },
    printIsbn: { isbn: null, source: null },
    viewerCanConfirm: false,
    releaseBlockers: [],
  };
  const merged = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(over)) {
    const b = (base as unknown as Record<string, unknown>)[k];
    merged[k] = v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b) ? { ...b, ...v } : v;
  }
  return merged as unknown as EpubMetadataState;
}

export const NO_BUILDS: EpubBuildState = { latest: null, history: [] };

export function buildState(latestOver: Partial<NonNullable<EpubBuildState['latest']>> = {}, history: EpubBuildState['history'] = []): EpubBuildState {
  return {
    latest: {
      id: 'build-3', version: 3, certificationId: 'cert-1', trigger: 'certification', status: 'SUCCEEDED', stage: 'handing-off',
      errorCode: null, epubSha256: 'a'.repeat(64), epubJobId: 'epub-job-3', epubFileId: 'epub-file-3',
      createdAt: '2026-12-10T10:00:00Z', finishedAt: '2026-12-10T10:02:00Z', requestedById: 'leader-1', errorMessage: null,
      issues: [], stats: { pageCount: 12, epub: { bytes: 2 * 1024 * 1024 }, stages: [{ durationMs: 60_000 }, { durationMs: 30_000 }] },
      features: {
        divisions: 5, sectionsWithRole: 4, figures: 2, tables: 1, pageList: { markers: 12 },
        index: { locators: 0, linked: 0 }, notes: { references: 3, linked: 3, footnotes: 3, endnotes: 0 },
      },
      claims: {
        accessModes: ['textual', 'visual'], accessModeSufficient: ['textual', 'textual,visual'],
        features: ['structuralNavigation', 'tableOfContents', 'readingOrder', 'alternativeText', 'pageBreakMarkers', 'pageNavigation'],
      },
      startedAt: '2026-12-10T10:00:00Z',
      ...latestOver,
    },
    history,
  };
}
