/**
 * Figure Alt-Text Review -- job-scoped hooks. See
 * figureAltReview.types.ts's header comment for why this feature exists.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { figureAltReviewService } from '@/services/figureAltReview.service';
import type { UpdateFigureAltRequest, UpdateFigureShortAltRequest } from '@/types/figureAltReview.types';

const FIGURES_KEY = (jobId: string) => ['pdf-figures', jobId] as const;

/**
 * Every Figure in the job's current output, with its current alt text,
 * flags, and edit history. `opts.enabled` lets the caller fetch only while
 * the review panel is actually open, same convention as useStructureTags.
 */
export function useFigures(jobId: string | undefined, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: FIGURES_KEY(jobId ?? ''),
    queryFn: () => figureAltReviewService.getFigures(jobId!),
    enabled: !!jobId && (opts?.enabled ?? true),
  });
}

/**
 * Saves one Figure's edited alt text. Invalidates (rather than patches) the
 * figures list on success -- the GET response's flags are recomputed
 * server-side (isGenericAltText/length thresholds), and duplicating that
 * logic here just to patch the cache locally would risk it drifting out of
 * sync with the backend's own rules.
 */
export function useUpdateFigureAlt(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, payload }: { ref: string; payload: UpdateFigureAltRequest }) =>
      figureAltReviewService.updateFigureAlt(jobId!, ref, payload),
    onSuccess: () => {
      if (!jobId) return;
      queryClient.invalidateQueries({ queryKey: FIGURES_KEY(jobId) });
    },
  });
}

/** Saves a short alt in Ninja only (no PDF write); same invalidation as above. */
export function useUpdateFigureShortAlt(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, payload }: { ref: string; payload: UpdateFigureShortAltRequest }) =>
      figureAltReviewService.updateFigureShortAlt(jobId!, ref, payload),
    onSuccess: () => {
      if (!jobId) return;
      queryClient.invalidateQueries({ queryKey: FIGURES_KEY(jobId) });
    },
  });
}
