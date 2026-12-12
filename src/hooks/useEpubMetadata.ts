import { useQuery } from '@tanstack/react-query';
import { epubFromPdfService } from '@/services/epub-from-pdf.service';

export const EPUB_METADATA_KEY = (jobId: string) => ['epub-metadata', jobId] as const;

/** GET /pdf/:jobId/epub-metadata (the job's EPUB publication settings, print ISBN included). */
export function useEpubMetadata(jobId: string | undefined, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: EPUB_METADATA_KEY(jobId ?? ''),
    queryFn: () => epubFromPdfService.getEpubMetadata(jobId!),
    enabled: !!jobId && (opts?.enabled ?? true),
    retry: false,
  });
}
