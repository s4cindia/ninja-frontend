import { useState } from 'react';
import { getErrorMessage } from '@/services/api';
import {
  apiErrorOf,
  epubFromPdfService,
  type EpubMetadataState,
  type EpubMetadataUpdate,
} from '@/services/epub-from-pdf.service';
import type { MetadataSectionProps } from './EpubMetadataSections';

/** Sends one update; reports the API's message (e.g. a 422) in an alert, announces success. */
export function useMetadataSave({ jobId, onUpdated, announce }: Omit<MetadataSectionProps, 'metadata'>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (body: EpubMetadataUpdate, success: (next: EpubMetadataState) => string): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const next = await epubFromPdfService.updateEpubMetadata(jobId, body);
      onUpdated(next);
      announce(success(next));
      return true;
    } catch (err) {
      setError(apiErrorOf(err)?.message || getErrorMessage(err) || 'The change could not be saved.');
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, run };
}
