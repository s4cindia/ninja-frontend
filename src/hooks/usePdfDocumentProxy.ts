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
 * of the same modal) reuse the same load rather than re-fetching.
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

const proxyCache = new Map<string, Promise<PDFDocumentProxy>>();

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

function loadDocument(pdfUrl: string): Promise<PDFDocumentProxy> {
  let promise = proxyCache.get(pdfUrl);
  if (!promise) {
    promise = pdfjs.getDocument({
      url: pdfUrl,
      httpHeaders: getAuthHeaders(),
      withCredentials: true,
    }).promise;
    // A failed load must not poison the cache for a later retry (e.g. the
    // modal being reopened after a transient network error).
    promise.catch(() => proxyCache.delete(pdfUrl));
    proxyCache.set(pdfUrl, promise);
  }
  return promise;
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

    loadDocument(pdfUrl)
      .then((proxy) => { if (!cancelled) setState({ proxy, isLoading: false, error: null }); })
      .catch((err: unknown) => {
        if (!cancelled) setState({ proxy: null, isLoading: false, error: err instanceof Error ? err : new Error('Failed to load PDF') });
      });

    return () => { cancelled = true; };
  }, [pdfUrl]);

  return state;
}
