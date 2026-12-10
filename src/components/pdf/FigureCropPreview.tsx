/**
 * A small cropped preview of just one Figure's region on its page -- reuses
 * PdfPreviewPanel's underlying rendering technique (react-pdf's
 * Document/Page, the same auth-header memo, the same local worker setup)
 * rather than a second PDF renderer, but renders only a fixed-size clipped
 * "window" onto the full page instead of that component's whole
 * toolbar/zoom/overlay UI, which doesn't fit a per-row thumbnail in a list.
 */
import React, { useMemo, useState } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { Loader2, ImageOff } from 'lucide-react';
import { cn } from '@/utils/cn';
import type { StructureTagBoundingBox } from '@/types/pdfStructureTags.types';

// Module-level singleton -- PdfPreviewPanel.tsx sets this same value; this
// is a harmless no-op when that component is also mounted, and lets this
// component work standalone too.
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';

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

export const FigureCropPreview: React.FC<FigureCropPreviewProps> = ({
  pdfUrl,
  pageNumber,
  bbox,
  className,
  width = 160,
  height = 120,
}) => {
  const [error, setError] = useState(false);

  // Same auth-header-from-localStorage technique as PdfPreviewPanel's own
  // pdfFile memo -- there is no shared extracted helper for it yet.
  const pdfFile = useMemo(() => {
    let token: string | null = null;
    try {
      const stored = localStorage.getItem('ninja-auth');
      if (stored) {
        const parsed = JSON.parse(stored);
        token = parsed.state?.accessToken || null;
      }
    } catch {
      // Ignore parse errors
    }
    return {
      url: pdfUrl,
      httpHeaders: token ? { Authorization: `Bearer ${token}` } : {},
      withCredentials: true,
    };
  }, [pdfUrl]);

  // Scale the page so the bbox (plus padding) fits the viewport, then shift
  // it left/up by that same scale so the bbox's own top-left corner lands
  // at the viewport's origin -- "crop" is just clipping everything outside
  // this fixed-size, overflow-hidden container.
  const scale = Math.min(
    width / (bbox.width + CROP_PADDING * 2),
    height / (bbox.height + CROP_PADDING * 2)
  );
  const offsetX = bbox.x * scale - CROP_PADDING * scale;
  const offsetY = bbox.y * scale - CROP_PADDING * scale;

  if (error) {
    return (
      <div
        className={cn('flex items-center justify-center bg-gray-100 text-gray-400 rounded border border-gray-200 shrink-0', className)}
        style={{ width, height }}
      >
        <ImageOff className="h-5 w-5" />
      </div>
    );
  }

  return (
    <div
      className={cn('relative overflow-hidden bg-white rounded border border-gray-200 shrink-0', className)}
      style={{ width, height }}
    >
      <div className="absolute" style={{ left: -offsetX, top: -offsetY }}>
        <Document
          file={pdfFile}
          onLoadError={() => setError(true)}
          loading={
            <div className="flex items-center justify-center" style={{ width, height }}>
              <Loader2 className="h-4 w-4 text-gray-400 animate-spin" />
            </div>
          }
        >
          <Page
            pageNumber={pageNumber}
            scale={scale > 0 && Number.isFinite(scale) ? scale : 1}
            renderTextLayer={false}
            renderAnnotationLayer={false}
          />
        </Document>
      </div>
    </div>
  );
};
