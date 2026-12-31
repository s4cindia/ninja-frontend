/**
 * Loads one PDF document ONCE via pdfjs's own getDocument -- NOT
 * react-pdf's <Document>, which runs its own separate getDocument() call
 * (and its own fetch/parse of the whole file) every time it's mounted.
 * Every FigureCropPreview in a review modal shares this single
 * PDFDocumentProxy instead of each loading/parsing the file itself; a
 * document with ~150 figures used to mean ~150 independent loads of the
 * same PDF.
 *
 * Cached by pdfUrl at module scope, so multiple components (or a remount
 * of the same modal) reuse the same load rather than re-fetching. Each
 * consumer acquires on mount and releases on unmount (reference-counted);
 * a document whose refcount drops to 0 isn't destroyed immediately --
 * it sits for a short grace period (GRACE_PERIOD_MS) so closing and
 * reopening the modal for the same job doesn't force a reload, then is
 * destroyed if nothing re-acquired it in that window. The cache itself is
 * capped (MAX_CACHED_DOCUMENTS) so switching between jobs/documents can't
 * accumulate an unbounded number of parsed PDFs.
 */
import { useEffect, useState } from 'react';
import { pdfjs } from 'react-pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';

// Same local worker PdfPreviewPanel.tsx and FigureCropPreview.tsx already
// point at -- a harmless no-op once any of them has set it.
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';

export interface PdfDocumentProxyState {
  proxy: PDFDocumentProxy | null;
  isLoading: boolean;
  error: Error | null;
}

interface CacheEntry {
  promise: Promise<PDFDocumentProxy>;
  refCount: number;
  destroyTimer: ReturnType<typeof setTimeout> | null;
}

const GRACE_PERIOD_MS = 30_000;
const MAX_CACHED_DOCUMENTS = 2;

// Map iteration order is insertion order; touch() re-inserts a key on
// every acquire, so the first entry is always the genuine
// least-recently-used one.
const proxyCache = new Map<string, CacheEntry>();

function getAuthHeaders(): Record<string, string> {
  try {
    const stored = localStorage.getItem('ninja-auth');
    if (stored) {
      const parsed = JSON.parse(stored);
      const token = parsed.state?.accessToken;
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // Ignore parse errors
  }
  return {};
}

function destroyEntry(entry: CacheEntry): void {
  entry.promise.then((proxy) => proxy.destroy()).catch(() => {});
}

function touch(pdfUrl: string, entry: CacheEntry): void {
  proxyCache.delete(pdfUrl);
  proxyCache.set(pdfUrl, entry);
}

function evictLeastRecentlyUsedIfNeeded(): void {
  if (proxyCache.size < MAX_CACHED_DOCUMENTS) return;
  // Prefer evicting an entry nobody is actively using. A still-mounted
  // consumer must never have its proxy pulled out from under it just
  // because the cache is at capacity -- if every cached entry is in
  // active use (rare, since this cap is sized for "the job just
  // navigated away from" + "the job just navigated to"), let the cache
  // briefly exceed the cap by one rather than break a live consumer.
  for (const [pdfUrl, entry] of proxyCache) {
    if (entry.refCount === 0) {
      if (entry.destroyTimer) clearTimeout(entry.destroyTimer);
      destroyEntry(entry);
      proxyCache.delete(pdfUrl);
      return;
    }
  }
}

function acquireDocument(pdfUrl: string): Promise<PDFDocumentProxy> {
  const existing = proxyCache.get(pdfUrl);
  if (existing) {
    if (existing.destroyTimer) {
      clearTimeout(existing.destroyTimer);
      existing.destroyTimer = null;
    }
    existing.refCount += 1;
    touch(pdfUrl, existing);
    return existing.promise;
  }

  evictLeastRecentlyUsedIfNeeded();

  const promise = pdfjs.getDocument({
    url: pdfUrl,
    httpHeaders: getAuthHeaders(),
    withCredentials: true,
  }).promise;

  const entry: CacheEntry = { promise, refCount: 1, destroyTimer: null };
  // A failed load must not poison the cache for a later retry (e.g. the
  // modal being reopened after a transient network error).
  promise.catch(() => proxyCache.delete(pdfUrl));
  proxyCache.set(pdfUrl, entry);
  return promise;
}

function releaseDocument(pdfUrl: string): void {
  const entry = proxyCache.get(pdfUrl);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount > 0) return;

  entry.destroyTimer = setTimeout(() => {
    const current = proxyCache.get(pdfUrl);
    if (current && current.refCount === 0) {
      destroyEntry(current);
      proxyCache.delete(pdfUrl);
    }
  }, GRACE_PERIOD_MS);
}

/** Test-only: clears every cached entry and cancels any pending destroy timers. */
export function __resetPdfDocumentProxyCacheForTests(): void {
  for (const entry of proxyCache.values()) {
    if (entry.destroyTimer) clearTimeout(entry.destroyTimer);
  }
  proxyCache.clear();
}

export function usePdfDocumentProxy(pdfUrl: string | null): PdfDocumentProxyState {
  const [state, setState] = useState<PdfDocumentProxyState>({ proxy: null, isLoading: !!pdfUrl, error: null });

  useEffect(() => {
    if (!pdfUrl) {
      setState({ proxy: null, isLoading: false, error: null });
      return;
    }
    let cancelled = false;
    setState({ proxy: null, isLoading: true, error: null });

    acquireDocument(pdfUrl)
      .then((proxy) => { if (!cancelled) setState({ proxy, isLoading: false, error: null }); })
      .catch((err: unknown) => {
        if (!cancelled) setState({ proxy: null, isLoading: false, error: err instanceof Error ? err : new Error('Failed to load PDF') });
      });

    return () => {
      cancelled = true;
      releaseDocument(pdfUrl);
    };
  }, [pdfUrl]);

  return state;
}
