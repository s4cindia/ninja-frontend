/**
 * Figure Alt-Text Review Service
 *
 * Job-scoped endpoints for certification-reviewer visibility into a job's
 * Figures, independent of AiAnalysis's own suggestion-row lifecycle -- see
 * figureAltReview.types.ts's header comment.
 */

import { api } from './api';
import type {
  FigureAltReviewItem,
  UpdateFigureAltRequest,
  UpdateFigureAltResponse,
} from '@/types/figureAltReview.types';

/** GET /pdf/:jobId/figures -- every Figure in the job's current output. */
export async function getFigures(jobId: string): Promise<FigureAltReviewItem[]> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/figures`);
  return response.data.data.figures;
}

/** PUT /pdf/:jobId/figures/:ref/alt -- writes an operator-edited alt text. */
export async function updateFigureAlt(
  jobId: string,
  ref: string,
  payload: UpdateFigureAltRequest
): Promise<UpdateFigureAltResponse> {
  const response = await api.put(
    `/pdf/${encodeURIComponent(jobId)}/figures/${encodeURIComponent(ref)}/alt`,
    payload
  );
  return response.data.data;
}

export const figureAltReviewService = {
  getFigures,
  updateFigureAlt,
};
