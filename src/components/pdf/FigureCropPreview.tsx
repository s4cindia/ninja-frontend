/**
 * A small cropped preview of just one Figure's region on its page.
 *
 * Shares one PDFDocumentProxy across every instance in a review modal
 * (usePdfDocumentProxy) instead of each mounting its own react-pdf
 * <Document> -- a document with ~150 figures used to mean ~150
 * independent loads/parses of the same file. Rendering is also lazy: a
 * preview doesn't call page.render() until it's actually scrolled near the
 * viewport (IntersectionObserver), so a long "All figures" list doesn't
 * render every row's canvas up front.
 */
import { useEffect, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import { Loader2, ImageOff } from 'lucide-react';
import { cn } from '@/utils/cn';
import { usePdfDocumentProxy } from '@/hooks/usePdfDocumentProxy';
import type { StructureTagBoundingBox } from '@/types/pdfStructureTags.types';

export interface FigureCropPreviewProps {
  pdfUrl: string;
  pageNumber: number;
  bbox: StructureTagBoundingBox;
  className?: string;
  width?: number;
  height?: number;
}

// A sliver of margin so a bbox flush against the figure's own edge isn't clipped.
const CROP_PADDING = 4;

export function FigureCropPreview({
  pdfUrl,
  pageNumber,
  bbox,
  className,
  width = 160,
  height = 120,
}: FigureCropPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(false);
  const [renderError, setRenderError] = useState(false);

  const { proxy, error: docError } = usePdfDocumentProxy(pdfUrl);

  // Lazy rendering: don't touch the shared document/canvas until this
  // preview is actually scrolled near the viewport.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = Math.min(
    width / (bbox.width + CROP_PADDING * 2),
    height / (bbox.height + CROP_PADDING * 2)
  );
  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;

  useEffect(() => {
    if (!isNearViewport || !proxy || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    proxy
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const viewport = page.getViewport({ scale: safeScale });
        const dpr = window.devicePixelRatio || 1;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        // The canvas is sized to just the crop viewport (not the whole
        // page) -- shifting the drawing origin by the bbox's own
        // top-left corner (plus padding) means pdfjs only ever paints
        // what lands inside this small canvas; nothing extra is ever
        // rendered or held in memory for the rest of the page.
        ctx.scale(dpr, dpr);
        ctx.translate(-(bbox.x * safeScale - CROP_PADDING * safeScale), -(bbox.y * safeScale - CROP_PADDING * safeScale));

        renderTask = page.render({ canvasContext: ctx, viewport });
        return renderTask.promise;
      })
      .catch((err: unknown) => {
        // A cancelled render rejects too -- not a real failure.
        if (!cancelled && !(err && typeof err === 'object' && 'name' in err && err.name === 'RenderingCancelledException')) {
          setRenderError(true);
        }
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [isNearViewport, proxy, pageNumber, bbox, safeScale, width, height]);

  if (docError || renderError) {
    return (
      <div
        role="img"
        aria-label={`Preview unavailable for the figure on page ${pageNumber}`}
        className={cn(
          'flex flex-col items-center justify-center gap-1 bg-gray-100 text-gray-400 rounded border border-gray-200 shrink-0 px-1 text-center',
          className
        )}
        style={{ width, height }}
      >
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span className="text-xs">Preview unavailable</span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={`Preview of the figure on page ${pageNumber}`}
      className={cn('relative overflow-hidden bg-white rounded border border-gray-200 shrink-0', className)}
      style={{ width, height }}
    >
      {!isNearViewport && (
        <div className="flex items-center justify-center" style={{ width, height }}>
          <Loader2 className="h-4 w-4 text-gray-400 animate-spin" aria-hidden="true" />
        </div>
      )}
      <canvas ref={canvasRef} className={cn(!isNearViewport && 'hidden')} />
    </div>
  );
}
